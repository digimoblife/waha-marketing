import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as next } from 'node:timers/promises';
import {
  cancelDebouncedChat, enqueueDebouncedMessage, flushChatBucket,
  getTurnQueueStats, handoffDebouncedChats, type FlushedChatTurn,
} from '../src/lib/agent/debouncer.ts';
import { turnControl, type TurnResult } from '../src/lib/agent/turn-control.ts';

function deferred() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  return { release, wait };
}

type QueueOptions = NonNullable<Parameters<typeof enqueueDebouncedMessage>[0]['queue']>;
function submit(chatId: string, text: string, onFlush: (turn: FlushedChatTurn) => Promise<void | TurnResult>, queue: QueueOptions = {}) {
  enqueueDebouncedMessage({
    chatId, senderPhone: chatId, debounceMs: 20_000, onFlush, queue,
    item: { msgId: text, text, mediaType: 'text', mediaUrl: null, quotedBody: null, timestamp: new Date() },
  });
}

test('50 chats reserve at most three slots and a delivery releases its AI slot', async () => {
  const gate = deferred();
  let entered = 0;
  let peak = 0;
  const jobs = Array.from({ length: 50 }, (_, i) => {
    const id = `slot-${i}`;
    submit(id, id, async () => {
      entered++;
      peak = Math.max(peak, getTurnQueueStats().reserved);
      turnControl.getStore()!.beginDelivery();
      await gate.wait;
    });
    return flushChatBucket(id);
  });
  assert.equal(entered, 3);
  assert.equal(getTurnQueueStats().slotsInUse, 0);
  assert.equal(getTurnQueueStats().reserved, 3);
  gate.release();
  await Promise.all(jobs);
  assert.equal(entered, 50);
  assert.equal(peak, 3);
  assert.equal(getTurnQueueStats().reserved, 0);
});

test('messages for the same chat coalesce while its previous turn is active', async () => {
  const gate = deferred();
  const turns: string[] = [];
  async function handler(turn: FlushedChatTurn) {
    turns.push(turn.combinedText);
    if (turn.combinedText === 'first') await gate.wait;
  }
  submit('one-lane', 'first', handler);
  const first = flushChatBucket('one-lane');
  submit('one-lane', 'second', handler);
  const second = flushChatBucket('one-lane');
  submit('one-lane', 'third', handler);
  assert.deepEqual(turns, ['first']);
  gate.release();
  await Promise.all([first, second]);
  assert.deepEqual(turns, ['first', 'second\nthird']);
});

test('takeover cancels one queued chat and priority chooses the next eligible chat', async () => {
  const gate = deferred();
  const order: string[] = [];
  submit('block', 'block', async () => { await gate.wait; }, { limit: 1 });
  const active = flushChatBucket('block');
  const queued = ['older', 'urgent', 'cancel'].map((id) => {
    submit(id, id, async () => { order.push(id); }, { limit: 1, priority: id === 'urgent' ? 0 : 2 });
    return flushChatBucket(id);
  });
  cancelDebouncedChat('cancel');
  gate.release();
  await Promise.all([active, ...queued]);
  assert.deepEqual(order, ['urgent', 'older']);
});

test('queued holding happens once and switching OFF cancels every accepted turn', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const gate = deferred();
  const held: string[] = [];
  const escalated: string[] = [];
  const queue: QueueOptions = {
    limit: 1, holdingAfterMs: 100,
    onHolding: async (turn) => { held.push(turn.chatId); },
    onEscalate: async (turn, reason) => { escalated.push(`${turn.chatId}:${reason}`); },
  };
  submit('running', 'a', async () => { await gate.wait; }, queue);
  const active = flushChatBucket('running');
  submit('waiting', 'b', async () => assert.fail('OFF must prevent starting this queued turn'), queue);
  const waiting = flushChatBucket('waiting');
  t.mock.timers.tick(500);
  assert.deepEqual(held, ['waiting']);
  await handoffDebouncedChats('AGENT_OFF');
  assert.deepEqual(escalated, ['running:AGENT_OFF', 'waiting:AGENT_OFF']);
  assert.equal(await waiting, false);
  gate.release();
  await active;
  await next();
  assert.equal(getTurnQueueStats().reserved, 0);
});

test('deadline cancels active delivery and errors release the reservation', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const reasons: string[] = [];
  const queue: QueueOptions = {
    maxWaitMs: 100,
    onEscalate: async (_, reason) => { reasons.push(reason); },
  };
  const gate = deferred();
  let signal: AbortSignal | undefined;
  submit('expired', 'a', async () => {
    turnControl.getStore()!.beginDelivery();
    signal = turnControl.getStore()!.signal;
    await gate.wait;
  }, queue);
  const expired = flushChatBucket('expired');
  t.mock.timers.tick(100);
  assert.equal(signal?.aborted, true);
  assert.equal(await expired, false);
  gate.release();
  await next();
  submit('error', 'b', async () => { throw new Error('simulated'); }, queue);
  await flushChatBucket('error');
  assert.deepEqual(reasons, ['QUEUE_TIMEOUT', 'AGENT_ERROR']);
  assert.equal(getTurnQueueStats().reserved, 0);
});

test('retry waits without taking a slot and precedes newly queued work in the same chat', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const order: string[] = [];
  submit('retry', 'first', async () => {
    order.push(turnControl.getStore()!.isRetry ? 'retried' : 'first');
    return turnControl.getStore()!.isRetry ? { status: 'SENT' } : { status: 'RETRYABLE', reason: '429' };
  }, { limit: 1 });
  const prior = flushChatBucket('retry');
  await next();
  submit('retry', 'later', async () => { order.push('later'); }, { limit: 1 });
  const later = flushChatBucket('retry');
  assert.equal(getTurnQueueStats().reserved, 0);
  t.mock.timers.tick(10_000);
  await Promise.all([prior, later]);
  assert.deepEqual(order, ['first', 'retried', 'later']);
});

test('an aged chat takes priority over newer urgent chats', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const gate = deferred();
  const order: string[] = [];
  submit('age-blocker', 'blocker', async () => { await gate.wait; }, { limit: 1, maxWaitMs: 1000 });
  const blocker = flushChatBucket('age-blocker');
  submit('aged', 'aged', async () => { order.push('aged'); }, { limit: 1, maxWaitMs: 1000 });
  const aged = flushChatBucket('aged');
  t.mock.timers.tick(501);
  submit('new-urgent', 'urgent', async () => { order.push('urgent'); }, { limit: 1, maxWaitMs: 1000, priority: 0 });
  const urgent = flushChatBucket('new-urgent');
  gate.release();
  await Promise.all([blocker, aged, urgent]);
  assert.deepEqual(order, ['aged', 'urgent']);
});
