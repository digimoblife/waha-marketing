import { prisma } from '@/lib/prisma';
import { getWorkspaceSettings } from '@/lib/settings';
import { getOutboundStats } from '@/lib/outbound-pacer';
import { getStoredQueueStats } from './turn-worker';
import { getGeminiAdmissionStats } from './gemini-limiter';
import { BACKGROUND_RATE_LIMIT_LOG } from './turn-metrics';
import { readQueuePeak, startOfWibDay } from './queue-observation';

function nonnegative(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function percentiles(values: number[]) {
  const sorted = values.sort((a, b) => a - b);
  const pick = (p: number) => sorted[Math.ceil(sorted.length * p) - 1] ?? null;
  return { p50: pick(0.5), p95: pick(0.95), samples: sorted.length };
}

export function summarizeTurnLogs(rows: Array<{ createdAt: Date; details: string | null }>, todayStart: Date) {
  const waits: number[] = [];
  const thinking: number[] = [];
  let rateLimits = 0;
  let fallbacks = 0;
  for (const row of rows) {
    try {
      const metric = JSON.parse(row.details ?? 'null');
      if (metric?.event !== 'agent_turn_metrics') continue;
      rateLimits += nonnegative(metric.rateLimitCount) ?? 0;
      fallbacks += nonnegative(metric.fallbackCount) ?? 0;
      if (row.createdAt < todayStart) continue;
      const wait = nonnegative(metric.waitMs);
      const think = nonnegative(metric.thinkMs);
      if (wait !== null) waits.push(wait);
      if (think !== null) thinking.push(think);
    } catch {
      // Ignore malformed measurements.
    }
  }
  return { wait: percentiles(waits), think: percentiles(thinking), rateLimits, fallbacks };
}

export async function getAgentCapacity(now = new Date()) {
  const lastDay = new Date(now.getTime() - 86_400_000);
  const lastHour = new Date(now.getTime() - 3_600_000);
  const attentionWhere = { finishedAt: { gte: lastDay, lte: now }, status: { in: ['ESCALATED', 'FAILED'] } };
  const [settings, queue, peak, measurements, backgroundRateLimits, attentionCounts, attentionJobs, outboundCounts] =
    await Promise.all([
      getWorkspaceSettings(),
      getStoredQueueStats(),
      readQueuePeak(now),
      prisma.log.findMany({
        where: { type: 'AGENT', message: 'Metrik giliran Agent CS', createdAt: { gte: lastDay, lte: now } },
        select: { details: true, createdAt: true },
      }),
      prisma.log.count({
        where: { type: 'AGENT', message: BACKGROUND_RATE_LIMIT_LOG, createdAt: { gte: lastDay, lte: now } },
      }),
      prisma.agentTurnJob.groupBy({ by: ['status'], where: attentionWhere, _count: { _all: true } }),
      prisma.agentTurnJob.findMany({
        where: attentionWhere,
        orderBy: [{ finishedAt: 'desc' }, { id: 'desc' }],
        take: 8,
        select: {
          id: true, chatId: true, status: true, lastError: true, finishedAt: true,
          chat: { select: { name: true, agentHelpReason: true } },
        },
      }),
      prisma.message.groupBy({
        by: ['outboundKind'],
        where: {
          fromMe: true, ackStatus: { gte: 1 }, timestamp: { gte: lastHour, lte: now },
          OR: [{ outboundKind: { in: ['AI_REPLY', 'AWAY', 'HOLDING', 'BROADCAST'] } }, { outboundKind: null, isAiGenerated: true }],
        },
        _count: { _all: true },
      }),
    ]);
  const timings = summarizeTurnLogs(measurements, startOfWibDay(now));
  const outbound = getOutboundStats();
  const broadcastSent = outboundCounts.find((row) => row.outboundKind === 'BROADCAST')?._count._all ?? 0;
  const csSent = outboundCounts.reduce((sum, row) =>
    row.outboundKind === 'BROADCAST' ? sum : sum + row._count._all, 0);
  return {
    updatedAt: now.toISOString(),
    queue: { ...queue, peakToday: Math.max(peak, queue.pending), limit: settings.agentConfig.maxConcurrentTurns },
    timings: { wait: timings.wait, think: timings.think },
    gemini: { ...getGeminiAdmissionStats(), rateLimits: timings.rateLimits + backgroundRateLimits, fallbacks: timings.fallbacks },
    attention: {
      escalated: attentionCounts.find((row) => row.status === 'ESCALATED')?._count._all ?? 0,
      failed: attentionCounts.find((row) => row.status === 'FAILED')?._count._all ?? 0,
      jobs: attentionJobs.map((job) => ({
        id: job.id, chatId: job.chatId, name: job.chat.name, status: job.status,
        reason: job.lastError, needsHelp: Boolean(job.chat.agentHelpReason),
        finishedAt: job.finishedAt?.toISOString() ?? null,
      })),
    },
    outbound: {
      ...outbound,
      automaticLastHour: Math.max(outbound.automaticLastHour, broadcastSent + csSent),
      hourlyLimit: settings.guardrail.outboundMaxPerHour,
      broadcastSent, csSent,
    },
  };
}

export type AgentCapacity = Awaited<ReturnType<typeof getAgentCapacity>>;
