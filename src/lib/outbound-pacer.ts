import { prisma } from './prisma';
import { createLog } from './logger';
import { getWorkspaceSettings } from './settings';

export type OutboundKind = 'AI_REPLY' | 'AWAY' | 'HOLDING' | 'BROADCAST';
const priority: Record<OutboundKind, number> = { AI_REPLY: 0, AWAY: 1, HOLDING: 2, BROADCAST: 3 };

export class OutboundBlocked extends Error {
  readonly reason: 'OUTBOUND_LIMIT' | 'OUTBOUND_CIRCUIT' | 'CANCELLED' | 'SEND_UNKNOWN';

  constructor(reason: 'OUTBOUND_LIMIT' | 'OUTBOUND_CIRCUIT' | 'CANCELLED' | 'SEND_UNKNOWN') {
    super(reason);
    this.reason = reason;
  }
}

interface Request {
  kind: OutboundKind;
  signal?: AbortSignal;
  send: (waitAfterManual: () => Promise<void>) => Promise<unknown>;
  resolve: (result: unknown) => void;
  reject: (error: unknown) => void;
  jitter: number;
}

interface PacedResponse {
  error?: unknown;
  ok?: boolean;
  status?: number;
  statusCode?: number;
  skipped?: boolean;
}

export function outboundRejected(result: unknown) {
  const reply = result as PacedResponse | null;
  return !reply || Boolean(reply.error) || reply.ok === false
    || (reply.status ?? 0) >= 400 || (reply.statusCode ?? 0) >= 400;
}

const shared = globalThis as typeof globalThis & {
  outboundPacer?: {
    requests: Request[];
    seeded: boolean;
    running: boolean;
    lastAt: number;
    manualAt: number;
    automatic: number[];
    fails: number;
    blockedUntil: number;
    warnedAt80?: boolean;
    timer?: ReturnType<typeof setTimeout>;
  };
};
const state: NonNullable<typeof shared.outboundPacer> = shared.outboundPacer ??= {
  requests: [],
  seeded: false,
  running: false,
  lastAt: 0,
  manualAt: 0,
  automatic: [],
  fails: 0,
  blockedUntil: 0,
};

function prune(now: number) {
  state.automatic = state.automatic.filter((at) => at > now - 3_600_000);
}

async function seed() {
  if (state.seeded) return;
  const [latest, automatic, persistedDispatch] = await Promise.all([
    prisma.message.findFirst({ where: { fromMe: true }, orderBy: { timestamp: 'desc' }, select: { timestamp: true } }),
    prisma.message.findMany({
      where: { fromMe: true, timestamp: { gte: new Date(Date.now() - 3_600_000) }, OR: [
        { outboundKind: { not: null } }, { isAiGenerated: true },
      ] },
      select: { timestamp: true },
    }),
    prisma.agentDelivery.aggregate({
      where: { status: { in: ['SENDING', 'SENT', 'UNKNOWN'] } },
      _max: { createdAt: true, finishedAt: true },
    }),
  ]);
  state.lastAt = Math.max(
    state.lastAt,
    latest?.timestamp.getTime() ?? 0,
    persistedDispatch._max.createdAt?.getTime() ?? 0,
    persistedDispatch._max.finishedAt?.getTime() ?? 0,
  );
  state.automatic = automatic.map((message) => message.timestamp.getTime());
  state.seeded = true;
}

export function recordManualOutbound() {
  state.manualAt = Date.now();
  state.lastAt = Math.max(state.lastAt, state.manualAt);
  void drain();
}

export function paceOutbound<T>(
  kind: OutboundKind,
  send: (waitAfterManual: () => Promise<void>) => Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const request: Request = {
      kind,
      signal,
      send,
      resolve: (value) => resolve(value as T),
      reject,
      jitter: Math.random(),
    };
    const abort = () => {
      const index = state.requests.indexOf(request);
      if (index >= 0) {
        state.requests.splice(index, 1);
        reject(new OutboundBlocked('CANCELLED'));
      }
    };
    request.resolve = (value) => {
      signal?.removeEventListener('abort', abort);
      resolve(value as T);
    };
    request.reject = (error) => {
      signal?.removeEventListener('abort', abort);
      reject(error);
    };
    if (signal?.aborted) {
      request.reject(new OutboundBlocked('CANCELLED'));
      return;
    }
    signal?.addEventListener('abort', abort, { once: true });
    state.requests.push(request);
    void drain();
  });
}

