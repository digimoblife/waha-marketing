import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { waha } from '@/lib/waha';
import { createLog } from '@/lib/logger';
import { getRequestUser } from '@/lib/session-user';
import { recordNumberLimits } from '@/lib/whatsapp-numbers';

export const dynamic = 'force-dynamic';

const ACTIONS = ['start', 'stop', 'restart', 'logout', 'reset', 'apply-config', 'check-limits'] as const;
type Action = (typeof ACTIONS)[number];

// POST: kendalikan sesi WAHA milik sebuah nomor.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const row = await prisma.whatsappNumber.findFirst({ where: { id: params.id, archivedAt: null } });
    if (!row) return NextResponse.json({ error: 'Nomor tidak ditemukan' }, { status: 404 });

    const body = await req.json().catch(() => ({}));
    const action = body.action as Action;
    if (!ACTIONS.includes(action)) return NextResponse.json({ error: 'Aksi tidak dikenal' }, { status: 400 });

    const config = { label: row.label, workspace: row.workspace };
    let result: { ok: boolean; status: number; data: any };
    switch (action) {
      case 'start':
        result = await waha.ensureStarted(row.session, config);
        break;
      case 'stop':
        result = { ok: true, status: 200, data: await waha.stopSession(row.session) };
        break;
      case 'restart':
        result = { ok: true, status: 200, data: await waha.restartSession(row.session) };
        break;
      case 'logout':
        result = { ok: true, status: 200, data: await waha.logoutSession(row.session) };
        break;
      case 'reset': {
        // Untuk sesi FAILED (mis. nomor habis disuspend): hapus login lama lalu mulai ulang agar
        // WAHA meminta QR baru, bukan mencoba masuk dengan kredensial yang sudah ditolak.
        await waha.logoutSession(row.session).catch(() => null);
        result = await waha.ensureStarted(row.session, config);
        break;
      }
      case 'apply-config': {
        // Menyamakan konfigurasi sesi (metadata workspace, filter event, nama perangkat). WAHA
        // me-restart sesi yang sedang berjalan; akun tetap tertaut.
        const existing = await waha.getSession(row.session);
        result = existing
          ? await waha.updateSessionConfig(row.session, config)
          : await waha.createSession(row.session, config, true);
        break;
      }
      case 'check-limits': {
        // Tanya langsung ke WhatsApp; WhatsApp tidak selalu mengabarkan perubahan lewat event.
        const [timelock, capping] = await Promise.all([waha.getTimelock(row.session), waha.getCapping(row.session)]);
        await recordNumberLimits(row.session, { timelock, capping });
        result = { ok: Boolean(timelock || capping), status: 200, data: { timelock, capping } };
        if (!result.ok) {
          return NextResponse.json({ error: 'WAHA tidak mengembalikan status batas kirim. Pastikan nomor tersambung.' }, { status: 502 });
        }
        return NextResponse.json({ ok: true, ...result.data });
      }
    }

    if (!result.ok || result.data?.error) {
      const reason = result.data?.message || result.data?.error || `HTTP ${result.status}`;
      return NextResponse.json({ error: `WAHA gagal: ${reason}` }, { status: 502 });
    }

    if (action !== 'start') {
      const user = await getRequestUser(req);
      await createLog(
        'SESSION_CHANGE',
        action === 'logout' || action === 'reset' ? 'WARNING' : 'SUCCESS',
        `Nomor "${row.label}": ${action} oleh ${user?.name || 'Admin'}`,
        { session: row.session, action }
      );
    }
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
