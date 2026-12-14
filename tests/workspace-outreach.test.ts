// Fase 2 multi-nomor: workspace Support/Outreach, pembagian nomor Outreach, dan batas harian.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';
import { authedRequest } from './fixtures/auth-request.ts';

const basePgUrl =
  process.env.TEST_POSTGRES_BASE_URL || 'postgresql://waha:waha_secret_2026@localhost:5433';
const testDbName = `waha_marketing_ws_${process.pid}`;
const adminDbUrl = `${basePgUrl}/postgres?schema=public`;
const testDbUrl = `${basePgUrl}/${testDbName}?schema=public`;
process.env.DATABASE_URL = testDbUrl;

const adminPrisma = new PrismaClient({ datasources: { db: { url: adminDbUrl } } });
await adminPrisma.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE);`);
await adminPrisma.$executeRawUnsafe(`CREATE DATABASE "${testDbName}";`);
await adminPrisma.$disconnect();
execSync(`npx prisma db push --skip-generate && node scripts/setup-pgvector-indexes.mjs`, {
  env: { ...process.env, DATABASE_URL: testDbUrl },
  stdio: 'pipe',
});

const { prisma } = await import('../src/lib/prisma.ts');
const { waha } = await import('../src/lib/waha.ts');
const { forgetNumberWorkspace } = await import('../src/lib/whatsapp-numbers.ts');
const { routeOutreachContact, detectWhatsappLimitError } = await import('../src/lib/workspace.ts');
const { GET: chatsGET, POST: chatsPOST } = await import('../src/app/api/chats/route.ts');
const { GET: messagesGET } = await import('../src/app/api/messages/route.ts');
const { GET: broadcastsGET } = await import('../src/app/api/broadcasts/route.ts');
const { GET: funnelGET } = await import('../src/app/api/outreach/funnel/route.ts');
const { triggerBroadcastWorker } = await import('../src/lib/broadcast-worker.ts');
const { saveWorkspaceSettings } = await import('../src/lib/settings.ts');

// WAHA palsu: nomor "out-a" selalu kena reachout timelock (463), nomor lain berhasil.
const sent: Array<{ chatId: string; session?: string }> = [];
waha.sendText = (async (chatId: string, _text: string, _reply?: string, session?: string) => {
  if (session === 'out-a') return { statusCode: 463, message: 'reachout timelock' };
  sent.push({ chatId, session });
  return { id: `true_${chatId}_3EB0WS${Date.now()}${sent.length}` };
}) as typeof waha.sendText;
waha.getTimelock = (async (session: string) =>
  session === 'out-a'
    ? { isActive: true, enforcementType: 'DEFAULT', timeEnforcementEnds: Math.floor(Date.now() / 1000) + 3600 }
    : { isActive: false }) as typeof waha.getTimelock;
waha.getCapping = (async () => null) as typeof waha.getCapping;

test.after(async () => {
  await prisma.broadcastCampaign.updateMany({ data: { status: 'CANCELLED' } }).catch(() => null);
  await new Promise((res) => setTimeout(res, 1500));
  await prisma.$disconnect();
  const cleanup = new PrismaClient({ datasources: { db: { url: adminDbUrl } } });
  await cleanup.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE);`);
  await cleanup.$disconnect();
});

async function setupNumbers() {
  await prisma.whatsappNumber.createMany({
    data: [
      { session: 'default', label: 'CS Utama', workspace: 'SUPPORT' },
      { session: 'out-a', label: 'Outreach A', workspace: 'OUTREACH' },
      { session: 'out-b', label: 'Outreach B', workspace: 'OUTREACH' },
    ],
    skipDuplicates: true,
  });
  forgetNumberWorkspace();
}

