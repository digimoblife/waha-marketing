import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { waha } from '@/lib/waha';
import { createLog } from '@/lib/logger';
import { getRequestUser } from '@/lib/session-user';
import { PRIMARY_SESSION } from '@/lib/chat-key';
import { forgetNumberWorkspace, isWorkspace } from '@/lib/whatsapp-numbers';

export const dynamic = 'force-dynamic';

// PATCH: ubah nama tampilan dan/atau workspace sebuah nomor.
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const row = await prisma.whatsappNumber.findUnique({ where: { id: params.id } });
    if (!row || row.archivedAt) return NextResponse.json({ error: 'Nomor tidak ditemukan' }, { status: 404 });

    const body = await req.json().catch(() => ({}));
    const data: { label?: string; workspace?: string } = {};
    if (body.label !== undefined) {
      const label = String(body.label).trim().slice(0, 40);
      if (!label) return NextResponse.json({ error: 'Nama nomor wajib diisi' }, { status: 400 });
      const dup = await prisma.whatsappNumber.findFirst({
        where: { id: { not: row.id }, archivedAt: null, label: { equals: label, mode: 'insensitive' } },
      });
      if (dup) return NextResponse.json({ error: 'Nama nomor sudah dipakai' }, { status: 409 });
      data.label = label;
    }
    if (body.workspace !== undefined) {
      if (!isWorkspace(body.workspace)) return NextResponse.json({ error: 'Workspace tidak valid' }, { status: 400 });
      // Fase 1: broadcast, chat baru, dan cek nomor masih lewat nomor utama, jadi nomor utama tetap Support.
      if (row.session === PRIMARY_SESSION && body.workspace !== 'SUPPORT') {
        return NextResponse.json({ error: 'Nomor utama harus tetap di workspace Support' }, { status: 400 });
      }
      data.workspace = body.workspace;
    }

    const updated = await prisma.whatsappNumber.update({ where: { id: row.id }, data });
    forgetNumberWorkspace(row.session);

    const user = await getRequestUser(req);
    await createLog(
      'SESSION_CHANGE',
      'SUCCESS',
      `Nomor "${row.label}" diubah oleh ${user?.name || 'Admin'}`,
      { session: row.session, ...data }
    );
    return NextResponse.json({ ok: true, number: updated });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// DELETE: logout & hapus sesi di WAHA, lalu arsipkan nomornya. Riwayat chat tetap di workspace-nya.
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const row = await prisma.whatsappNumber.findUnique({ where: { id: params.id } });
    if (!row || row.archivedAt) return NextResponse.json({ error: 'Nomor tidak ditemukan' }, { status: 404 });
    if (row.session === PRIMARY_SESSION) {
      return NextResponse.json({ error: 'Nomor utama tidak bisa dihapus' }, { status: 400 });
    }

    const removed = await waha.deleteSession(row.session);
    if (!removed.ok && removed.status !== 404) {
      const reason = removed.data?.message || removed.data?.error || `HTTP ${removed.status}`;
      return NextResponse.json({ error: `WAHA gagal menghapus sesi: ${reason}` }, { status: 502 });
    }
    await prisma.whatsappNumber.update({ where: { id: row.id }, data: { archivedAt: new Date() } });
    forgetNumberWorkspace(row.session);

    const user = await getRequestUser(req);
    await createLog('SESSION_CHANGE', 'WARNING', `Nomor "${row.label}" dihapus oleh ${user?.name || 'Admin'}`, {
      session: row.session,
    });
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
