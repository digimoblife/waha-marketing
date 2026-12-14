import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { isWorkspace } from '@/lib/whatsapp-numbers';
import { hashPassword, verifyAuthToken, AUTH_COOKIE_NAME } from '@/lib/auth';
import { getRequestUser } from '@/lib/session-user';
import { validateNewPassword } from '@/lib/password-policy';
import { createLog } from '@/lib/logger';

export const dynamic = 'force-dynamic';

export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const { id } = params;
    const body = await req.json();
    const { name, role, isActive, password, workspace } = body;

    const data: any = {};
    if (name) data.name = name.trim();
    if (role && (role === 'ADMIN' || role === 'OPERATOR')) data.role = role;
    if (isWorkspace(workspace)) data.workspace = workspace;
    if (typeof isActive === 'boolean') data.isActive = isActive;
    let passwordReset = false;
    if (password) {
      const policyError = validateNewPassword(password);
      if (policyError) {
        return NextResponse.json({ error: policyError }, { status: 400 });
      }
      // Password akun sendiri hanya boleh diganti lewat /api/auth/change-password (butuh password lama).
      const actor = await getRequestUser(req);
      if (actor && actor.id === id) {
        return NextResponse.json(
          { error: 'Untuk mengganti password akun Anda sendiri, gunakan menu Ganti Password (butuh password saat ini)' },
          { status: 400 }
        );
      }
      data.password = await hashPassword(password);
      passwordReset = true;
    }

    const target = await prisma.user.findUnique({ where: { id }, select: { id: true } });
    if (!target) {
      return NextResponse.json({ error: 'User tidak ditemukan' }, { status: 404 });
    }

    const updatedUser = await prisma.user.update({
      where: { id },
      data,
      select: {
        id: true,
        username: true,
        name: true,
        role: true,
        workspace: true,
        isActive: true,
        updatedAt: true,
      },
    });

    if (passwordReset) {
      const actor = await getRequestUser(req);
      await createLog(
        'AUTH',
        'SUCCESS',
        `Password user "${updatedUser.username}" direset oleh admin "${actor?.username ?? 'tidak diketahui'}"`
      );
    } else {
      await createLog('AUTH', 'SUCCESS', `User "${updatedUser.username}" berhasil diperbarui`);
    }

    return NextResponse.json({ user: updatedUser });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const { id } = params;

    // Check currently logged in user to prevent self-deletion
    const token = req.cookies.get(AUTH_COOKIE_NAME)?.value;
    if (token) {
      const current = await verifyAuthToken(token);
      if (current && current.id === id) {
        return NextResponse.json(
          { error: 'Anda tidak dapat menghapus akun Anda sendiri saat sedang login' },
          { status: 400 }
        );
      }
    }

    const targetUser = await prisma.user.findUnique({ where: { id } });
    if (!targetUser) {
      return NextResponse.json({ error: 'User tidak ditemukan' }, { status: 404 });
    }

    // Prevent deleting the last admin
    if (targetUser.role === 'ADMIN') {
      const adminCount = await prisma.user.count({ where: { role: 'ADMIN' } });
      if (adminCount <= 1) {
        return NextResponse.json(
          { error: 'Tidak dapat menghapus satu-satunya administrator' },
          { status: 400 }
        );
      }
    }

    await prisma.user.delete({ where: { id } });
    await createLog('AUTH', 'SUCCESS', `User "${targetUser.username}" berhasil dihapus`);

    return NextResponse.json({ ok: true, message: 'User berhasil dihapus' });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
