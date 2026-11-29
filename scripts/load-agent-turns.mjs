import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { performance } from 'node:perf_hooks';
import { NextRequest } from 'next/server';

const counts = process.argv.slice(2).map(Number);
if (counts.length === 0) counts.push(10, 30, 100);
if (counts.some((count) => ![10, 30, 100].includes(count))) {
  console.error('Usage: npm run agent:load -- [10] [30] [100]');
  process.exit(1);
}

process.env.NODE_ENV = 'test';
process.env.GEMINI_API_KEY = 'load-test-placeholder';
process.env.WAHA_API_URL = 'http://waha-mock.invalid';
process.env.AGENT_SKIP_TYPING_DELAY = '1';

const chats = new Map();
const contacts = new Map();
const messages = new Map();
const metrics = new Map();
const noLegacyRows = async () => ({ count: 0 });

function updateChat({ where, data }) {
  const chat = chats.get(where.id);
  assert.ok(chat, 'Chat must exist before update');
  const { unreadCount, ...fields } = data;
  Object.assign(chat, fields);
  if (typeof unreadCount === 'number') chat.unreadCount = unreadCount;
  if (unreadCount?.increment) chat.unreadCount += unreadCount.increment;
  return chat;
}

// A disposable Prisma substitute. The webhook, debounce timers, Gemini SDK,
// orchestrator and WAHA client still execute normally in this process.
globalThis.prisma = {
  appSetting: {
    findMany: async () => [
      { key: 'agent_config', value: JSON.stringify({ masterSwitch: 'ON_ALWAYS', geminiRpmLimit: 2000, holdingMessageAfterSec: 0 }) },
      { key: 'guardrail', value: JSON.stringify({ outboundMinGapSec: 2, outboundJitterSec: 0, outboundMaxPerHour: 2000 }) },
    ],
    findUnique: async () => null,
  },
  contact: {
    findFirst: async ({ where }) => where.phone ? contacts.get(where.phone) ?? null : null,
    upsert: async ({ create }) => {
      const contact = { ...create, id: create.jid, merchantMemory: null };
      contacts.set(create.phone, contact);
      return contact;
    },
  },
  chat: {
    upsert: async ({ where, create }) => {
      if (!chats.has(where.id)) {
        chats.set(where.id, { ...create, assigneeId: null, supportIssues: [], contact: contacts.get(create.id.split('@')[0]) });
      }
      return chats.get(where.id);
    },
    update: async (query) => updateChat(query),
    updateMany: async ({ where, data }) => {
      const chat = chats.get(where.id);
      if (!chat) return { count: 0 };
      if (where.agentPendingAt?.lte && !(chat.agentPendingAt <= where.agentPendingAt.lte)) return { count: 0 };
      updateChat({ where: { id: where.id }, data });
      return { count: 1 };
    },
    deleteMany: noLegacyRows,
    findUnique: async ({ where }) => chats.get(where.id) ?? null,
  },
  message: {
    updateMany: noLegacyRows,
    findFirst: async () => null,
    findUnique: async ({ where }) => messages.get(where.id) ?? null,
    findMany: async ({ where }) => Array.from(messages.values()).filter((message) => (
      where.chatId ? message.chatId === where.chatId : message.fromMe && message.outboundKind
    )),
    create: async ({ data }) => {
      assert.ok(chats.has(data.chatId));
      messages.set(data.id, data);
      return data;
    },
    upsert: async ({ create }) => {
      messages.set(create.id, create);
      return create;
    },
  },
  log: {
    create: async ({ data }) => {
      const details = JSON.parse(data.details ?? 'null');
      if (details?.event === 'agent_turn_metrics') metrics.set(details.chatId, details);
      return data;
    },
  },
};