test('WS-01: Inbox and messages are scoped to the active workspace', async () => {
  await setupNumbers();
  await prisma.chat.create({ data: { id: '6281300000001@c.us', session: 'default', name: 'Merchant' } });
  await prisma.chat.create({ data: { id: 'out-b|6281300000002@c.us', session: 'out-b', name: 'Calon seller' } });

  const supportIds = (await (await chatsGET(await authedRequest('http://localhost/api/chats'))).json()).chats.map(
    (c: any) => c.id
  );
  assert.ok(supportIds.includes('6281300000001@c.us'));
  assert.ok(!supportIds.includes('out-b|6281300000002@c.us'));

  const outreachRes = await chatsGET(await authedRequest('http://localhost/api/chats', { workspace: 'OUTREACH' }));
  const outreachIds = (await outreachRes.json()).chats.map((c: any) => c.id);
  assert.deepEqual(outreachIds, ['out-b|6281300000002@c.us']);

  // Operator Support tidak boleh membaca chat Outreach.
  const denied = await messagesGET(
    await authedRequest(`http://localhost/api/messages?chatId=${encodeURIComponent('out-b|6281300000002@c.us')}`, {
      role: 'OPERATOR',
      workspace: 'SUPPORT',
    })
  );
  assert.equal(denied.status, 403);
});

test('WS-02: a new chat in Outreach goes to an Outreach number and stays on it', async () => {
  const jid = '6281300000010@c.us';
  const open = async () =>
    (
      await chatsPOST(
        await authedRequest('http://localhost/api/chats', {
          body: { chatId: jid },
          role: 'OPERATOR',
          workspace: 'OUTREACH',
        })
      )
    ).json();

  const first = await open();
  assert.match(first.chat.id, /^out-(a|b)\|6281300000010@c\.us$/);
  assert.equal(first.chat.agentMode, 'HUMAN_TAKEOVER');
  const second = await open();
  assert.equal(second.chat.id, first.chat.id);
});

test('WS-03: routing keeps a seller on their number and reports paused numbers', async () => {
  const numbers = [
    { session: 'out-a', label: 'A', archivedAt: null, timelockActive: false, timelockEndsAt: null, cappingStatus: null },
    { session: 'out-b', label: 'B', archivedAt: null, timelockActive: false, timelockEndsAt: null, cappingStatus: null },
  ];
  // Kontak baru: nomor yang paling sedikit mengirim hari ini.
  const fresh = await routeOutreachContact('6281300000020@c.us', numbers, new Map([['out-a', 3], ['out-b', 1]]));
  assert.deepEqual(fresh, { ok: true, session: 'out-b', sticky: false });

  // Kontak lama nomor A tetap di A, meskipun A lebih sibuk.
  await prisma.chat.create({ data: { id: 'out-a|6281300000021@c.us', session: 'out-a', name: 'Lama' } });
  const sticky = await routeOutreachContact('6281300000021@c.us', numbers, new Map([['out-a', 9]]));
  assert.deepEqual(sticky, { ok: true, session: 'out-a', sticky: true });

  // Nomor A dijeda: kontak lamanya ditunda, bukan dipindah.
  const pausedA = [{ ...numbers[0], timelockActive: true, timelockEndsAt: new Date(Date.now() + 60_000) }, numbers[1]];
  assert.deepEqual(await routeOutreachContact('6281300000021@c.us', pausedA, new Map()), {
    ok: false,
    reason: 'STICKY_PAUSED',
    session: 'out-a',
  });
  assert.equal((await routeOutreachContact('6281300000022@c.us', [], new Map())).ok, false);

  assert.equal(detectWhatsappLimitError({ statusCode: 463 }), 'TIMELOCK');
  assert.equal(detectWhatsappLimitError({ statusCode: 475 }), 'CAPPING');
  assert.equal(detectWhatsappLimitError({ statusCode: 500, message: 'boom' }), null);
});

