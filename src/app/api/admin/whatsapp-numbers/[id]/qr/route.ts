import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { waha } from '@/lib/waha';

export const dynamic = 'force-dynamic';

// GET: gambar QR untuk menautkan nomor (tersedia saat status SCAN_QR_CODE).
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const row = await prisma.whatsappNumber.findFirst({ where: { id: params.id, archivedAt: null }, select: { session: true } });
  if (!row) return new NextResponse('Nomor tidak ditemukan', { status: 404 });
  const image = await waha.getQRImage(row.session);
  if (!image) return new NextResponse('QR code belum siap', { status: 404 });
  return new NextResponse(image, {
    headers: { 'Content-Type': 'image/png', 'Cache-Control': 'no-store, no-cache, must-revalidate' },
  });
}