let sends = 0;
const sendTimes = [];
let generationCalls = 0;
let injectedRateLimits = 0;
let mockError;
globalThis.fetch = async (input, options) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname === 'waha-mock.invalid') {
    if (url.pathname === '/api/sendText') {
      sendTimes.push(performance.now());
      return Response.json({ id: `load_reply_${++sends}` });
    }
    if (['/api/sendSeen', '/api/startTyping', '/api/stopTyping'].includes(url.pathname)) {
      return Response.json({ ok: true });
    }
  }
  if (url.hostname === 'generativelanguage.googleapis.com') {
    if (url.pathname.endsWith('/cachedContents')) {
      return Response.json({ name: 'cachedContents/mock-load-baseline' });
    }
    if (url.pathname.endsWith(':generateContent')) {
      const callNumber = ++generationCalls;
      await delay(2000 + Math.floor(Math.random() * 6001), undefined, { signal: options?.signal });
      if (callNumber === 1) {
        injectedRateLimits++;
        return Response.json({
          error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Mock rate limit' },
        }, { status: 429 });
      }
      return Response.json({
        candidates: [{
          content: { role: 'model', parts: [{ text: 'Siap Kak, kendalanya muncul saat mengisi atau menyimpan produk?' }] },
          finishReason: 'STOP',
        }],
      });
    }
  }
  mockError = new Error(`Unexpected request to ${url.hostname}${url.pathname}`);
  throw mockError;
};

const { POST } = await import('../src/app/api/webhook/route.ts');

function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const percentile = (p) => sorted[Math.ceil(p * sorted.length) - 1] ?? null;
  return { p50: percentile(0.5), p95: percentile(0.95) };
}

for (const [scenario, count] of counts.entries()) {
  const startedAt = performance.now();
  const before = { sends, generationCalls, injectedRateLimits };
  const chatIds = Array.from({ length: count }, (_, i) => `62000${scenario}${String(i).padStart(5, '0')}@c.us`);
  const responses = await Promise.all(chatIds.map((chatId, i) => POST(new NextRequest('http://localhost/api/webhook', {
    method: 'POST',
    body: JSON.stringify({
      event: 'message',
      payload: {
        id: `false_${chatId}_synthetic${scenario}chat${i}`,
        fromMe: false,
        from: chatId,
        body: 'Halo Kak, saya kesulitan membuat produk di Lapaq.',
      },
    }),
  }))));
  for (const response of responses) {
    assert.equal(response.status, 200);
    assert.equal((await response.json()).processed, 'message');
  }

  const deadline = performance.now() + 300_000;
  while (!chatIds.every((id) => metrics.has(id)) && performance.now() < deadline) {
    if (mockError) throw mockError;
    await delay(50);
  }

  if (mockError) throw mockError;
  const results = chatIds.map((id) => metrics.get(id)).filter(Boolean);
  assert.equal(results.length, count, 'Every synthetic chat should produce a turn metric');
  assert.ok(results.every((result) => result.outcome === 'sent'));
  assert.equal(sends - before.sends, count);
  const gaps = sendTimes.slice(before.sends + 1).map((at, index) => at - sendTimes[before.sends + index]);
  const minGapMs = Math.floor(Math.min(...gaps));
  assert.ok(minGapMs >= 2000, `Minimum dispatch interval was ${minGapMs} ms`);
  const sum = (key) => results.reduce((total, result) => total + result[key], 0);
  const countCalls = (operation) => results
    .flatMap((result) => result.calls)
    .filter((call) => call.operation === operation)
    .reduce((total, call) => total + call.count, 0);
  assert.equal(countCalls('generate'), generationCalls - before.generationCalls);
  assert.equal(sum('rateLimitCount'), injectedRateLimits - before.injectedRateLimits);
  assert.equal(injectedRateLimits, 1, 'Script must exercise at least one 429');
  assert.equal(sum('fallbackCount'), injectedRateLimits - before.injectedRateLimits);
  assert.ok(results.every((result) => result.waitMs >= 0 && result.thinkMs >= 0 && result.deliverMs >= 0));

  console.log(JSON.stringify({
    chats: count,
    replies: sends - before.sends,
    minGapMs,
    elapsedMs: Math.round(performance.now() - startedAt),
    waitMs: stats(results.map((r) => r.waitMs)),
    thinkMs: stats(results.map((r) => r.thinkMs)),
    deliverMs: stats(results.map((r) => r.deliverMs)),
    geminiCalls: sum('geminiCalls'),
    rateLimitCount: sum('rateLimitCount'),
    fallbackCount: sum('fallbackCount'),
  }));
}
