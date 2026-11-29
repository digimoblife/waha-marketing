// Operator-created escalation tickets from the inbox, and the AI-mode rule on resolve.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { NextRequest } from 'next/server';
import { PrismaClient } from '@prisma/client';

const basePgUrl =
  process.env.TEST_POSTGRES_BASE_URL || 'postgresql://waha:waha_secret_2026@localhost:5433';
const testDbName = `waha_marketing_ticket_${process.pid}`;
const adminDbUrl = `${basePgUrl}/postgres?schema=public`;
const testDbUrl = `${basePgUrl}/${testDbName}?schema=public`;
process.env.DATABASE_URL = testDbUrl;

const adminPrisma = new PrismaClient({ datasources: { db: { url: adminDbUrl } } });
await adminPrisma.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE);`);
await adminPrisma.$executeRawUnsafe(`CREATE DATABASE "${testDbName}";`);
await adminPrisma.$disconnect();
execSync('npx prisma db push --skip-generate', {
  env: { ...process.env, DATABASE_URL: testDbUrl },
  stdio: 'pipe',
});

const { prisma } = await import('../src/lib/prisma.ts');
const { POST: issuesPOST } = await import('../src/app/api/issues/route.ts');
const { POST: resolvePOST } = await import('../src/app/api/issues/[id]/resolve/route.ts');
const { signAuthToken, AUTH_COOKIE_NAME } = await import('../src/lib/auth-token.ts');

test.after(async () => {
  await prisma.$disconnect();
  const cleanup = new PrismaClient({ datasources: { db: { url: adminDbUrl } } });
  await cleanup.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE);`);
  await cleanup.$disconnect();
});

const operatorToken = await signAuthToken({ id: 'op_ticket', username: 'op', name: 'Operator Uji', role: 'OPERATOR' });
const adminToken = await signAuthToken({ id: 'admin_ticket', username: 'admin', name: 'Admin Uji', role: 'ADMIN' });

function createTicket(body: Record<string, unknown>, token: string | null = operatorToken) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.cookie = `${AUTH_COOKIE_NAME}=${token}`;
  return issuesPOST(new NextRequest('http://localhost/api/issues', {
    method: 'POST', headers, body: JSON.stringify(body),
  }));
}

const validBody = (chatId: string) => ({
  chatId,
  category: 'UPLOAD_SAVE_ERROR',
  title: 'Produk gagal disimpan',
  symptomSummary: 'Seller tidak bisa menyimpan produk setelah upload foto via Midtrans.',
  stepsTried: 'Sudah logout dan login ulang',
});

test('an operator creates a ticket without changing the chat AI mode', async () => {
  const chatId = '6281300000001@c.us';
  await prisma.chat.create({ data: { id: chatId, name: 'Bu Sari', agentMode: 'HUMAN_TAKEOVER', status: 'OPEN' } });
  await prisma.message.createMany({ data: [
    { id: 'img_old', chatId, fromMe: false, mediaType: 'image', mediaUrl: '/uploads/old.jpg',
      timestamp: new Date(Date.now() - 2 * 86_400_000) },
    { id: 'img_1', chatId, fromMe: false, mediaType: 'image', mediaUrl: '/uploads/1.jpg', timestamp: new Date(Date.now() - 3000) },
    { id: 'img_2', chatId, fromMe: false, mediaType: 'image', mediaUrl: '/uploads/2.jpg', timestamp: new Date(Date.now() - 2000) },
    { id: 'img_op', chatId, fromMe: true, mediaType: 'image', mediaUrl: '/uploads/op.jpg', timestamp: new Date(Date.now() - 1000) },
  ] });

  const res = await createTicket({ ...validBody(chatId), attachRecentImages: true });
  assert.equal(res.status, 201);
  const { issue } = await res.json();
  assert.match(issue.code, /^ISS-\d{4}$/);
  assert.equal(issue.status, 'OPEN');
  assert.equal(issue.category, 'UPLOAD_SAVE_ERROR');
  assert.doesNotMatch(issue.symptomSummary, /Midtrans/i);
  assert.deepEqual(JSON.parse(issue.screenshotUrls), ['/uploads/1.jpg', '/uploads/2.jpg']);

  const chat = await prisma.chat.findUniqueOrThrow({ where: { id: chatId } });
  assert.equal(chat.agentMode, 'HUMAN_TAKEOVER');
  assert.equal(chat.status, 'FOLLOW_UP');

  const second = await createTicket({ ...validBody(chatId), category: 'OTHER', title: 'Pertanyaan lain' });
  assert.equal(second.status, 201);
  const { issue: next } = await second.json();
  assert.notEqual(next.code, issue.code);
  assert.equal(next.screenshotUrls, null);
});

test('ticket creation rejects bad input, group chats and missing login', async () => {
  const chatId = '6281300000002@c.us';
  await prisma.chat.create({ data: { id: chatId, name: 'Seller', agentMode: 'AI_ACTIVE' } });
  await prisma.chat.create({ data: { id: '120363000000000001@g.us', name: 'Grup', isGroup: true } });

  assert.equal((await createTicket({ ...validBody(chatId), category: 'NOPE' })).status, 400);
  assert.equal((await createTicket({ ...validBody(chatId), title: 'ab' })).status, 400);
  assert.equal((await createTicket({ ...validBody(chatId), symptomSummary: '' })).status, 400);
  assert.equal((await createTicket(validBody('6281399999999@c.us'))).status, 404);
  assert.equal((await createTicket(validBody('120363000000000001@g.us'))).status, 400);
  assert.equal((await createTicket(validBody(chatId), null)).status, 401);
  assert.equal(await prisma.supportIssue.count({ where: { chatId } }), 0);
  assert.equal((await prisma.chat.findUniqueOrThrow({ where: { id: chatId } })).agentMode, 'AI_ACTIVE');
});

async function resolveTicket(issueId: string) {
  return resolvePOST(new NextRequest(`http://localhost/api/issues/${issueId}/resolve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie: `${AUTH_COOKIE_NAME}=${adminToken}` },
    body: JSON.stringify({ publicUserSolution: 'Sudah diperbaiki, silakan dicoba lagi.', sendFollowupNow: false }),
  }), { params: { id: issueId } });
}

test('resolving keeps an operator-held chat manual but returns a WAITING_TECH chat to the agent', async () => {
  await prisma.user.create({
    data: { id: 'admin_ticket', username: 'admin_ticket', password: 'not-used-in-test', name: 'Admin Uji', role: 'ADMIN' },
  });
  const manualChat = '6281300000003@c.us';
  const waitingChat = '6281300000004@c.us';
  await prisma.chat.create({ data: { id: manualChat, name: 'Manual', agentMode: 'HUMAN_TAKEOVER' } });
  await prisma.chat.create({ data: { id: waitingChat, name: 'Menunggu', agentMode: 'WAITING_TECH' } });

  const manualIssue = (await (await createTicket(validBody(manualChat))).json()).issue;
  const waitingIssue = (await (await createTicket(validBody(waitingChat))).json()).issue;

  assert.equal((await resolveTicket(manualIssue.id)).status, 200);
  assert.equal((await resolveTicket(waitingIssue.id)).status, 200);

  assert.equal((await prisma.chat.findUniqueOrThrow({ where: { id: manualChat } })).agentMode, 'HUMAN_TAKEOVER');
  assert.equal((await prisma.chat.findUniqueOrThrow({ where: { id: waitingChat } })).agentMode, 'AI_ACTIVE');
});
