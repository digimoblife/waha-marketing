import { turnControl, type TurnResult } from './turn-control';

type TurnHandler = (payload: FlushedChatTurn) => Promise<void | TurnResult>;
type Timer = ReturnType<typeof setTimeout>;

interface QueueOptions {
  limit: number;
  maxWaitMs: number;
  modelBudgetMs: number;
  priority: number;
  holdingAfterMs: number;
  onHolding?: (turn: FlushedChatTurn, signal: AbortSignal, stillWaiting: () => Promise<boolean>) => Promise<void>;
  onEscalate?: (turn: FlushedChatTurn, reason: string) => Promise<void>;
}

export interface DebouncedInboundItem {
  msgId: string;
  text: string;
  mediaType: string;
  mediaUrl: string | null;
  quotedBody: string | null;
  timestamp: Date;
  receivedAtMs?: number;
}

interface PendingChatBucket {
  chatId: string;
  senderPhone: string;
  items: DebouncedInboundItem[];
  timer?: Timer;
  deadlineTimer?: Timer;
  holdingTimer?: Timer;
  queuedAt?: number;
  retryTimer?: Timer;
  retryAt?: number;
  retries: number;
  outboundInFlight?: boolean;
  deadline: number;
  controller: AbortController;
  finished: Promise<boolean>;
  settle: (processed: boolean) => void;
  handler: TurnHandler;
  options: QueueOptions;
}

export interface FlushedChatTurn {
  chatId: string;
  senderPhone: string;
  items: DebouncedInboundItem[];
  combinedText: string;
  latestMediaItems: Array<{ mediaType: string; mediaUrl: string }>;
  lastMsgId: string;
}

const defaults: QueueOptions = {
  limit: 3,
  maxWaitMs: 300_000,
  modelBudgetMs: 60_000,
  priority: 2,
  holdingAfterMs: 0,
};

const globalForDebouncer = globalThis as typeof globalThis & {
  agentScheduler?: {
    pending: Map<string, PendingChatBucket>;
    active: Map<string, PendingChatBucket>;
    retrying: Map<string, PendingChatBucket>;
    thinking: number;
    limit: number;
  };
};
const state: NonNullable<typeof globalForDebouncer.agentScheduler> = globalForDebouncer.agentScheduler ??= {
  pending: new Map(),
  active: new Map(),
  retrying: new Map(),
  thinking: 0,
  limit: defaults.limit,
};

function buildFlushedPayload(bucket: PendingChatBucket): FlushedChatTurn {
  const combinedParts: string[] = [];
  const latestMediaItems: Array<{ mediaType: string; mediaUrl: string }> = [];

  for (const item of bucket.items) {
    if (item.quotedBody) {
      combinedParts.push(`[Membalas pesan: "${item.quotedBody}"]`);
    }
    if (item.text && item.text.trim()) {
      combinedParts.push(item.text.trim());
    }
    if (item.mediaUrl && (item.mediaType === 'image' || item.mediaType === 'audio')) {
      latestMediaItems.push({ mediaType: item.mediaType, mediaUrl: item.mediaUrl });
    }
  }

  const lastItem = bucket.items[bucket.items.length - 1];
  return {
    chatId: bucket.chatId,
    senderPhone: bucket.senderPhone,
    items: [...bucket.items],
    combinedText: combinedParts.join('\n').trim(),
    latestMediaItems: latestMediaItems.slice(-3),
    lastMsgId: lastItem?.msgId || '',
  };
}

function stopTimers(bucket: PendingChatBucket) {
  clearTimeout(bucket.timer);
  clearTimeout(bucket.deadlineTimer);
  clearTimeout(bucket.holdingTimer);
  clearTimeout(bucket.retryTimer);
}

async function escalate(bucket: PendingChatBucket, reason: string) {
  try {
    await bucket.options.onEscalate?.(buildFlushedPayload(bucket), reason);
  } catch {
    console.error('[AgentQueue] Gagal mencatat eskalasi', bucket.chatId);
  }
}

