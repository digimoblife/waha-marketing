import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as next } from 'node:timers/promises';

let enabled = true;
const warningStatuses: string[] = [];
Object.assign(globalThis, {
  prisma: {
    log: { create: async ({ data }: { data: { status: string } }) => warningStatuses.push(data.status) },
    appSetting: {
      findMany: async () => [{
        key: 'agent_config',
        value: JSON.stringify({ masterSwitch: enabled ? 'ON_ALWAYS' : 'OFF' }),
      }],
    },
  },
});
const { getGeminiAdmissionStats, withGeminiAdmission } = await import('../src/lib/agent/gemini-limiter.ts');
const { turnControl } = await import('../src/lib/agent/turn-control.ts');

test('a 429 cools down other calls and OFF prevents a waiting turn from calling Gemini', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  await assert.rejects(withGeminiAdmission(async () => {
    throw Object.assign(new Error('rate limited'), { status: 429 });
  }));
  assert.deepEqual(warningStatuses, ['WARNING']);
  const until = getGeminiAdmissionStats().cooldownUntil!;
  assert.ok(until - Date.now() >= 10_000);

  let called = false;
  const done = turnControl.run({
    signal: new AbortController().signal,
    deadline: Date.now() + 60_000,
    modelDeadline: Date.now() + 60_000,
    isRetry: false,
    sawRateLimit: false,
    usedTools: false,
    markOutboundInFlight: () => {},
    pendingMessageIds: () => [],
    beginDelivery: () => {},
  }, () => withGeminiAdmission(async () => { called = true; }));
  const check = assert.rejects(done, { message: 'AGENT_CANCELLED' });
  await next();
  assert.equal(called, false);
  enabled = false;
  t.mock.timers.tick(250);
  await check;
  assert.equal(called, false);
});
