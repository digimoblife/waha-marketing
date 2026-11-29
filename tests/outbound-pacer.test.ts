import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as next } from 'node:timers/promises';

let hourlyLimit = 30;
let circuitBreakerErrors = 2;
const logs: Array<{ status: string; message: string }> = [];
Object.assign(globalThis, {
  prisma: {
    appSetting: { findMany: async () => [{ key: 'guardrail', value: JSON.stringify({
      outboundMinGapSec: 2, outboundJitterSec: 0, outboundMaxPerHour: hourlyLimit, circuitBreakerErrors,
    }) }] },
    message: {
      findFirst: async () => ({ timestamp: new Date() }),
      findMany: async () => [],
    },
    agentDelivery: { aggregate: async () => ({ _max: { createdAt: null, finishedAt: null } }) },
    log: { create: async ({ data }: { data: { status: string; message: string } }) => logs.push(data) },
  },
});

const { OutboundBlocked, getOutboundStats, paceOutbound, recordManualOutbound } = await import('../src/lib/outbound-pacer.ts');

test('AI precedes broadcast, minimum gap holds, manual sends move the next slot, and cancellation is safe', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const order: Array<{ kind: string; at: number }> = [];
  const send = (kind: string) => async () => {
    order.push({ kind, at: Date.now() });
    return { ok: true };
  };

  const bc = paceOutbound('BROADCAST', send('broadcast'));
  const ai = paceOutbound('AI_REPLY', send('ai'));
  const controller = new AbortController();
  const cancelled = assert.rejects(paceOutbound('HOLDING', send('cancelled'), controller.signal), { message: 'CANCELLED' });
  controller.abort();
  await next();
  t.mock.timers.tick(2000);
  assert.deepEqual(order, []);
  recordManualOutbound();
  await next();
  t.mock.timers.tick(2000);
  assert.deepEqual(order, []);
  t.mock.timers.tick(1);
  await ai;
  await next();
  t.mock.timers.tick(2001);
  await Promise.all([bc, cancelled]);
  assert.deepEqual(order.map(({ kind }) => kind), ['ai', 'broadcast']);
  assert.equal(order[1].at - order[0].at, 2001);
});

test('rolling cap blocks automatic traffic and the breaker pauses repeated WAHA failures', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() + 3_610_000 });
  hourlyLimit = 30;
  circuitBreakerErrors = 2;
  assert.equal(getOutboundStats().automaticLastHour, 0);
  const one = paceOutbound('AI_REPLY', async () => ({ error: 'WAHA' }));
  await one;
  const two = paceOutbound('BROADCAST', async () => ({ statusCode: 503 }));
  await next();
  t.mock.timers.tick(2001);
  await two;
  assert.ok(getOutboundStats().circuitUntil);
  await assert.rejects(paceOutbound('AI_REPLY', async () => assert.fail('circuit')), OutboundBlocked);
  t.mock.timers.tick(3_600_001);
  for (let i = 0; i < hourlyLimit; i++) {
    const send = paceOutbound('AI_REPLY', async () => ({ ok: true }));
    await next();
    t.mock.timers.tick(2001);
    await send;
  }
  await assert.rejects(paceOutbound('BROADCAST', async () => assert.fail('hourly quota')), { message: 'OUTBOUND_LIMIT' });
  await assert.rejects(paceOutbound('AI_REPLY', async () => assert.fail('hourly quota')), { message: 'OUTBOUND_LIMIT' });
  assert.equal(logs.filter(({ message }) => message.includes('mencapai 80%')).length, 1);
  assert.equal(logs.filter(({ status }) => status === 'ERROR').length, 1);
});

test('twenty mixed automated messages share one minimum gap', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() + 15_000_000 });
  const dispatches: Array<{ kind: string; at: number }> = [];
  const pending = Array.from({ length: 20 }, (_, index) => {
    const kind = index % 2 ? 'AI_REPLY' : 'BROADCAST';
    return paceOutbound(kind, async () => {
      dispatches.push({ kind, at: Date.now() });
      return { ok: true };
    });
  });
  for (let i = 0; i < 20; i++) {
    await next();
    t.mock.timers.tick(2001);
  }
  await Promise.all(pending);
  assert.ok(dispatches.slice(0, 10).every(({ kind }) => kind === 'AI_REPLY'));
  assert.ok(dispatches.slice(10).every(({ kind }) => kind === 'BROADCAST'));
  assert.ok(dispatches.slice(1).every(({ at }, i) => at - dispatches[i].at >= 2000));
});
