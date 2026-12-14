import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { waha } from '@/lib/waha';
import { sanitizePhone } from '@/lib/phone';

export const dynamic = 'force-dynamic';

// POST: minta kode tautan untuk login lewat nomor telepon (alternatif scan QR).
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const row = await prisma.whatsappNumber.findFirst({ where: { id: params.id, archivedAt: null }, select: { session: true } });
    if (!row) return NextResponse.json({ error: 'Nomor tidak ditemukan' }, { status: 404 });

    const body = await req.json().catch(() => ({}));
    const phoneNumber = sanitizePhone(String(body.phoneNumber || '')).replace(/\D/g, '');
    if (phoneNumber.length < 9 || phoneNumber.length > 15) {
      return NextResponse.json({ error: 'Nomor HP tidak valid' }, { status: 400 });
    }

    const res = await waha.requestPairingCode(row.session, phoneNumber);
    const code = res.data?.code;
    if (!res.ok || typeof code !== 'string') {
      const reason = res.data?.message || res.data?.error || `HTTP ${res.status}`;
      return NextResponse.json(
        { error: `Kode pairing gagal dibuat (${reason}). Pastikan status nomor "Scan QR", atau pakai Scan QR.` },
        { status: 502 }
      );
    }
    return NextResponse.json({ ok: true, code });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
