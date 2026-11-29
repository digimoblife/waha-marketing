import { randomUUID } from 'node:crypto';
import type { AgentTurnJob } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { createLog } from '@/lib/logger';
import { observeQueue } from './queue-observation';
import { getWorkspaceSettings, type WorkspaceSettings } from '@/lib/settings';
import { buildFlushedPayload } from './turn-payload';
import { processFlushedAgentTurn, sendAgentHoldingMessage } from './orchestrator';
import { turnControl, type DeliveryJournal, type TurnResult } from './turn-control';
import {
  beginSend, claimTurn, clearAnsweredPending, finishSend, invalidateChatTurns, leasedStatuses,
  leaseMs, liveLease, lockChat, nonterminal, promoteReady, recoverTurn, reserveTurnQuota, unlock,
  type DeliveryKind, type LeasedJob,
} from './turn-store';
import { flagAgentHelp, recoverStaleAgentHandoffs } from './admin-handoff';
import { sendAwayMessage } from './away-message';

const shared = globalThis as typeof globalThis & {
  persistentTurnWorker?: {
    id: string;
    running: boolean;
    started: boolean;
    active: Map<string, { job: LeasedJob; controller: AbortController; thinking: boolean }>;
    holding: Set<string>;
    lastMaintenance: number;
    timer?: ReturnType<typeof setInterval>;
  };
};
const state: NonNullable<typeof shared.persistentTurnWorker> = shared.persistentTurnWorker ??= {
  id: randomUUID(), running: false, started: false, active: new Map(), holding: new Set(), lastMaintenance: 0,
};

export function startTurnWorker() {
  if (state.started) return;
  state.started = true;
  state.timer = setInterval(wakeTurnWorker, 500).unref();
  wakeTurnWorker();
}

export function stopTurnWorker() {
  state.started = false;
  clearInterval(state.timer);
}

export function wakeTurnWorker() {
  if (!state.started || state.running) return;
  void runWorkerCycle().catch(() => console.warn('[AgentQueue] Siklus worker belum berhasil'));
}

export async function runWorkerCycle() {
  if (state.running) return;
  state.running = true;
  try {
    const settings = await getWorkspaceSettings();
    await sweepTurns();
    if (Date.now() - state.lastMaintenance > 30_000) {
      await recoverStaleAgentHandoffs();
      await cleanFinishedTurns();
      state.lastMaintenance = Date.now();
    }
    try {
      const pending = await prisma.agentTurnJob.count({ where: { status: { in: ['COLLECTING', 'QUEUED'] } } });
      await observeQueue(pending, settings.agentConfig.maxConcurrentTurns);
    } catch {
      // Telemetry must not stop the worker.
    }
    if (settings.agentConfig.masterSwitch === 'OFF') {
      await handoffStoredTurns('AGENT_OFF');
      return;
    }
    await promoteReady();
    while (state.active.size < settings.agentConfig.maxConcurrentTurns) {
      const job = await claimTurn(state.id, settings.agentConfig.maxQueueWaitSec * 500);
      if (!job) break;
      void execute(job, settings).catch(() => console.warn('[AgentQueue] Giliran belum selesai', job.id));
    }
    await dispatchHolding(settings);
  } finally {
    state.running = false;
  }
}

