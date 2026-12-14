import { NextRequest } from 'next/server';

/**
 * Request yang sudah login. Route Inbox, pesan, kontak, dan broadcast kini membaca pengguna dan
 * workspace-nya dari cookie, jadi tes memanggilnya sebagai Admin (atau operator) sungguhan.
 * Prisma diimpor saat dipakai agar DATABASE_URL tes sudah terpasang.
 */
/** Header cookie login (dibuat sekali, lalu dipakai untuk request sinkron). */
export async function authCookie(
  opts: { workspace?: 'SUPPORT' | 'OUTREACH'; role?: 'ADMIN' | 'OPERATOR' } = {}
): Promise<string> {
  const req = await authedRequest('http://localhost/', opts);
  return req.headers.get('cookie') || '';
}

export async function authedRequest(
  url: string,
  init: { method?: string; body?: unknown; workspace?: 'SUPPORT' | 'OUTREACH'; role?: 'ADMIN' | 'OPERATOR' } = {}
): Promise<NextRequest> {
  const { prisma } = await import('../../src/lib/prisma.ts');
  const { signAuthToken, AUTH_COOKIE_NAME } = await import('../../src/lib/auth-token.ts');
  const role = init.role || 'ADMIN';
  const workspace = init.workspace || 'SUPPORT';
  const username = `test-${role.toLowerCase()}-${workspace.toLowerCase()}`;
  const user = await prisma.user.upsert({
    where: { username },
    create: { username, password: 'x', name: `Test ${role}`, role, workspace, isActive: true },
    update: { role, workspace, isActive: true },
  });
  const token = await signAuthToken({ id: user.id, username, name: user.name, role });
  const headers: Record<string, string> = {
    cookie: `${AUTH_COOKIE_NAME}=${token}; lapaq_workspace=${workspace}`,
  };
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  return new NextRequest(url, {
    method: init.method || (init.body !== undefined ? 'POST' : 'GET'),
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
}