function setDeadline(bucket: PendingChatBucket) {
  clearTimeout(bucket.deadlineTimer);
  const first = bucket.items[0].receivedAtMs!;
  const last = bucket.items.at(-1)!.receivedAtMs!;
  const wait = bucket.options.maxWaitMs;
  bucket.deadline = Math.min(last + wait, first + 2 * wait);
  bucket.deadlineTimer = setTimeout(() => {
    void expire(bucket);
  }, Math.max(0, bucket.deadline - Date.now()));
}

async function expire(bucket: PendingChatBucket) {
  if (bucket.controller.signal.aborted) return;
  bucket.controller.abort();
  stopTimers(bucket);
  await escalate(bucket, bucket.outboundInFlight ? 'SEND_UNKNOWN' : 'QUEUE_TIMEOUT');
  if (state.pending.get(bucket.chatId) === bucket) state.pending.delete(bucket.chatId);
  if (state.retrying.get(bucket.chatId) === bucket) state.retrying.delete(bucket.chatId);
  bucket.settle(false);
  drain();
}

export function enqueueDebouncedMessage(params: {
  chatId: string;
  senderPhone: string;
  item: DebouncedInboundItem;
  debounceMs: number;
  onFlush: TurnHandler;
  queue?: Partial<QueueOptions>;
}) {
  const options = { ...defaults, ...params.queue };
  state.limit = options.limit;
  const item = { ...params.item, receivedAtMs: params.item.receivedAtMs ?? Date.now() };
  let bucket = state.pending.get(params.chatId);
  if (bucket?.controller.signal.aborted) {
    // A handoff is being written. Preserve new inbound messages in the same handoff.
    bucket.items.push(item);
    void escalate(bucket, 'QUEUE_TIMEOUT');
    return;
  }
  if (bucket) {
    bucket.items.push(item);
    bucket.handler = params.onFlush;
    bucket.options = options;
  } else {
    let settle!: PendingChatBucket['settle'];
    const finished = new Promise<boolean>((resolve) => { settle = resolve; });
    bucket = {
      chatId: params.chatId,
      senderPhone: params.senderPhone,
      items: [item],
      deadline: 0,
      retries: 0,
      finished,
      settle,
      controller: new AbortController(),
      handler: params.onFlush,
      options,
    };
    state.pending.set(params.chatId, bucket);
  }
  setDeadline(bucket);
  if (bucket.queuedAt === undefined) {
    clearTimeout(bucket.timer);
    bucket.timer = setTimeout(() => { void flushChatBucket(params.chatId); }, params.debounceMs);
  }
  drain();
}

export async function flushChatBucket(chatId: string): Promise<boolean> {
  const bucket = state.pending.get(chatId);
  if (!bucket) return false;
  clearTimeout(bucket.timer);
  if (bucket.queuedAt === undefined) {
    bucket.queuedAt = Date.now();
    if (bucket.options.holdingAfterMs > 0 && bucket.options.onHolding) {
      bucket.holdingTimer = setTimeout(() => {
        if (state.pending.get(chatId) !== bucket || bucket.controller.signal.aborted) return;
        void bucket.options.onHolding!(buildFlushedPayload(bucket), bucket.controller.signal, async () => state.pending.get(chatId) === bucket)
          .catch(() => undefined);
      }, bucket.options.holdingAfterMs);
    }
  }
  drain();
  return bucket.finished;
}

function effectivePriority(bucket: PendingChatBucket, now: number) {
  return now - bucket.queuedAt! >= bucket.options.maxWaitMs / 2 ? 0 : bucket.options.priority;
}

function drain() {
  while (state.active.size < state.limit) {
    const now = Date.now();
    const next = Array.from(state.retrying.values()).concat(Array.from(state.pending.values()).filter((bucket) => !state.retrying.has(bucket.chatId)))
      .filter((bucket) => bucket.queuedAt !== undefined && !bucket.controller.signal.aborted
        && !state.active.has(bucket.chatId) && bucket.deadline > now && (bucket.retryAt ?? 0) <= now)
      .sort((a, b) => effectivePriority(a, now) - effectivePriority(b, now)
        || a.queuedAt! - b.queuedAt!)[0];
    if (!next) return;
    if (state.retrying.get(next.chatId) === next) state.retrying.delete(next.chatId);
    else state.pending.delete(next.chatId);
    clearTimeout(next.holdingTimer);
    state.active.set(next.chatId, next);
    state.thinking++;
    void run(next);
  }
}