async function payloadFor(job: AgentTurnJob) {
  const rows = await prisma.message.findMany({
    where: { chatId: job.chatId, fromMe: false, id: { in: job.messageIds } },
    select: { id: true, body: true, mediaType: true, mediaUrl: true, quotedBody: true, timestamp: true },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  const items = job.messageIds.flatMap((id, index) => {
    const row = byId.get(id);
    return row ? [{
      msgId: id, text: row.body ?? '', mediaType: row.mediaType ?? 'text',
      mediaUrl: row.mediaUrl, quotedBody: row.quotedBody, timestamp: row.timestamp,
      receivedAtMs: index === job.messageIds.length - 1 ? job.lastMessageAt.getTime() : job.firstMessageAt.getTime(),
    }] : [];
  });
  return buildFlushedPayload({ chatId: job.chatId, senderPhone: job.senderPhone, items });
}

function journalFor(job: AgentTurnJob, kind: DeliveryKind, lease?: LeasedJob): DeliveryJournal {
  return {
    begin: async () => (await beginSend(job.id, kind, lease))?.token ?? null,
    finish: finishSend,
  };
}

async function execute(job: LeasedJob, settings: WorkspaceSettings) {
  const controller = new AbortController();
  const entry = { job, controller, thinking: true };
  state.active.set(job.id, entry);
  const timer = setInterval(() => {
    const now = new Date();
    void prisma.agentTurnJob.updateMany({
      where: liveLease(job, now),
      data: { lockedUntil: new Date(now.getTime() + leaseMs) },
    }).then(({ count }) => { if (!count) controller.abort(); }).catch(() => controller.abort());
  }, 20_000).unref();
  try {
    const payload = await payloadFor(job);
    const result: TurnResult = payload.items.length ? await turnControl.run({
      signal: controller.signal,
      deadline: job.deadlineAt.getTime(),
      modelDeadline: Math.min(job.deadlineAt.getTime(), Date.now() + settings.agentConfig.turnModelBudgetMs),
      isRetry: job.attempts > 1,
      sawRateLimit: false,
      usedTools: false,
      markOutboundInFlight: () => {},
      pendingMessageIds: async () => {
        const newer = await prisma.agentTurnJob.findMany({
          where: { chatId: job.chatId, chatSequence: { gt: job.chatSequence }, status: { in: nonterminal } },
          select: { messageIds: true },
        });
        return newer.flatMap(({ messageIds }) => messageIds);
      },
      beginDelivery: async () => {
        const updated = await prisma.agentTurnJob.updateMany({ where: liveLease(job), data: { status: 'DELIVERING' } });
        if (!updated.count) {
          controller.abort();
          throw new Error('LEASE_LOST');
        }
        entry.thinking = false;
      },
      reserveQuota: (limit) => reserveTurnQuota(job, limit),
      beforeTool: async () => {
        const updated = await prisma.agentTurnJob.updateMany({ where: liveLease(job), data: { unsafeToReplayAt: new Date() } });
        if (!updated.count) throw new Error('LEASE_LOST');
      },
      journal: journalFor(job, 'AI_REPLY', job),
    }, () => processFlushedAgentTurn(payload)) : { status: 'CANCELLED', reason: 'MESSAGE_MISSING' };
    await settle(job, result);
  } catch {
    await settle(job, { status: 'FAILED', reason: 'AGENT_ERROR' });
  } finally {
    clearInterval(timer);
    controller.abort();
    state.active.delete(job.id);
    wakeTurnWorker();
  }
}

async function settle(job: LeasedJob, result: TurnResult) {
  const updated = await prisma.$transaction(async (tx) => {
    await lockChat(tx, job.chatId);
    const current = await tx.agentTurnJob.findFirst({
      where: liveLease(job),
      include: { deliveries: { where: { kind: { in: ['AI_REPLY', 'HOLDING'] } } } },
    });
    if (!current) return null;
    const now = new Date();
    const confirmed = current.deliveries.some((d) => d.kind === 'AI_REPLY' && d.status === 'SENT');
    const uncertain = current.deliveries.some((d) => d.status === 'UNKNOWN' || d.status === 'SENDING');
    const backoff = Math.min(30_000, 10_000 * current.attempts);
    const retry = !uncertain && !current.unsafeToReplayAt && result.status === 'RETRYABLE'
      && current.deadlineAt.getTime() > now.getTime() + backoff;
    const status = confirmed ? 'DONE' : uncertain ? 'ESCALATED' : retry ? 'QUEUED'
      : result.status === 'CANCELLED' ? 'CANCELLED' : 'ESCALATED';
    const reason = confirmed ? null : uncertain ? 'SEND_UNKNOWN' : result.status === 'SENT'
      ? 'SEND_UNKNOWN' : 'reason' in result ? result.reason : null;
    const persisted = await tx.agentTurnJob.update({
      where: { id: job.id },
      data: {
        status, ...unlock, lastError: reason,
        ...(retry ? { readyAt: new Date(now.getTime() + backoff) } : { finishedAt: now }),
      },
    });
    if (status === 'DONE' || status === 'CANCELLED') await clearAnsweredPending(tx, persisted);
    return persisted;
  });
  if (updated?.status === 'ESCALATED') await signalEscalation(updated);
}

async function signalEscalation(job: AgentTurnJob) {
  if (!job.lastError) return;
  await flagAgentHelp(job.chatId, job.lastError, job.lastMessageAt);
  await createLog('AGENT', 'WARNING', 'Giliran Agent dialihkan ke admin', { chatId: job.chatId, jobId: job.id });
  if (!['SEND_UNKNOWN', 'WAHA_FAILED', 'OUTBOUND_CIRCUIT', 'OUTBOUND_LIMIT'].includes(job.lastError)) {
    const settings = await getWorkspaceSettings();
    if (settings.slaHours.awayEnabled) {
      void sendAwayMessage(job.chatId, journalFor(job, 'AWAY')).catch(() => undefined);
    }
  }
}

async function dispatchHolding(settings: WorkspaceSettings) {
  const after = settings.agentConfig.holdingMessageAfterSec;
  if (!after) return;
  const due = await prisma.agentTurnJob.findMany({
    where: {
      id: { notIn: Array.from(state.holding) }, status: 'QUEUED', deadlineAt: { gt: new Date() },
      enqueuedAt: { lte: new Date(Date.now() - after * 1000) }, deliveries: { none: { kind: 'HOLDING' } },
    },
    orderBy: { enqueuedAt: 'asc' },
    take: Math.max(0, settings.agentConfig.maxConcurrentTurns - state.holding.size),
  });
  for (const job of due) {
    state.holding.add(job.id);
    const controller = new AbortController();
    void payloadFor(job).then(async (payload) => {
      await sendAgentHoldingMessage(payload, controller.signal, async () => {
        return Boolean(await prisma.agentTurnJob.findFirst({
          where: { id: job.id, status: 'QUEUED', deadlineAt: { gt: new Date() } },
          select: { id: true },
        }));
      }, journalFor(job, 'HOLDING'));
      const uncertain = await prisma.agentDelivery.count({ where: { jobId: job.id, kind: 'HOLDING', status: 'UNKNOWN' } });
      if (uncertain) {
        const recovered = await recoverTurn(job.id, new Date(), 'SEND_UNKNOWN');
        if (recovered) await signalEscalation(recovered);
      }
    }).catch(() => undefined).finally(() => {
      controller.abort();
      state.holding.delete(job.id);
      wakeTurnWorker();
    });
  }
}

export async function sweepTurns(now = new Date()) {
  const stale = await prisma.agentTurnJob.findMany({
    where: { status: { in: nonterminal }, OR: [
      { deadlineAt: { lte: now } },
      { status: { in: leasedStatuses }, lockedUntil: { lte: now } },
      { deliveries: { some: { status: 'SENDING', expiresAt: { lte: now } } } },
      { deliveries: { some: { status: 'UNKNOWN' } } },
    ] },
    select: { id: true },
    take: 100,
  });
  for (const { id } of stale) {
    const recovered = await recoverTurn(id, now);
    if (recovered) {
      state.active.get(id)?.controller.abort();
      if (recovered.status === 'ESCALATED') await signalEscalation(recovered);
    }
  }
  await prisma.agentDelivery.updateMany({
    where: { status: 'SENDING', expiresAt: { lte: now }, job: { status: { notIn: nonterminal } } },
    data: { status: 'UNKNOWN', finishedAt: now },
  });
}

async function cleanFinishedTurns() {
  await prisma.agentTurnJob.deleteMany({
    where: {
      finishedAt: { lt: new Date(Date.now() - 7 * 86_400_000) },
      chat: { agentHelpReason: null },
      deliveries: { none: { status: 'SENDING' } },
    },
  });
}

export async function cancelStoredChatTurns(chatId: string) {
  for (const entry of Array.from(state.active.values())) {
    if (entry.job.chatId === chatId) entry.controller.abort();
  }
  await invalidateChatTurns(chatId);
}

export async function handoffStoredTurns(reason: string) {
  for (const entry of Array.from(state.active.values())) entry.controller.abort();
  const jobs = await prisma.agentTurnJob.findMany({
    where: { status: { in: nonterminal } }, orderBy: { chatSequence: 'desc' }, select: { id: true },
  });
  const handoffs = new Map<string, AgentTurnJob>();
  for (const { id } of jobs) {
    const result = await recoverTurn(id, new Date(), reason);
    if (result?.status !== 'ESCALATED') continue;
    const existing = handoffs.get(result.chatId);
    if (!existing) handoffs.set(result.chatId, result);
    else if (result.lastError === 'SEND_UNKNOWN') handoffs.set(result.chatId, { ...existing, lastError: result.lastError });
  }
  for (const job of Array.from(handoffs.values())) await signalEscalation(job);
}

export async function getStoredQueueStats() {
  const [pending, thinking, delivering] = await Promise.all([
    prisma.agentTurnJob.count({ where: { status: { in: ['COLLECTING', 'QUEUED'] } } }),
    prisma.agentTurnJob.count({ where: { status: 'THINKING' } }),
    prisma.agentTurnJob.count({ where: { status: 'DELIVERING' } }),
  ]);
  return { pending, slotsInUse: thinking, reserved: thinking + delivering };
}

// Integration entry point for driving the same worker deterministically.
export async function flushStoredChatForTest(chatId: string) {
  const settings = await getWorkspaceSettings();
  await promoteReady(chatId, true);
  const job = await claimTurn(state.id, settings.agentConfig.maxQueueWaitSec * 500, chatId);
  if (!job) return false;
  await execute(job, settings);
  return true;
}
