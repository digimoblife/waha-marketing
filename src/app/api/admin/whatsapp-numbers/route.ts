import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { waha } from '@/lib/waha';
import { createLog } from '@/lib/logger';
import { getRequestUser } from '@/lib/session-user';
import { PRIMARY_SESSION } from '@/lib/chat-key';
import {
  ensurePrimaryNumber,
  forgetNumberWorkspace,
  generateSessionName,
  isWorkspace,
  recordNumberLimits,
} from '@/lib/whatsapp-numbers';

export const dynamic = 'force-dynamic';

/** Awal hari ini (WIB) dalam UTC, untuk menghitung pesan terkirim hari ini. */
function startOfTodayWib(now = new Date()) {
  const wib = new Date(now.getTime() + 7 * 3600_000);
  return new Date(Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth(), wib.getUTCDate()) - 7 * 3600_000);
}

// GET: daftar nomor beserta status sesi WAHA, akun tertaut, batas kirim, dan jumlah terkirim hari ini.
export async function GET() {
  try {
    await ensurePrimaryNumber();
    const [rows, sessions] = await Promise.all([
      prisma.whatsappNumber.findMany({ where: { archivedAt: null }, orderBy: [{ workspace: 'desc' }, { createdAt: 'asc' }] }),
      waha.listSessions(),
    ]);
    const bySession = new Map((sessions || []).map((s) => [s.name, s]));

    // Status batas kirim terakhir yang diketahui WAHA ada di /me; hanya untuk sesi yang tersambung.
    await Promise.all(
      rows
        .filter((r) => bySession.get(r.session)?.status === 'WORKING')
        .map(async (r) => {
          const me = await waha.getMe(r.session);
          if (me) {
            await recordNumberLimits(r.session, {
              me,
              timelock: me.reachoutTimelock ?? { isActive: false },
              capping: me.messageCapping ?? null,
            });
          }
        })
    );

    const since = startOfTodayWib();
    const fresh = await prisma.whatsappNumber.findMany({ where: { archivedAt: null }, orderBy: [{ workspace: 'desc' }, { createdAt: 'asc' }] });
    const numbers = await Promise.all(
      fresh.map(async (r) => {
        const live = bySession.get(r.session);
        const sentToday = await prisma.message.count({
          where: { fromMe: true, timestamp: { gte: since }, chat: { session: r.session } },
        });
        return {
          ...r,
          isPrimary: r.session === PRIMARY_SESSION,
          status: sessions === null ? 'UNKNOWN' : live?.status || 'NOT_FOUND',
          me: live?.me ? { id: live.me.id, pushName: live.me.pushName || null } : null,
          sentToday,
        };
      })
    );

    return NextResponse.json({
      numbers,
      wahaReachable: sessions !== null,
      webhookHmac: Boolean(process.env.WAHA_WEBHOOK_HMAC_KEY),
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// POST: tambah nomor baru (sesi WAHA baru langsung dijalankan agar QR / kode pairing tersedia).
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const label = String(body.label || '').trim().slice(0, 40);
    const workspace = body.workspace;
    if (!label) return NextResponse.json({ error: 'Nama nomor wajib diisi' }, { status: 400 });
    if (!isWorkspace(workspace)) return NextResponse.json({ error: 'Workspace tidak valid' }, { status: 400 });
    if (await prisma.whatsappNumber.findFirst({ where: { archivedAt: null, label: { equals: label, mode: 'insensitive' } } })) {
      return NextResponse.json({ error: 'Nama nomor sudah dipakai' }, { status: 409 });
    }

    const session = await generateSessionName(label);
    const row = await prisma.whatsappNumber.create({ data: { session, label, workspace } });
    const created = await waha.createSession(session, { label, workspace }, true);
    if (!created.ok) {
      await prisma.whatsappNumber.delete({ where: { id: row.id } }).catch(() => null);
      const reason = created.data?.message || created.data?.error || `HTTP ${created.status}`;
      return NextResponse.json({ error: `WAHA menolak membuat sesi: ${reason}` }, { status: 502 });
    }
    forgetNumberWorkspace(session);

    const user = await getRequestUser(req);
    await createLog('SESSION_CHANGE', 'SUCCESS', `Nomor "${label}" (${workspace}) ditambahkan oleh ${user?.name || 'Admin'}`, {
      session,
      workspace,
    });
    return NextResponse.json({ ok: true, number: row });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
