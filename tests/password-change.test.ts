// Ganti password sendiri (/api/auth/change-password) dan reset oleh Admin (PATCH /api/admin/users/[id]).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { NextRequest } from 'next/server';
import { PrismaClient } from '@prisma/client';

import { validateNewPassword } from '../src/lib/password-policy.ts';

const basePgUrl =
  process.env.TEST_POSTGRES_BASE_URL || 'postgresql://waha:waha_secret_2026@localhost:5433';
const testDbName = `waha_marketing_pw_${process.pid}`;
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
const { hashPassword, verifyPassword, signAuthToken, AUTH_COOKIE_NAME } = await import(
  '../src/lib/auth.ts'
);
const { POST: changePasswordPOST } = await import('../src/app/api/auth/change-password/route.ts');
const { PATCH: userPATCH } = await import('../src/app/api/admin/users/[id]/route.ts');
const { POST: createUserPOST } = await import('../src/app/api/admin/users/route.ts');

test.after(async () => {
  await prisma.$disconnect();
  const cleanup = new PrismaClient({ datasources: { db: { url: adminDbUrl } } });
  await cleanup.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE);`);
  await cleanup.$disconnect();
});

async function makeUser(username: string, role: 'ADMIN' | 'OPERATOR', password = 'password-lama-1') {
  const user = await prisma.user.create({
    data: { username, name: username.toUpperCase(), role, password: await hashPassword(password) },
  });
  const token = await signAuthToken({ id: user.id, username, name: user.name, role });
  return { user, cookie: `${AUTH_COOKIE_NAME}=${token}` };
}

const post = (url: string, body: unknown, cookie?: string) =>
  new NextRequest(`http://localhost${url}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
const patch = (id: string, body: unknown, cookie?: string) =>
  userPATCH(
    new NextRequest(`http://localhost/api/admin/users/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    }),
    { params: { id } }
  );
const passwordOf = async (id: string) => (await prisma.user.findUniqueOrThrow({ where: { id } })).password;

test('validateNewPassword: panjang minimal 8 dan maksimal 72 byte', () => {
  assert.equal(validateNewPassword('1234567') !== null, true);
  assert.equal(validateNewPassword('12345678'), null);
  assert.equal(validateNewPassword('a'.repeat(72)), null);
  assert.equal(validateNewPassword('a'.repeat(73)) !== null, true);
  assert.equal(validateNewPassword('é'.repeat(37)) !== null, true); // 74 byte
  assert.equal(validateNewPassword(''), 'Password baru wajib diisi');
  assert.equal(validateNewPassword(undefined) !== null, true);
});

test('ganti password sendiri: berhasil dengan password lama yang benar', async () => {
  const { user, cookie } = await makeUser('self-ok', 'OPERATOR');
  const res = await changePasswordPOST(
    post('/api/auth/change-password', { currentPassword: 'password-lama-1', newPassword: 'password-baru-9' }, cookie)
  );
  assert.equal(res.status, 200);
  const hash = await passwordOf(user.id);
  assert.equal(await verifyPassword('password-baru-9', hash), true);
  assert.equal(await verifyPassword('password-lama-1', hash), false);
});

test('ganti password sendiri: ditolak tanpa login, password lama salah, atau password baru lemah/sama', async () => {
  const { user, cookie } = await makeUser('self-bad', 'ADMIN');
  const before = await passwordOf(user.id);

  const noAuth = await changePasswordPOST(
    post('/api/auth/change-password', { currentPassword: 'password-lama-1', newPassword: 'password-baru-9' })
  );
  assert.equal(noAuth.status, 401);

  const wrongCurrent = await changePasswordPOST(
    post('/api/auth/change-password', { currentPassword: 'salah-salah', newPassword: 'password-baru-9' }, cookie)
  );
  assert.equal(wrongCurrent.status, 400);

  const weak = await changePasswordPOST(
    post('/api/auth/change-password', { currentPassword: 'password-lama-1', newPassword: 'pendek' }, cookie)
  );
  assert.equal(weak.status, 400);

  const same = await changePasswordPOST(
    post('/api/auth/change-password', { currentPassword: 'password-lama-1', newPassword: 'password-lama-1' }, cookie)
  );
  assert.equal(same.status, 400);

  assert.equal(await passwordOf(user.id), before, 'password tidak boleh berubah pada semua kasus gagal');
});

test('admin reset: mengganti password akun lain tanpa password lama', async () => {
  const admin = await makeUser('boss', 'ADMIN');
  const target = await makeUser('anak-buah', 'OPERATOR');
  const res = await patch(target.user.id, { password: 'reset-oleh-admin-1' }, admin.cookie);
  assert.equal(res.status, 200);
  const hash = await passwordOf(target.user.id);
  assert.equal(await verifyPassword('reset-oleh-admin-1', hash), true);
  const body = await res.json();
  assert.equal('password' in body.user, false, 'respons tidak boleh memuat hash password');
});

test('admin reset: menolak password lemah, user tidak ada, dan reset akun sendiri', async () => {
  const admin = await makeUser('boss2', 'ADMIN');
  const target = await makeUser('anak-buah2', 'OPERATOR');
  const before = await passwordOf(target.user.id);

  assert.equal((await patch(target.user.id, { password: 'pendek' }, admin.cookie)).status, 400);
  assert.equal((await patch('tidak-ada', { password: 'password-valid-1' }, admin.cookie)).status, 404);

  const self = await patch(admin.user.id, { password: 'password-valid-1' }, admin.cookie);
  assert.equal(self.status, 400, 'akun sendiri harus lewat form dengan password saat ini');
  assert.equal(await verifyPassword('password-lama-1', await passwordOf(admin.user.id)), true);

  assert.equal(await passwordOf(target.user.id), before);
});

test('admin reset: PATCH tanpa password tetap bisa mengubah field lain', async () => {
  const admin = await makeUser('boss3', 'ADMIN');
  const target = await makeUser('anak-buah3', 'OPERATOR');
  const before = await passwordOf(target.user.id);
  const res = await patch(target.user.id, { name: 'Nama Baru' }, admin.cookie);
  assert.equal(res.status, 200);
  assert.equal(await passwordOf(target.user.id), before);
});

test('buat user baru: aturan password yang sama berlaku', async () => {
  const weak = await createUserPOST(
    post('/api/admin/users', { username: 'baru1', name: 'Baru', password: '123' })
  );
  assert.equal(weak.status, 400);
  const ok = await createUserPOST(
    post('/api/admin/users', { username: 'baru2', name: 'Baru', password: 'password-ok-1' })
  );
  assert.equal(ok.status, 200);
});
