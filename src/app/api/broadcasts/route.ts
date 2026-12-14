import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { sanitizePhone, phoneToJid } from '@/lib/phone';
import { getRequestUser } from '@/lib/session-user';
import { getWorkspaceSettings } from '@/lib/settings';
import { triggerBroadcastWorker, getSentTodayCount } from '@/lib/broadcast-worker';
import { createLog } from '@/lib/logger';
import { PRIMARY_SESSION } from '@/lib/chat-key';
import {
  countOutreachSentToday,
  getViewer,
  isNumberPaused,
  listActiveNumbers,
  outreachSentTodayBySession,
} from '@/lib/workspace';

/** Broadcast merchant milik workspace Support, broadcast calon seller milik Outreach. */
const AUDIENCE_BY_WORKSPACE = { SUPPORT: 'MERCHANT', OUTREACH: 'LEAD' } as const;

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const viewer = await getViewer(req);
    if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const audience = AUDIENCE_BY_WORKSPACE[viewer.workspace];
    const campaigns = await prisma.broadcastCampaign.findMany({
      where: { audience },
      orderBy: { createdAt: 'desc' },
      take: 30,
      include: {
        recipients: {
          orderBy: { id: 'asc' },
          take: 200,
        },
      },
    });

    const sentToday = await getSentTodayCount();
    const settings = await getWorkspaceSettings();

    // Nomor pengirim yang tersedia di workspace ini, beserta status jeda WhatsApp-nya.
    const [numbers, perNumberToday, outreachToday] = await Promise.all([
      listActiveNumbers(viewer.workspace),
      viewer.workspace === 'OUTREACH' ? outreachSentTodayBySession() : Promise.resolve(new Map<string, number>()),
      viewer.workspace === 'OUTREACH' ? countOutreachSentToday() : Promise.resolve(0),
    ]);
    const labels = new Map(
      (
        await prisma.whatsappNumber.findMany({
          where: { session: { in: Array.from(new Set(campaigns.map((c) => c.session).concat(campaigns.flatMap((c) => c.recipients.map((r) => r.session))).filter(Boolean) as string[])) } },
          select: { session: true, label: true },
        })
      ).map((n) => [n.session, n.label])
    );

    return NextResponse.json({
      workspace: viewer.workspace,
      audience,
      campaigns,
      numberLabels: Object.fromEntries(labels),
      numbers: numbers.map((n) => ({
        session: n.session,
        label: n.label,
        isPrimary: n.session === PRIMARY_SESSION,
        paused: isNumberPaused(n),
        sentToday: perNumberToday.get(n.session) || 0,
      })),
      quota: {
        sentToday,
        maxDailyMessages: settings.guardrail.maxDailyMessages,
        minDelaySec: settings.guardrail.minDelaySec,
        maxRecipientsPerCampaign: settings.guardrail.maxRecipientsPerCampaign,
        outreachSentToday: outreachToday,
        outreachDailyLimit: settings.guardrail.outreachDailyLimit,
      },
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const viewer = await getViewer(req);
    if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const body = await req.json();
    const name = String(body.name || '').trim();
    const messageBody = String(body.messageBody || '').trim();
    const templateId = body.templateId ? String(body.templateId) : null;
    const startNow = body.startNow !== false;
    const rawRecipients: Array<{
      phone: string;
      contactId?: string | null;
      storeName?: string | null;
      contactName?: string | null;
      businessCategory?: string | null;
    }> = Array.isArray(body.recipients) ? body.recipients : [];

    if (!name || !messageBody) {
      return NextResponse.json(
        { error: 'Nama campaign dan isi pesan wajib diisi' },
        { status: 400 }
      );
    }

    if (rawRecipients.length === 0) {
      return NextResponse.json(
        { error: 'Pilih minimal 1 nomor penerima WhatsApp' },
        { status: 400 }
      );
    }

    const settings = await getWorkspaceSettings();
    const sentToday = await getSentTodayCount();

    // Deduplicate and sanitize recipient numbers
    const uniqueMap = new Map<string, (typeof rawRecipients)[number] & { cleanPhone: string; jid: string }>();
    for (const r of rawRecipients) {
      const cleanPhone = sanitizePhone(r.phone || '');
      if (!cleanPhone || cleanPhone.length < 8) continue;
      if (!uniqueMap.has(cleanPhone)) {
        uniqueMap.set(cleanPhone, {
          ...r,
          cleanPhone,
          jid: phoneToJid(cleanPhone),
        });
      }
    }

    const recipients = Array.from(uniqueMap.values());
    if (recipients.length === 0) {
      return NextResponse.json({ error: 'Tidak ada nomor telepon yang valid' }, { status: 400 });
    }

    if (recipients.length > settings.guardrail.maxRecipientsPerCampaign) {
      return NextResponse.json(
        {
          error: `Maksimal penerima per campaign adalah ${settings.guardrail.maxRecipientsPerCampaign} nomor (sesuai guardrail Admin).`,
        },
        { status: 400 }
      );
    }

    if (sentToday >= settings.guardrail.maxDailyMessages) {
      return NextResponse.json(
        {
          error: `Kuota pesan harian (${sentToday}/${settings.guardrail.maxDailyMessages}) sudah tercapai. Ubah di Pengaturan Admin jika perlu.`,
        },
        { status: 400 }
      );
    }

    const requestedMin = Number(body.delayMinSec) || settings.guardrail.minDelaySec;
    const requestedMax = Number(body.delayMaxSec) || requestedMin + 10;
    const delayMinSec = Math.max(requestedMin, settings.guardrail.minDelaySec);
    const delayMaxSec = Math.max(requestedMax, delayMinSec + 2);

    const user = await getRequestUser(req);

    // Jenis broadcast mengikuti workspace yang sedang dibuka, bukan pilihan di form.
    const audience = AUDIENCE_BY_WORKSPACE[viewer.workspace];
    const numbers = await listActiveNumbers(viewer.workspace);
    let session: string | null = null;
    if (audience === 'MERCHANT') {
      const requested = body.session ? String(body.session) : PRIMARY_SESSION;
      const chosen = numbers.find((n) => n.session === requested);
      if (!chosen && requested !== PRIMARY_SESSION) {
        return NextResponse.json({ error: 'Nomor pengirim harus nomor aktif di workspace Support' }, { status: 400 });
      }
      session = requested;
    } else if (numbers.length === 0) {
      return NextResponse.json(
        { error: 'Belum ada nomor WhatsApp di workspace Outreach. Minta Admin menambahkannya di Pengaturan › Nomor WhatsApp.' },
        { status: 400 }
      );
    }
    // AI Outreach belum tersedia: balasan calon seller ditangani operator.
    const enableAiFollowup = audience === 'MERCHANT' && Boolean(body.enableAiFollowup);
    const campaignGoal = body.campaignGoal
      ? String(body.campaignGoal).trim().slice(0, 300)
      : null;

    const campaign = await prisma.broadcastCampaign.create({
      data: {
        name,
        templateId,
        messageBody,
        delayMinSec,
        delayMaxSec,
        status: startNow ? 'RUNNING' : 'DRAFT',
        audience,
        session,
        enableAiFollowup,
        campaignGoal,
        totalCount: recipients.length,
        createdById: user?.id || null,
        createdByName: user?.name || user?.username || 'Operator',
        recipients: {
          create: recipients.map((r) => ({
            phone: r.cleanPhone,
            jid: r.jid,
            contactId: r.contactId || null,
            storeName: r.storeName || null,
            contactName: r.contactName || null,
            businessCategory: r.businessCategory || null,
            status: 'QUEUED',
          })),
        },
      },
      include: {
        recipients: true,
      },
    });

    await createLog(
      'BROADCAST',
      'SUCCESS',
      `Campaign "${campaign.name}" (${audience === 'LEAD' ? 'Outreach' : 'Merchant'}) dibuat oleh ${campaign.createdByName} (${recipients.length} penerima, delay ${delayMinSec}-${delayMaxSec}s)`
    );

    if (startNow) {
      triggerBroadcastWorker(campaign.id);
    }

    return NextResponse.json({ ok: true, campaign });
  } catch (err: any) {
    console.error('Create broadcast error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
