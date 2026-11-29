import { randomUUID } from 'node:crypto';
import { Prisma, type AgentTurnJob } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { getWorkspaceSettings, type WorkspaceSettings } from '@/lib/settings';
import { evaluateBotGate, getWibDateString } from './security-guard';

export const waitingStatuses = ['COLLECTING', 'QUEUED'];
export const leasedStatuses = ['THINKING', 'DELIVERING'];
export const nonterminal = [...waitingStatuses, ...leasedStatuses];
export const leaseMs = 60_000;

type Uow = Prisma.TransactionClient;
export type LeasedJob = AgentTurnJob & { leaseToken: string };
export type DeliveryKind = 'AI_REPLY' | 'HOLDING' | 'AWAY';
export type DeliveryOutcome = 'SENT' | 'FAILED' | 'UNKNOWN';

export async function lockChat(tx: Uow, chatId: string) {
  await tx.$queryRaw`SELECT id FROM "Chat" WHERE id = ${chatId} FOR UPDATE`;
}

export async function storeInboundTurn(tx: Uow, input: {
  chatId: string;
  messageId: string;
  senderPhone: string;
  receivedAt: Date;
  settings: WorkspaceSettings;
}) {
  const { chatId, messageId, senderPhone, receivedAt, settings } = input;
  await lockChat(tx, chatId);
  const chat = await tx.chat.findUniqueOrThrow({
    where: { id: chatId },
    select: { agentMode: true, isGroup: true },
  });
  if (chat.isGroup || chatId === 'status@broadcast' || chat.agentMode === 'HUMAN_TAKEOVER') return;
  // While the agent is OFF or outside its schedule, operators handle the inbox as usual:
  // the message is not agent work, so it is neither queued nor marked as pending for handoff.
  if (!evaluateBotGate({ fromMe: false, chatId, agentMode: chat.agentMode, settings }).shouldProcess) return;
  // An earlier handoff notice (agentHelpReason) is informational only. It must not keep the
  // agent from answering newer messages; operators silence the agent with HUMAN_TAKEOVER.
  await tx.chat.updateMany({
    where: { id: chatId, OR: [{ agentPendingAt: null }, { agentPendingAt: { lt: receivedAt } }] },
    data: { agentPendingAt: receivedAt },
  });
  const config = settings.agentConfig;
  const now = new Date();
  const wait = config.maxQueueWaitSec * 1000;
  const open = await tx.agentTurnJob.findUnique({ where: { openKey: chatId } });
  if (open) {
    if (open.messageIds.includes(messageId)) return;
    const lastMessageAt = open.lastMessageAt > receivedAt ? open.lastMessageAt : receivedAt;
    const collecting = open.status === 'COLLECTING' && open.readyAt > now;
    await tx.agentTurnJob.update({
      where: { id: open.id },
      data: {
        messageIds: { push: messageId },
        lastMessageAt,
        deadlineAt: new Date(Math.min(lastMessageAt.getTime() + wait, open.firstMessageAt.getTime() + 2 * wait)),
        ...(collecting ? { readyAt: new Date(now.getTime() + config.debounceMs) } : {
          status: 'QUEUED', enqueuedAt: open.enqueuedAt ?? open.readyAt,
        }),
      },
    });
    return;
  }
  const priority = ['STEP_BY_STEP', 'WAITING_TECH'].includes(chat.agentMode) ? 0
    : await tx.message.findFirst({
      where: { chatId, outboundKind: 'AI_REPLY', timestamp: { gte: new Date(now.getTime() - 1_800_000) } },
      select: { id: true },
    }) ? 1 : 2;
  const counter = await tx.chat.update({
    where: { id: chatId },
    data: { agentSequence: { increment: 1 } },
    select: { agentSequence: true },
  });
  await tx.agentTurnJob.create({
    data: {
      chatId, senderPhone, openKey: chatId, messageIds: [messageId],
      priority, chatSequence: counter.agentSequence,
      firstMessageAt: receivedAt, lastMessageAt: receivedAt,
      deadlineAt: new Date(receivedAt.getTime() + wait),
      readyAt: new Date(now.getTime() + config.debounceMs),
    },
  });
}