async function run(bucket: PendingChatBucket) {
  let thinking = true;
  const beginDelivery = () => {
    if (!thinking) return;
    thinking = false;
    state.thinking--;
  };
  const payload = buildFlushedPayload(bucket);
  let retry = false;
  try {
    const result = await turnControl.run({
      signal: bucket.controller.signal,
      deadline: bucket.deadline,
      modelDeadline: Math.min(bucket.deadline, Date.now() + bucket.options.modelBudgetMs),
      isRetry: bucket.retries > 0,
      sawRateLimit: false,
      usedTools: false,
      markOutboundInFlight: (inFlight) => { bucket.outboundInFlight = inFlight; },
      pendingMessageIds: () => state.pending.get(bucket.chatId)?.items.map((item) => item.msgId) ?? [],
      beginDelivery,
    }, () => bucket.handler(payload));
    if (!bucket.controller.signal.aborted && result && result.status !== 'SENT' && result.status !== 'CANCELLED') {
      if (result.status === 'RETRYABLE' && bucket.deadline > Date.now() + 10_000) {
        bucket.retries++;
        bucket.retryAt = Date.now() + Math.min(30_000, 10_000 * bucket.retries);
        state.retrying.set(bucket.chatId, bucket);
        bucket.retryTimer = setTimeout(drain, bucket.retryAt - Date.now());
        retry = true;
      } else {
        await escalate(bucket, result.reason);
      }
    }
  } catch {
    if (!bucket.controller.signal.aborted) await escalate(bucket, 'AGENT_ERROR');
  } finally {
    beginDelivery();
    if (!retry) {
      stopTimers(bucket);
      bucket.controller.abort();
      bucket.settle(true);
    }
    state.active.delete(bucket.chatId);
    drain();
  }
}

export function cancelDebouncedChat(chatId: string): boolean {
  const pending = state.pending.get(chatId);
  const active = state.active.get(chatId);
  const retrying = state.retrying.get(chatId);
  for (const bucket of [pending, active, retrying]) {
    if (!bucket) continue;
    stopTimers(bucket);
    bucket.controller.abort();
  }
  state.pending.delete(chatId);
  state.retrying.delete(chatId);
  pending?.settle(false);
  retrying?.settle(false);
  drain();
  return Boolean(pending || active || retrying);
}

export function cancelAllDebouncedChats(): number {
  const chats = queuedChatIds();
  // Cancel without draining between chats as the master switch is now closed.
  const buckets = [...Array.from(state.pending.values()), ...Array.from(state.active.values()), ...Array.from(state.retrying.values())];
  state.pending.clear();
  state.retrying.clear();
  for (const bucket of buckets) {
    stopTimers(bucket);
    bucket.controller.abort();
    bucket.settle(false);
  }
  return chats.length;
}

export async function handoffDebouncedChats(reason: string) {
  const buckets = [...Array.from(state.active.values()), ...Array.from(state.pending.values()), ...Array.from(state.retrying.values())];
  cancelAllDebouncedChats();
  await Promise.all(buckets.map((bucket) => escalate(bucket, bucket.outboundInFlight ? 'SEND_UNKNOWN' : reason)));
}

export function queuedChatIds() {
  return Array.from(new Set([...Array.from(state.pending.keys()), ...Array.from(state.active.keys()), ...Array.from(state.retrying.keys())]));
}

export function getPendingDebounceCount(): number {
  return state.pending.size;
}

export function setTurnQueueLimit(limit: number) {
  state.limit = limit;
  drain();
}

export function getTurnQueueStats() {
  return {
    slotsInUse: state.thinking,
    reserved: state.active.size,
    limit: state.limit,
    pending: state.pending.size + state.retrying.size,
  };
}
