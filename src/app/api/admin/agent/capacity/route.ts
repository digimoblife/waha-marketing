import { NextResponse } from 'next/server';
import { getAgentCapacity } from '@/lib/agent/capacity';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    return NextResponse.json(await getAgentCapacity(), { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'Data kapasitas belum tersedia.' }, { status: 503 });
  }
}
