import { NextRequest, NextResponse } from 'next/server';
import { getViewer, WORKSPACE_COOKIE } from '@/lib/workspace';
import { isWorkspace } from '@/lib/whatsapp-numbers';

export const dynamic = 'force-dynamic';

// GET: workspace yang sedang dibuka pengguna ini.
export async function GET(req: NextRequest) {
  const viewer = await getViewer(req);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json({ workspace: viewer.workspace, canSwitch: viewer.role === 'ADMIN' });
}

// POST { workspace }: hanya Admin yang bisa berpindah workspace.
export async function POST(req: NextRequest) {
  const viewer = await getViewer(req);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (viewer.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Hanya Admin yang bisa berpindah workspace' }, { status: 403 });
  }
  const body = await req.json().catch(() => ({}));
  if (!isWorkspace(body.workspace)) {
    return NextResponse.json({ error: 'Workspace tidak dikenal' }, { status: 400 });
  }
  const res = NextResponse.json({ ok: true, workspace: body.workspace });
  res.cookies.set(WORKSPACE_COOKIE, body.workspace, { path: '/', sameSite: 'lax', maxAge: 60 * 60 * 24 * 365 });
  return res;
}
