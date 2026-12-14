import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { PRIMARY_SESSION } from '@/lib/chat-key';
import { getViewer, getWorkspaceSessions, startOfTodayWib } from '@/lib/workspace';

export const dynamic = 'force-dynamic';

type SentRow = {
  id: string;
  campaignId: string;
  session: string | null;
  contactId: string | null;
  sentAt: Date;
  replied: boolean;
};

type WaitingRow = { chatId: string; timestamp: Date; body: string | null };

/**
 * Funnel Outreach: Total prospek → Dihubungi → Membalas → Tertarik → Jadi Merchant, ditambah
 * rekap per campaign dan per nomor, serta daftar calon seller yang balasannya belum dijawab.
 * Semua angka dihitung dari data yang sudah ada (penerima broadcast, pesan masuk, status prospek).
 */
export async function GET(req: NextRequest) {
  const viewer = await getViewer(req);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (viewer.role !== 'ADMIN' && viewer.workspace !== 'OUTREACH') {
    return NextResponse.json({ error: 'Forbidden: bukan workspace Anda' }, { status: 403 });
  }

  try {
    const outreachSessions = await getWorkspaceSessions('OUTREACH');

    // Penerima broadcast Outreach yang terkirim, beserta apakah ada balasan setelah pesan terkirim
    // di chat nomor pengirimnya.
    const sent = await prisma.$queryRawUnsafe<SentRow[]>(
      `SELECT r.id, r."campaignId", r.session, r."contactId", r."sentAt",
              EXISTS (
                SELECT 1 FROM "Message" m
                WHERE m."fromMe" = false
                  AND m.timestamp > r."sentAt"
                  AND m."chatId" = CASE WHEN r.session IS NULL OR r.session = $1 THEN r.jid ELSE r.session || '|' || r.jid END
              ) AS replied
         FROM "BroadcastRecipient" r
         JOIN "BroadcastCampaign" c ON c.id = r."campaignId"
        WHERE c.audience = 'LEAD' AND r.status = 'SENT' AND r."sentAt" IS NOT NULL`,
      PRIMARY_SESSION
    );

    const leads = await prisma.contact.findMany({
      where: { OR: [{ contactType: 'LEAD' }, { leadConvertedAt: { not: null } }] },
      select: { id: true, leadStatus: true, leadConvertedAt: true },
    });
    const leadIds = new Set(leads.map((l) => l.id));
    const convertedAt = new Map(leads.filter((l) => l.leadConvertedAt).map((l) => [l.id, l.leadConvertedAt as Date]));

    // Balasan di nomor Outreach (termasuk chat yang dimulai operator, bukan dari broadcast).
    const inboundOnOutreach = outreachSessions.length
      ? await prisma.message.findMany({
          where: { fromMe: false, contactId: { not: null }, chat: { session: { in: outreachSessions } } },
          distinct: ['contactId'],
          select: { contactId: true },
        })
      : [];

    const contacted = new Set<string>();
    const replied = new Set<string>();
    for (const r of sent) {
      if (!r.contactId || !leadIds.has(r.contactId)) continue;
      contacted.add(r.contactId);
      if (r.replied) replied.add(r.contactId);
    }
    for (const m of inboundOnOutreach) if (m.contactId && leadIds.has(m.contactId)) replied.add(m.contactId);
    const interested = new Set<string>();
    for (const l of leads) {
      if (l.leadStatus && l.leadStatus !== 'NEW') contacted.add(l.id);
      if (l.leadStatus === 'INTERESTED' || l.leadConvertedAt) interested.add(l.id);
    }
    for (const id of Array.from(replied).concat(Array.from(interested))) contacted.add(id);

    const stages = [
      { key: 'TOTAL', label: 'Total Prospek', count: leads.length },
      { key: 'CONTACTED', label: 'Dihubungi', count: contacted.size },
      { key: 'REPLIED', label: 'Membalas', count: replied.size },
      { key: 'INTERESTED', label: 'Tertarik', count: interested.size },
      { key: 'CONVERTED', label: 'Jadi Merchant', count: convertedAt.size },
    ];

    // Rekap per campaign dan per nomor.
    const campaigns = await prisma.broadcastCampaign.findMany({
      where: { audience: 'LEAD' },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { id: true, name: true, status: true, createdAt: true, totalCount: true, failedCount: true },
    });
    const numberRows = await prisma.whatsappNumber.findMany({
      where: { session: { in: outreachSessions } },
      select: { session: true, label: true, archivedAt: true },
    });
    const todayStart = startOfTodayWib();

    type Tally = { sent: number; replied: number; converted: number; sentToday: number };
    const blank = (): Tally => ({ sent: 0, replied: 0, converted: 0, sentToday: 0 });
    const byCampaign = new Map<string, Tally>();
    const bySession = new Map<string, Tally>();
    for (const r of sent) {
      const conv = r.contactId ? convertedAt.get(r.contactId) : undefined;
      const isConverted = Boolean(conv && conv.getTime() >= new Date(r.sentAt).getTime());
      const isToday = new Date(r.sentAt).getTime() >= todayStart.getTime();
      for (const [map, key] of [
        [byCampaign, r.campaignId],
        [bySession, r.session || PRIMARY_SESSION],
      ] as const) {
        const t = map.get(key) || blank();
        t.sent++;
        if (r.replied) t.replied++;
        if (isConverted) t.converted++;
        if (isToday) t.sentToday++;
        map.set(key, t);
      }
    }

    // Calon seller yang pesan terakhirnya dari mereka (belum dijawab operator), terlama di atas.
    const waiting = outreachSessions.length
      ? await prisma.$queryRawUnsafe<WaitingRow[]>(
          `SELECT * FROM (
             SELECT DISTINCT ON (m."chatId") m."chatId", m."fromMe", m.timestamp, m.body
               FROM "Message" m
               JOIN "Chat" c ON c.id = m."chatId"
              WHERE c.session = ANY($1::text[]) AND c."isGroup" = false
              ORDER BY m."chatId", m.timestamp DESC
           ) last
           WHERE last."fromMe" = false
           ORDER BY last.timestamp ASC
           LIMIT 30`,
          outreachSessions
        )
      : [];
    const waitingChats = waiting.length
      ? await prisma.chat.findMany({
          where: { id: { in: waiting.map((w) => w.chatId) } },
          select: {
            id: true,
            name: true,
            session: true,
            status: true,
            contact: { select: { name: true, pushName: true, phone: true, leadStatus: true } },
            assignee: { select: { name: true } },
          },
        })
      : [];
    const chatById = new Map(waitingChats.map((c) => [c.id, c]));
    const labelBySession = new Map(numberRows.map((n) => [n.session, n.label]));

    return NextResponse.json({
      stages,
      campaigns: campaigns.map((c) => ({ ...c, ...(byCampaign.get(c.id) || blank()) })),
      numbers: numberRows.map((n) => ({
        session: n.session,
        label: n.label,
        archived: Boolean(n.archivedAt),
        ...(bySession.get(n.session) || blank()),
      })),
      followUps: waiting
        .filter((w) => chatById.get(w.chatId)?.status !== 'RESOLVED')
        .map((w) => {
          const chat = chatById.get(w.chatId);
          return {
            chatId: w.chatId,
            name: chat?.contact?.name || chat?.contact?.pushName || chat?.name || chat?.contact?.phone || w.chatId,
            numberLabel: chat ? labelBySession.get(chat.session) || chat.session : '',
            leadStatus: chat?.contact?.leadStatus || null,
            assignee: chat?.assignee?.name || null,
            lastMessage: w.body,
            waitingSince: w.timestamp,
          };
        }),
    });
  } catch (err: any) {
    console.error('Error in GET /api/outreach/funnel:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