export async function claimTurn(workerId: string, agingMs: number, onlyChat?: string): Promise<LeasedJob | null> {
  return prisma.$transaction(async (tx) => {
    // Lock the parent row, not only the candidate job. Enqueue and cancellation
    // take the same lock, so a later open job cannot overtake a recovered job.
    const candidates = await tx.$queryRaw<Array<{ id: string; chatId: string; dbNow: Date }>>`
      SELECT j.id, c.id AS "chatId", now() AS "dbNow"
      FROM "AgentTurnJob" j JOIN "Chat" c ON c.id = j."chatId"
      WHERE j.status = 'QUEUED' AND j."readyAt" <= now() AND j."deadlineAt" > now()
      ${onlyChat ? Prisma.sql`AND c.id = ${onlyChat}` : Prisma.empty}
      AND NOT EXISTS (
        SELECT 1 FROM "AgentTurnJob" older
        WHERE older."chatId" = j."chatId" AND older."chatSequence" < j."chatSequence"
          AND older.status IN ('COLLECTING','QUEUED','THINKING','DELIVERING')
      )
      AND NOT EXISTS (SELECT 1 FROM "AgentDelivery" d WHERE d."jobId" = j.id AND d.status IN ('SENDING', 'UNKNOWN'))
      ORDER BY CASE WHEN j."enqueuedAt" <= now() - ${agingMs} * interval '1 millisecond' THEN 0 ELSE j.priority END,
        j."enqueuedAt", j."readyAt", j.id
      LIMIT 1 FOR UPDATE OF c SKIP LOCKED
    `;
    const candidate = candidates[0];
    if (!candidate) return null;
    // The candidate may have changed while PostgreSQL acquired its parent lock.
    const head = await tx.agentTurnJob.findFirst({
      where: { chatId: candidate.chatId, status: { in: nonterminal } },
      orderBy: { chatSequence: 'asc' },
    });
    // Use the same database clock that selected the candidate.
    const now = candidate.dbNow;
    if (!head || head.id !== candidate.id || head.status !== 'QUEUED' || head.readyAt > now || head.deadlineAt <= now) return null;
    const sending = await tx.agentDelivery.count({ where: { jobId: head.id, status: { in: ['SENDING', 'UNKNOWN'] } } });
    if (sending) return null;
    const leaseToken = randomUUID();
    const job = await tx.agentTurnJob.update({
      where: { id: head.id },
      data: {
        status: 'THINKING', openKey: null, lockedBy: workerId, leaseToken,
        lockedUntil: new Date(now.getTime() + leaseMs),
        startedAt: now, attempts: { increment: 1 },
      },
    });
    return { ...job, leaseToken };
  });
}

export function liveLease(job: LeasedJob, now = new Date()): Prisma.AgentTurnJobWhereInput {
  return {
    id: job.id, leaseToken: job.leaseToken, status: { in: leasedStatuses },
    lockedUntil: { gt: now }, deadlineAt: { gt: now },
  };
}

export async function promoteReady(chatId?: string, force = false) {
  // Use readyAt for the original FIFO age, even when the worker was offline.
  await prisma.$executeRaw`
    WITH ready AS (
      SELECT j.id FROM "AgentTurnJob" j JOIN "Chat" c ON c.id = j."chatId"
      WHERE j.status = 'COLLECTING' ${!force ? Prisma.sql`AND j."readyAt" <= now()` : Prisma.empty}
      ${chatId ? Prisma.sql`AND c.id = ${chatId}` : Prisma.empty}
      ORDER BY j."readyAt" LIMIT 300 FOR UPDATE OF c SKIP LOCKED
    )
    UPDATE "AgentTurnJob" AS job SET status = 'QUEUED', "enqueuedAt" = LEAST(job."readyAt", now()),
      "readyAt" = LEAST(job."readyAt", now()), "updatedAt" = now()
    FROM ready WHERE ready.id = job.id AND job.status = 'COLLECTING'
  `;
}

export async function beginSend(jobId: string, kind: DeliveryKind, lease?: LeasedJob) {
  return prisma.$transaction(async (tx) => {
    const initial = await tx.agentTurnJob.findUnique({ where: { id: jobId }, select: { chatId: true } });
    if (!initial) return null;
    await lockChat(tx, initial.chatId);
    const job = await tx.agentTurnJob.findUnique({ where: { id: jobId }, include: { chat: {
      select: { agentMode: true },
    } } });
    const now = new Date();
    if (!job || job.chat.agentMode === 'HUMAN_TAKEOVER') return null;
    if (kind !== 'AWAY') {
      // A handoff cancels the turns it covers (status no longer matches below), so the
      // chat's help notice itself does not need to block sends for newer turns.
      const settings = await getWorkspaceSettings(tx);
      const gate = evaluateBotGate({ fromMe: false, chatId: job.chatId, agentMode: job.chat.agentMode, settings });
      if (job.deadlineAt <= now || !gate.shouldProcess) return null;
    }
    if (kind === 'AI_REPLY' && (!lease || lease.leaseToken !== job.leaseToken
      || !job.lockedUntil || job.lockedUntil <= now || job.status !== 'DELIVERING')) return null;
    if (kind === 'HOLDING' && job.status !== 'QUEUED') return null;
    if (kind === 'AWAY' && job.status !== 'ESCALATED') return null;
    const previous = await tx.agentDelivery.findFirst({ where: { jobId, kind }, orderBy: { attempt: 'desc' } });
    if (previous && (kind !== 'AI_REPLY' || previous.status !== 'FAILED')) return null;
    return tx.agentDelivery.create({ data: {
      jobId, kind, attempt: (previous?.attempt ?? 0) + 1,
      token: randomUUID(), status: 'SENDING', expiresAt: new Date(now.getTime() + leaseMs),
    } });
  });
}