async function drain() {
  if (state.running || !state.requests.length) return;
  clearTimeout(state.timer);
  state.running = true;
  let nextDelay: number | undefined;
  try {
    await seed();
    const { guardrail } = await getWorkspaceSettings();
    const now = Date.now();
    prune(now);
    if (state.automatic.length < Math.ceil(guardrail.outboundMaxPerHour * 0.8)) state.warnedAt80 = false;
    const blocked = state.blockedUntil > now ? 'OUTBOUND_CIRCUIT'
      : state.automatic.length >= guardrail.outboundMaxPerHour ? 'OUTBOUND_LIMIT' : null;
    if (blocked) {
      for (const request of state.requests.splice(0)) request.reject(new OutboundBlocked(blocked));
      return;
    }
    const request = state.requests.sort((a, b) => priority[a.kind] - priority[b.kind])[0];
    if (!request) return;
    // The stored wall clock has millisecond precision. Round up and leave one
    // millisecond so the actual dispatch interval cannot undershoot the limit.
    const gap = Math.ceil((guardrail.outboundMinGapSec + request.jitter * guardrail.outboundJitterSec) * 1000) + 1;
    const delay = state.lastAt + gap - now;
    if (delay > 0) {
      nextDelay = delay;
      return;
    }
    state.requests.shift();
    try {
      const result = await request.send(async () => {
        while (!request.signal?.aborted && state.manualAt + gap > Date.now()) {
          await new Promise((resolve) => setTimeout(resolve, state.manualAt + gap - Date.now()));
        }
        if (request.signal?.aborted) throw new OutboundBlocked('CANCELLED');
      });
      if (!(result as PacedResponse | null)?.skipped) {
        state.lastAt = Date.now();
        recordAutomaticAttempt(guardrail.outboundMaxPerHour);
        if (outboundRejected(result)) await recordFailure(guardrail.circuitBreakerErrors);
        else state.fails = 0;
      }
      request.resolve(result);
    } catch (error) {
      if (!(error instanceof OutboundBlocked && error.reason === 'CANCELLED')) {
        state.lastAt = Date.now();
        recordAutomaticAttempt(guardrail.outboundMaxPerHour);
        await recordFailure(guardrail.circuitBreakerErrors);
      }
      request.reject(error instanceof OutboundBlocked ? error : new OutboundBlocked('SEND_UNKNOWN'));
    }
  } catch {
    for (const request of state.requests.splice(0)) request.reject(new OutboundBlocked('OUTBOUND_CIRCUIT'));
  } finally {
    state.running = false;
    if (nextDelay !== undefined) {
      state.timer = setTimeout(() => { void drain(); }, nextDelay);
    } else if (state.requests.length) {
      void drain();
    }
  }
}

function recordAutomaticAttempt(limit: number) {
  state.automatic.push(state.lastAt);
  if (state.warnedAt80 || state.automatic.length < Math.ceil(limit * 0.8)) return;
  state.warnedAt80 = true;
  void createLog('AGENT', 'WARNING', 'Pengiriman otomatis mencapai 80% batas per jam', {
    attempts: state.automatic.length, limit,
  });
}

async function recordFailure(threshold: number) {
  if (++state.fails < threshold || state.blockedUntil > Date.now()) return;
  state.blockedUntil = Date.now() + 600_000;
  state.fails = 0;
  await createLog('AGENT', 'ERROR', 'Pengiriman otomatis dijeda', { reason: 'OUTBOUND_CIRCUIT' });
}

export function getOutboundStats() {
  prune(Date.now());
  return {
    pending: state.requests.length,
    automaticLastHour: state.automatic.length,
    circuitUntil: state.blockedUntil > Date.now() ? state.blockedUntil : null,
  };
}
