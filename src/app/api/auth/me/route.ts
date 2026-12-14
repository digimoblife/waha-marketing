import { NextRequest, NextResponse } from 'next/server';
import { verifyAuthToken, AUTH_COOKIE_NAME } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { WORKSPACE_COOKIE } from '@/lib/workspace-shared';
import { isWorkspace } from '@/lib/whatsapp-numbers';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const token = req.cookies.get(AUTH_COOKIE_NAME)?.value;
    if (!token) {
      return NextResponse.json({ user: null });
    }

    const payload = await verifyAuthToken(token);
    if (!payload) {
      return NextResponse.json({ user: null });
    }

    const user = await prisma.user.findUnique({
      where: { id: payload.id },
      select: {
        id: true,
        username: true,
        name: true,
        role: true,
        isActive: true,
        workspace: true,
      },
    });
    if (!user) return NextResponse.json({ user: null });

    // Admin memilih workspace lewat switcher (cookie); operator selalu di workspace akunnya.
    const cookieWs = req.cookies.get(WORKSPACE_COOKIE)?.value;
    const activeWorkspace =
      user.role === 'ADMIN' ? (isWorkspace(cookieWs) ? cookieWs : 'SUPPORT') : isWorkspace(user.workspace) ? user.workspace : 'SUPPORT';

    return NextResponse.json({ user: { ...user, activeWorkspace } });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