export async function finishSend(token: string, status: DeliveryOutcome, wahaId?: string) {
  // The original dispatcher may report a verified response after takeover.
  // Its unique attempt token can update only that attempt, never another send.
  return prisma.agentDelivery.updateMany({
    where: { token, status: 'SENDING' },
    data: { status, wahaId, finishedAt: new Date() },
  });
}

export const unlock = { lockedBy: null, lockedUntil: null, leaseToken: null } as const;

export async function reserveTurnQuota(job: LeasedJob, maxDailyTurns: number) {
  return prisma.$transaction(async (tx) => {
    await lockChat(tx, job.chatId);
    const live = await tx.agentTurnJob.findFirst({ where: liveLease(job) });
    if (!live) throw new Error('LEASE_LOST');
    if (live.quotaAllowed !== null) return live.quotaAllowed;
    const chat = await tx.chat.findUniqueOrThrow({ where: { id: job.chatId } });
    const today = getWibDateString();
    const current = chat.aiTurnResetDate === today ? chat.aiTurnCountToday : 0;
    const allowed = current < maxDailyTurns;
    await tx.chat.update({
      where: { id: job.chatId },
      data: { aiTurnResetDate: today, ...(allowed ? { aiTurnCountToday: current + 1 } : { agentMode: 'HUMAN_TAKEOVER' }) },
    });
    await tx.agentTurnJob.update({ where: { id: job.id }, data: { quotaAllowed: allowed } });
    return allowed;
  });
}

/**
 * Cancels the chat's unfinished turns. With `upTo`, only turns that started at or before
 * that inbound time are cancelled, so a handoff for an older message leaves newer work alone.
 */
export async function invalidateChatTurns(chatId: string, upTo?: Date) {
  await prisma.$transaction(async (tx) => {
    await lockChat(tx, chatId);
    await tx.agentTurnJob.updateMany({
      where: { chatId, status: { in: nonterminal }, ...(upTo ? { firstMessageAt: { lte: upTo } } : {}) },
      data: { status: 'CANCELLED', openKey: null, finishedAt: new Date(), ...unlock },
    });
  });
}

export async function recoverTurn(jobId: string, now = new Date(), forceReason?: string) {
  return prisma.$transaction(async (tx) => {
    const initial = await tx.agentTurnJob.findUnique({ where: { id: jobId }, select: { chatId: true } });
    if (!initial) return null;
    await lockChat(tx, initial.chatId);
    const job = await tx.agentTurnJob.findUnique({
      where: { id: jobId }, include: { deliveries: { where: { kind: { in: ['AI_REPLY', 'HOLDING'] } } } },
    });
    if (!job || !nonterminal.includes(job.status)) return null;
    const deadlinePassed = job.deadlineAt <= now;
    const leaseExpired = leasedStatuses.includes(job.status) && (!job.lockedUntil || job.lockedUntil <= now);
    const expiredSend = job.deliveries.some((d) => d.status === 'SENDING' && d.expiresAt <= now);
    const unknown = job.deliveries.some((d) => d.status === 'UNKNOWN' || d.status === 'SENDING');
    const confirmedUnknown = job.deliveries.some((d) => d.status === 'UNKNOWN');
    if (!deadlinePassed && !leaseExpired && !expiredSend && !confirmedUnknown && !forceReason) return null;
    let status: string;
    let reason: string | null = null;
    if (job.deliveries.some((d) => d.kind === 'AI_REPLY' && d.status === 'SENT')) {
      status = 'DONE';
    } else if (!forceReason && !deadlinePassed && !unknown && !job.unsafeToReplayAt && job.attempts < 2) {
      status = 'QUEUED';
    } else {
      status = 'ESCALATED';
      reason = unknown ? 'SEND_UNKNOWN' : forceReason ?? (deadlinePassed ? 'QUEUE_TIMEOUT' : 'RECOVERY_REQUIRED');
      if (unknown) await tx.agentDelivery.updateMany({
        where: { jobId, status: 'SENDING' },
        data: { status: 'UNKNOWN', finishedAt: now },
      });
    }
    const result = await tx.agentTurnJob.update({
      where: { id: jobId },
      data: {
        status, lastError: reason, ...unlock,
        ...(status === 'QUEUED' ? { readyAt: now, enqueuedAt: job.enqueuedAt ?? now } : { openKey: null, finishedAt: now }),
      },
    });
    if (status === 'DONE') await clearAnsweredPending(tx, job);
    return result;
  });
}

export async function clearAnsweredPending(tx: Uow, job: Pick<AgentTurnJob, 'chatId' | 'lastMessageAt'>) {
  const moreWork = await tx.agentTurnJob.count({
    where: { chatId: job.chatId, status: { in: nonterminal } },
  });
  if (!moreWork) await tx.chat.updateMany({
    where: { id: job.chatId, agentPendingAt: { lte: job.lastMessageAt } },
    data: { agentPendingAt: null },
  });
}
