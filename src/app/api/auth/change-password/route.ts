import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { hashPassword, verifyPassword } from '@/lib/auth';
import { getRequestUser } from '@/lib/session-user';
import { validateNewPassword } from '@/lib/password-policy';
import { createLog } from '@/lib/logger';

export const dynamic = 'force-dynamic';

/**
 * Ganti password akun yang sedang login (Admin maupun Operator).
 * Wajib menyertakan password saat ini, supaya sesi yang dibajak tidak bisa mengambil alih akun.
 */
export async function POST(req: NextRequest) {
  try {
    const current = await getRequestUser(req);
    if (!current) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = body.newPassword;

    if (!currentPassword) {
      return NextResponse.json({ error: 'Password saat ini wajib diisi' }, { status: 400 });
    }
    const policyError = validateNewPassword(newPassword);
    if (policyError) {
      return NextResponse.json({ error: policyError }, { status: 400 });
    }

    const user = await prisma.user.findUnique({ where: { id: current.id } });
    if (!user || !user.isActive) {
      return NextResponse.json({ error: 'Akun tidak ditemukan atau nonaktif' }, { status: 403 });
    }

    if (!(await verifyPassword(currentPassword, user.password))) {
      await createLog('AUTH', 'ERROR', `Gagal ganti password: password saat ini salah untuk "${user.username}"`);
      return NextResponse.json({ error: 'Password saat ini salah' }, { status: 400 });
    }

    if (currentPassword === newPassword) {
      return NextResponse.json(
        { error: 'Password baru harus berbeda dari password saat ini' },
        { status: 400 }
      );
    }

    await prisma.user.update({
      where: { id: user.id },
      data: { password: await hashPassword(newPassword as string) },
    });

    await createLog('AUTH', 'SUCCESS', `User "${user.username}" mengganti password sendiri`);
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    console.error('Change password error:', err);
    return NextResponse.json({ error: 'Gagal mengganti password' }, { status: 500 });
  }
}
