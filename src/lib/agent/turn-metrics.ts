import { AsyncLocalStorage } from 'node:async_hooks';
import { performance } from 'node:perf_hooks';
import { createLog } from '@/lib/logger';
import type { FlushedChatTurn } from './debouncer';

type GeminiOperation = 'generate' | 'embedding' | 'cache';
type DeliveryStatus = 'sent' | 'skipped' | 'failed';

interface TurnMeasurement {
  calls: Map<string, { model: string; operation: GeminiOperation; count: number; rateLimited: number }>;
  fallbackCount: number;
  deliveryStartedAt?: number;
  deliverMs: number | null;
  outcome: DeliveryStatus | 'no_reply' | 'error';
  closed: boolean;
}

const currentTurn = new AsyncLocalStorage<TurnMeasurement>();

export async function measureAgentTurn(turn: FlushedChatTurn, processTurn: () => Promise<void>) {
  const startedAt = performance.now();
  const lastInboundAt = turn.items.at(-1)?.receivedAtMs;
  const waitMs = lastInboundAt === undefined ? null : Math.max(0, Date.now() - lastInboundAt);
  const metrics: TurnMeasurement = {
    calls: new Map(),
    fallbackCount: 0,
    deliverMs: null,
    outcome: 'no_reply',
    closed: false,
  };

  try {
    await currentTurn.run(metrics, processTurn);
  } catch (error) {
    metrics.outcome = 'error';
    throw error;
  } finally {
    metrics.closed = true;
    const calls = Array.from(metrics.calls.values());
    const { outcome } = metrics;
    await createLog(
      'AGENT',
      outcome === 'error' || outcome === 'failed' ? 'ERROR' : 'SUCCESS',
      'Metrik giliran Agent CS',
      {
        event: 'agent_turn_metrics',
        chatId: turn.chatId,
        turnId: turn.lastMsgId,
        waitMs,
        thinkMs: Math.round((metrics.deliveryStartedAt ?? performance.now()) - startedAt),
        deliverMs: metrics.deliverMs,
        outcome,
        geminiCalls: calls.reduce((sum, call) => sum + call.count, 0),
        rateLimitCount: calls.reduce((sum, call) => sum + call.rateLimited, 0),
        fallbackCount: metrics.fallbackCount,
        calls,
      }
    );
  }
}

function isGeminiRateLimit(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { status, code, message } = error as Record<string, unknown>;
  return [status, code].some((value) => value === 429 || value === '429' || value === 'RESOURCE_EXHAUSTED')
    || (typeof message === 'string' && /RESOURCE_EXHAUSTED|\b429\b/i.test(message));
}

export async function measureGeminiCall<T>(
  model: string,
  operation: GeminiOperation,
  call: () => Promise<T>
): Promise<T> {
  const metrics = currentTurn.getStore();
  if (!metrics || metrics.closed) return call();
  const key = JSON.stringify([model, operation]);
  const record = metrics.calls.get(key) ?? { model, operation, count: 0, rateLimited: 0 };
  metrics.calls.set(key, record);
  record.count++;
  try {
    return await call();
  } catch (error) {
    if (isGeminiRateLimit(error)) record.rateLimited++;
    throw error;
  }
}

export function recordModelFallback() {
  const metrics = currentTurn.getStore();
  if (metrics) metrics.fallbackCount++;
}

export function recordTurnError() {
  const metrics = currentTurn.getStore();
  if (metrics) metrics.outcome = 'error';
}

export function outsideTurnMetrics<T>(work: () => T): T {
  return currentTurn.exit(work);
}

export async function measureAgentDelivery<T extends { status: DeliveryStatus }>(deliver: () => Promise<T>) {
  const metrics = currentTurn.getStore();
  if (!metrics) return deliver();
  const startedAt = performance.now();
  metrics.deliveryStartedAt = startedAt;
  try {
    const result = await deliver();
    metrics.outcome = result.status;
    return result;
  } finally {
    metrics.deliverMs = Math.round(performance.now() - startedAt);
  }
}