test('WS-04: Outreach broadcast skips a timelocked number and stops at the daily limit', async () => {
  await saveWorkspaceSettings({
    guardrail: { outboundMinGapSec: 2, outboundJitterSec: 0, minDelaySec: 3, outreachDailyLimit: 2 },
  });
  const campaign = await prisma.broadcastCampaign.create({
    data: {
      name: 'Outreach QA',
      messageBody: 'Halo {nama}',
      status: 'RUNNING',
      audience: 'LEAD',
      delayMinSec: 3,
      delayMaxSec: 3,
      totalCount: 3,
      recipients: {
        create: [
          { phone: '6281300000031', jid: '6281300000031@c.us', contactName: 'Satu' },
          { phone: '6281300000032', jid: '6281300000032@c.us', contactName: 'Dua' },
          { phone: '6281300000033', jid: '6281300000033@c.us', contactName: 'Tiga' },
        ],
      },
    },
  });

  triggerBroadcastWorker(campaign.id);
  let current = campaign;
  for (let i = 0; i < 300; i++) {
    current = (await prisma.broadcastCampaign.findUnique({ where: { id: campaign.id } }))!;
    if (current.status !== 'RUNNING') break;
    await new Promise((res) => setTimeout(res, 100));
  }

  assert.equal(current.status, 'PAUSED');
  assert.match(current.statusNote || '', /batas kontak Outreach hari ini \(2\/2\)/);
  const recipients = await prisma.broadcastRecipient.findMany({ where: { campaignId: campaign.id }, orderBy: { id: 'asc' } });
  assert.deepEqual(
    recipients.map((r) => [r.status, r.session]),
    [
      ['SENT', 'out-b'],
      ['SENT', 'out-b'],
      ['QUEUED', null],
    ]
  );
  // Nomor A tercatat dijeda, dan chat terkirim tersimpan di nomor B.
  const numA = await prisma.whatsappNumber.findUnique({ where: { session: 'out-a' } });
  assert.equal(numA?.timelockActive, true);
  assert.ok(await prisma.chat.findUnique({ where: { id: 'out-b|6281300000031@c.us' } }));

  const list = await (await broadcastsGET(await authedRequest('http://localhost/api/broadcasts', { workspace: 'OUTREACH' }))).json();
  assert.equal(list.audience, 'LEAD');
  assert.equal(list.quota.outreachSentToday, 2);
  assert.ok(list.numbers.find((n: any) => n.session === 'out-a').paused);
  const supportList = await (await broadcastsGET(await authedRequest('http://localhost/api/broadcasts'))).json();
  assert.equal(supportList.campaigns.length, 0);
});

test('WS-05: funnel counts replies after a broadcast and lists unanswered sellers', async () => {
  const contact = await prisma.contact.create({
    data: { phone: '6281300000031', jid: '6281300000031@c.us', contactType: 'LEAD', leadStatus: 'CONTACTED' },
  });
  await prisma.broadcastRecipient.updateMany({ where: { jid: '6281300000031@c.us' }, data: { contactId: contact.id } });
  await prisma.message.create({
    data: {
      id: 'false_6281300000031@c.us_3EB0REPLY1',
      chatId: 'out-b|6281300000031@c.us',
      contactId: contact.id,
      fromMe: false,
      body: 'Boleh, kirim penjelasannya',
      timestamp: new Date(Date.now() + 1000),
    },
  });

  const res = await funnelGET(await authedRequest('http://localhost/api/outreach/funnel', { workspace: 'OUTREACH' }));
  const data = await res.json();
  const stage = (key: string) => data.stages.find((s: any) => s.key === key).count;
  assert.equal(stage('TOTAL'), 1);
  assert.equal(stage('CONTACTED'), 1);
  assert.equal(stage('REPLIED'), 1);
  assert.equal(data.numbers.find((n: any) => n.session === 'out-b').replied, 1);
  assert.ok(data.followUps.some((f: any) => f.chatId === 'out-b|6281300000031@c.us'));

  const denied = await funnelGET(
    await authedRequest('http://localhost/api/outreach/funnel', { role: 'OPERATOR', workspace: 'SUPPORT' })
  );
  assert.equal(denied.status, 403);
});
