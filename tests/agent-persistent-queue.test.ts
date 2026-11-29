import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { PrismaClient } from '@prisma/client';
import { NextRequest } from 'next/server';

const base = new URL(process.env.TEST_POSTGRES_BASE_URL || 'postgresql://waha:waha_secret_2026@localhost:5433');
const name = `waha_persistent_queue_${process.pid}`;
base.pathname = '/postgres';
base.searchParams.set('schema', 'public');
const admin = new PrismaClient({ datasources: { db: { url: base.toString() } } });
await admin.$executeRawUnsafe(`CREATE DATABASE "${name}"`);
base.pathname = `/${name}`;
process.env.DATABASE_URL = base.toString();
process.env.AGENT_SKIP_TYPING_DELAY = '1';
test.after(async () => {
  await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await admin.$disconnect();
});
execFileSync('npx', ['prisma', 'db', 'push', '--skip-generate'], { stdio: 'pipe' });

const { prisma } = await import('../src/lib/prisma.ts');
const { POST } = await import('../src/app/api/webhook/route.ts');
const { saveWorkspaceSettings } = await import('../src/lib/settings.ts');
const { beginSend, claimTurn, finishSend, liveLease, promoteReady, recoverTurn } =
  await import('../src/lib/agent/turn-store.ts');
const { sweepTurns } = await import('../src/lib/agent/turn-worker.ts');
const { paceOutbound } = await import('../src/lib/outbound-pacer.ts');
await saveWorkspaceSettings({
  agentConfig: { masterSwitch: 'ON_ALWAYS' },
  guardrail: { outboundMinGapSec: 2, outboundJitterSec: 0 },
});

const chatId = (index: number) => `628000054${String(index).padStart(4, '0')}@c.us`;
async function inbound(index: number, suffix: string) {
  const id = chatId(index);
  const msgId = `false_${id}_persistent${index}${suffix}`;
  const result = await POST(new NextRequest('http://localhost/api/webhook', {
    method: 'POST',
    body: JSON.stringify({ event: 'message', payload: {
      id: msgId, fromMe: false, from: id, body: 'Kak cara simpan produk di Lapaq?',
    } }),
  }));
  assert.equal(result.status, 200);
  const data = await result.json();
  assert.equal(data.processed, 'message');
  return msgId;
}

async function claim(index: number) {
  await promoteReady(chatId(index), true);
  const job = await claimTurn('worker-original', 150_000, chatId(index));
  assert.ok(job);
  return job;
}

async function expire(jobId: string) {
  await prisma.agentTurnJob.update({ where: { id: jobId }, data: { lockedUntil: new Date(Date.now() - 1000) } });
}

test('startup pacing respects the latest outgoing message in PostgreSQL', async () => {
  const id = chatId(1);
  await prisma.chat.create({ data: { id } });
  const last = Date.now();
  await prisma.message.create({ data: { id: 'prior-dispatch', chatId: id, fromMe: true, timestamp: new Date(last) } });
  await paceOutbound('BROADCAST', async () => {
    assert.ok(Date.now() - last >= 2000);
    return { ok: true };
  });
});

test('concurrent webhook calls coalesce in one open job and claimers cannot double claim it', async () => {
  const ids = await Promise.all([inbound(2, 'a'), inbound(2, 'b'), inbound(2, 'c')]);
  const jobs = await prisma.agentTurnJob.findMany({ where: { chatId: chatId(2) } });
  assert.equal(jobs.length, 1);
  assert.deepEqual([...jobs[0].messageIds].sort(), ids.sort());
  assert.equal(jobs[0].openKey, chatId(2));
  await assert.rejects(prisma.agentTurnJob.create({
    data: {
      chatId: chatId(2), openKey: chatId(2), senderPhone: '6280000540002',
      chatSequence: 999, readyAt: new Date(), deadlineAt: new Date(),
      firstMessageAt: new Date(), lastMessageAt: new Date(), messageIds: [],
    },
  }), { code: 'P2002' });
  await promoteReady(chatId(2), true);
  const claims = await Promise.all([
    claimTurn('worker-one', 150_000, chatId(2)),
    claimTurn('worker-two', 150_000, chatId(2)),
  ]);
  assert.equal(claims.filter(Boolean).length, 1);
});

test('claim readiness uses a single clock when the application clock is behind PostgreSQL', async (t) => {
  await inbound(8, 'clock');
  await promoteReady(chatId(8), true);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() - 1000 });
  const job = await claimTurn('worker-clock', 150_000, chatId(8));
  assert.ok(job);
});

test('lease recovery keeps the first job ahead of newer work, including after startup', async () => {
  await inbound(3, 'first');
  const first = await claim(3);
  await inbound(3, 'new');
  const newer = await prisma.agentTurnJob.findUniqueOrThrow({ where: { openKey: chatId(3) } });
  assert.notEqual(newer.id, first.id);
  assert.equal(await recoverTurn(first.id), null);
  await expire(first.id);
  await sweepTurns();
  const old = await prisma.agentTurnJob.findUniqueOrThrow({ where: { id: first.id } });
  assert.equal(old.status, 'QUEUED');
  assert.equal(old.openKey, null);
  const reclaimed = await claim(3);
  assert.equal(reclaimed.id, first.id);
  assert.notEqual(reclaimed.leaseToken, first.leaseToken);
  assert.equal((await prisma.agentTurnJob.updateMany({ where: liveLease(first), data: { status: 'DONE' } })).count, 0);
  await prisma.agentTurnJob.update({ where: { id: reclaimed.id }, data: { status: 'DELIVERING' } });
  assert.equal(await beginSend(reclaimed.id, 'AI_REPLY', first), null);
});

test('confirmed reply recovers as done but a holding message alone does not complete the turn', async () => {
  await inbound(4, 'queued');
  await promoteReady(chatId(4), true);
  const queued = await prisma.agentTurnJob.findUniqueOrThrow({ where: { openKey: chatId(4) } });
  const holding = await beginSend(queued.id, 'HOLDING');
  assert.ok(holding);
  assert.equal(await claimTurn('must-wait-for-holding', 150_000, chatId(4)), null);
  await finishSend(holding.token, 'SENT', 'holding-id');
  assert.equal(await beginSend(queued.id, 'HOLDING'), null);
  const job = await claim(4);
  await expire(job.id);
  assert.equal((await recoverTurn(job.id))?.status, 'QUEUED');
  const second = await claim(4);
  await prisma.agentTurnJob.update({ where: { id: second.id }, data: { status: 'DELIVERING' } });
  const reply = await beginSend(second.id, 'AI_REPLY', second);
  assert.ok(reply);
  await finishSend(reply.token, 'SENT', 'exact-waha-reply-id');
  // The response was recorded before the process could record the inbox message.
  await expire(second.id);
  assert.equal((await recoverTurn(second.id))?.status, 'DONE');
  assert.equal(await claimTurn('no-replay', 150_000, chatId(4)), null);
});

test('a crash during WAHA send is escalated, with no resend or stale completion', async () => {
  await inbound(5, 'ambiguous');
  const job = await claim(5);
  await prisma.agentTurnJob.update({ where: { id: job.id }, data: { status: 'DELIVERING' } });
  const delivery = await beginSend(job.id, 'AI_REPLY', job);
  assert.ok(delivery);
  await expire(job.id);
  await sweepTurns();
  const row = await prisma.agentTurnJob.findUniqueOrThrow({ where: { id: job.id } });
  const chat = await prisma.chat.findUniqueOrThrow({ where: { id: job.chatId } });
  assert.equal(row.status, 'ESCALATED');
  assert.equal(chat.agentHelpReason, 'SEND_UNKNOWN');
  assert.equal(chat.status, 'FOLLOW_UP');
  assert.equal((await prisma.agentDelivery.findUniqueOrThrow({ where: { id: delivery.id } })).status, 'UNKNOWN');
  assert.equal((await finishSend(delivery.token, 'SENT', 'late-result')).count, 0);
  assert.equal(await claimTurn('no-resend', 150_000, chatId(5)), null);
});

test('recovered work is processed from the database without duplicating the daily quota', async () => {
  await inbound(6, 'restart');
  const job = await claim(6);
  const { reserveTurnQuota } = await import('../src/lib/agent/turn-store.ts');
  assert.equal(await reserveTurnQuota(job, 40), true);
  await expire(job.id);
  const restart = `
    import { prisma } from './src/lib/prisma.ts';
    import { waha } from './src/lib/waha.ts';
    import { setOrchestratorModelRunnerForTest } from './src/lib/agent/orchestrator.ts';
    import { flushStoredChatForTest, sweepTurns } from './src/lib/agent/turn-worker.ts';
    waha.sendSeen = async () => ({ ok: true });
    waha.startTyping = async () => ({ ok: true });
    waha.stopTyping = async () => ({ ok: true });
    waha.sendText = async () => ({ id: 'restarted-reply' });
    setOrchestratorModelRunnerForTest(async () => 'Siap Kak, kendalanya muncul saat menyimpan produk ya?');
    await sweepTurns();
    if (!await flushStoredChatForTest(process.argv[1])) throw new Error('Persisted job was not claimed');
    await prisma.$disconnect();
  `;
  await promisify(execFile)(process.execPath, [
    '--import', './tests/register-loader.mjs', '--input-type=module', '-e', restart, chatId(6),
  ], { timeout: 15_000 });
  assert.equal((await prisma.chat.findUniqueOrThrow({ where: { id: chatId(6) } })).aiTurnCountToday, 1);
  assert.equal((await prisma.agentTurnJob.findUniqueOrThrow({ where: { id: job.id } })).status, 'DONE');
  await prisma.$disconnect();
});

test('capacity reports durable queue and delivery signals without message bodies', async () => {
  const { getAgentCapacity } = await import('../src/lib/agent/capacity.ts');
  const { observeQueue, startOfWibDay } = await import('../src/lib/agent/queue-observation.ts');
  const { BACKGROUND_RATE_LIMIT_LOG } = await import('../src/lib/agent/turn-metrics.ts');
  const now = new Date();
  const today = startOfWibDay(now);
  const metric = (waitMs: number, thinkMs: number, rateLimitCount: number) => JSON.stringify({
    event: 'agent_turn_metrics', waitMs, thinkMs, rateLimitCount, fallbackCount: rateLimitCount,
    prompt: 'private sentinel',
  });
  await prisma.log.createMany({
    data: [
      { type: 'AGENT', status: 'SUCCESS', message: 'Metrik giliran Agent CS', details: metric(1000, 2000, 1), createdAt: now },
      { type: 'AGENT', status: 'SUCCESS', message: 'Metrik giliran Agent CS', details: metric(5000, 4000, 0), createdAt: now },
      { type: 'AGENT', status: 'SUCCESS', message: 'Metrik giliran Agent CS', details: '{invalid', createdAt: now },
      { type: 'AGENT', status: 'WARNING', message: BACKGROUND_RATE_LIMIT_LOG, createdAt: now },
    ],
  });
  const id = chatId(7);
  await prisma.chat.create({ data: { id, name: 'Toko Uji' } });
  await prisma.message.createMany({
    data: [
      { id: 'observe-cs', chatId: id, fromMe: true, outboundKind: 'AI_REPLY', ackStatus: 1 },
      { id: 'observe-broadcast', chatId: id, fromMe: true, outboundKind: 'BROADCAST', ackStatus: 1 },
      { id: 'observe-manual', chatId: id, fromMe: true, ackStatus: 1 },
    ],
  });
  await observeQueue(50, 3);
  await observeQueue(49, 3);
  await observeQueue(50, 3);

  const data = await getAgentCapacity();
  assert.equal(data.queue.peakToday, 50);
  assert.ok(data.queue.pending > 0);
  assert.ok(data.attention.escalated > 0);
  assert.ok(data.attention.jobs.some((job) => job.reason === 'SEND_UNKNOWN' && job.needsHelp));
  assert.ok(data.timings.wait.samples >= 2);
  assert.ok(data.timings.wait.p95! >= 5000);
  assert.equal(data.gemini.rateLimits, 2);
  assert.equal(data.gemini.fallbacks, 1);
  assert.ok(data.outbound.csSent >= 1);
  assert.equal(data.outbound.broadcastSent, 1);
  assert.ok(data.outbound.automaticLastHour >= data.outbound.broadcastSent + data.outbound.csSent);
  assert.equal(JSON.stringify(data).includes('private sentinel'), false);
  assert.equal(await prisma.log.count({
    where: { message: 'Antrean Agent melewati ambang kapasitas', createdAt: { gte: today } },
  }), 1);
  await prisma.$disconnect();
});

test('timing percentiles use today in WIB while Gemini events use the rolling input window', async () => {
  const { summarizeTurnLogs } = await import('../src/lib/agent/capacity.ts');
  const { startOfWibDay } = await import('../src/lib/agent/queue-observation.ts');
  const start = startOfWibDay(new Date('2026-11-28T18:00:00.000Z'));
  assert.equal(start.toISOString(), '2026-11-28T17:00:00.000Z');
  const row = (offset: number, waitMs: number | null, thinkMs: number, rateLimitCount: number, fallbackCount: number) => ({
    createdAt: new Date(start.getTime() + offset),
    details: JSON.stringify({ event: 'agent_turn_metrics', waitMs, thinkMs, rateLimitCount, fallbackCount }),
  });
  const data = summarizeTurnLogs([
    row(-1, 10000, 10000, 1, 2),
    row(5, 1000, 3000, 2, 1),
    row(10, 5000, 4000, 0, 0),
    row(20, null, 7000, 0, 0),
  ], start);
  assert.deepEqual(data.wait, { p50: 1000, p95: 5000, samples: 2 });
  assert.deepEqual(data.think, { p50: 4000, p95: 7000, samples: 3 });
  assert.equal(data.rateLimits, 3);
  assert.equal(data.fallbacks, 3);
});
