import { OutboundBlocked, paceOutbound } from './outbound-pacer';
import { prisma } from './prisma';
import { waha } from './waha';
import { createLog } from './logger';
import { getWorkspaceSettings } from './settings';
import { interpolateTemplate } from './template-utils';
import { markMessageProcessed } from './msg-cache';
import { PRIMARY_SESSION, chatKey } from '@/lib/chat-key';
import { isAiAllowedForSession, recordNumberLimits } from './whatsapp-numbers';
import {
  countOutreachSentToday,
  detectWhatsappLimitError,
  isNumberPaused,
  listActiveNumbers,
  outreachSentTodayBySession,
  routeOutreachContact,
} from './workspace';

const globalForWorker = globalThis as unknown as {
  activeBroadcastCampaigns?: Set<string>;
};

if (!globalForWorker.activeBroadcastCampaigns) {
  globalForWorker.activeBroadcastCampaigns = new Set<string>();
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomDelayMs(minSec: number, maxSec: number) {
  const safeMin = Math.max(1, minSec);
  const safeMax = Math.max(safeMin, maxSec);
  const sec = safeMin + Math.random() * (safeMax - safeMin);
  return Math.round(sec * 1000);
}

/**
 * Count outgoing messages sent since 00:00 WIB today
 */
export async function getSentTodayCount(): Promise<number> {
  const now = new Date();
  const wibOffset = 7 * 60 * 60 * 1000;
  const wibNow = new Date(now.getTime() + wibOffset);
  const wibStart = new Date(
    Date.UTC(wibNow.getUTCFullYear(), wibNow.getUTCMonth(), wibNow.getUTCDate()) - wibOffset
  );

  return await prisma.message.count({
    where: {
      fromMe: true,
      timestamp: { gte: wibStart },
    },
  });
}

/**
 * Restarts workers for campaigns still marked RUNNING. The worker lives in process memory, so
 * after a restart or redeploy those campaigns would otherwise stay RUNNING forever with
 * QUEUED recipients. Safe to call repeatedly: active campaigns are skipped.
 */
export async function resumeRunningBroadcasts(): Promise<string[]> {
  const running = await prisma.broadcastCampaign.findMany({
    where: { status: 'RUNNING' },
    select: { id: true, name: true },
  });
  const activeSet = globalForWorker.activeBroadcastCampaigns!;
  const resumed: string[] = [];
  for (const campaign of running) {
    if (activeSet.has(campaign.id)) continue;
    triggerBroadcastWorker(campaign.id);
    resumed.push(campaign.id);
    await createLog(
      'BROADCAST',
      'WARNING',
      `Campaign "${campaign.name}" dilanjutkan otomatis setelah server dimulai ulang`,
      { campaignId: campaign.id }
    );
  }
  return resumed;
}

/**
 * Fire-and-forget campaign runner with DB-backed pause/cancel, daily guardrail, and circuit breaker.
 */
export function triggerBroadcastWorker(campaignId: string) {
  const activeSet = globalForWorker.activeBroadcastCampaigns!;
  if (activeSet.has(campaignId)) return;

  activeSet.add(campaignId);
  runBroadcastLoop(campaignId)
    .catch((err) => {
      console.error(`[BroadcastWorker] Campaign ${campaignId} crashed:`, err);
    })
    .finally(() => {
      activeSet.delete(campaignId);
    });
}

type RecipientRow = Awaited<ReturnType<typeof prisma.broadcastRecipient.findFirst>> & {};

type NextPick =
  | { kind: 'send'; recipient: RecipientRow; session: string; label: string }
  | { kind: 'done' }
  | { kind: 'blocked'; note: string };

async function pauseCampaign(campaignId: string, name: string, note: string) {
  await prisma.broadcastCampaign.updateMany({
    where: { id: campaignId, status: 'RUNNING' },
    data: { status: 'PAUSED', statusNote: note },
  });
  await createLog('BROADCAST', 'WARNING', `Campaign "${name}" otomatis dijeda: ${note}`, { campaignId });
}

/**
 * Penerima berikutnya beserta nomor pengirimnya.
 * - Broadcast merchant (Support) memakai nomor yang dipilih saat membuat campaign.
 * - Broadcast Outreach dibagi bergiliran ke nomor Outreach aktif; calon seller yang pernah
 *   dihubungi tetap memakai nomor lamanya. Bila nomor lamanya sedang dijeda WhatsApp, ia
 *   dilewati dulu (`deferred`) dan campaign lanjut ke penerima lain.
 */
async function pickNext(
  campaign: { id: string; audience: string; session: string | null },
  deferred: Set<string>
): Promise<NextPick> {
  if (campaign.audience !== 'LEAD') {
    const session = campaign.session || PRIMARY_SESSION;
    const row = await prisma.whatsappNumber.findUnique({ where: { session } });
    if (row?.archivedAt) return { kind: 'blocked', note: `nomor "${row.label}" sudah dihapus. Buat campaign baru dengan nomor lain.` };
    if (row && isNumberPaused(row)) return { kind: 'blocked', note: `nomor "${row.label}" sedang dijeda WhatsApp.` };
    const recipient = await prisma.broadcastRecipient.findFirst({
      where: { campaignId: campaign.id, status: 'QUEUED' },
      orderBy: { id: 'asc' },
    });
    if (!recipient) return { kind: 'done' };
    return { kind: 'send', recipient, session, label: row?.label || session };
  }

  const numbers = await listActiveNumbers('OUTREACH');
  if (numbers.length === 0) {
    const anyQueued = await prisma.broadcastRecipient.count({ where: { campaignId: campaign.id, status: 'QUEUED' } });
    return anyQueued
      ? { kind: 'blocked', note: 'belum ada nomor WhatsApp di workspace Outreach.' }
      : { kind: 'done' };
  }
  const counts = await outreachSentTodayBySession();
  while (true) {
    const batch = await prisma.broadcastRecipient.findMany({
      where: { campaignId: campaign.id, status: 'QUEUED', id: { notIn: Array.from(deferred) } },
      orderBy: { id: 'asc' },
      take: 50,
    });
    if (batch.length === 0) {
      return deferred.size > 0
        ? { kind: 'blocked', note: `${deferred.size} kontak menunggu nomor Outreach-nya selesai dijeda WhatsApp.` }
        : { kind: 'done' };
    }
    for (const recipient of batch) {
      const routed = await routeOutreachContact(recipient.jid, numbers, counts);
      if (routed.ok) {
        const label = numbers.find((n) => n.session === routed.session)?.label || routed.session;
        return { kind: 'send', recipient, session: routed.session, label };
      }
      if (routed.reason === 'STICKY_PAUSED') {
        deferred.add(recipient.id);
        continue;
      }
      return { kind: 'blocked', note: 'semua nomor Outreach sedang dijeda WhatsApp.' };
    }
  }
}

/**
 * Menyimpan status jeda WhatsApp sebuah nomor setelah pengiriman ditolak karena batas kirim.
 * Mengembalikan true bila nomor itu kini tercatat dijeda (antrean bisa dialihkan).
 */
async function markNumberLimited(session: string, kind: 'TIMELOCK' | 'CAPPING'): Promise<boolean> {
  const [timelock, capping] = await Promise.all([
    waha.getTimelock(session).catch(() => null),
    waha.getCapping(session).catch(() => null),
  ]);
  if (timelock || capping) await recordNumberLimits(session, { timelock, capping });
  // WAHA tidak menjawab: anggap dijeda satu jam agar antrean pindah ke nomor lain.
  const row = await prisma.whatsappNumber.findUnique({ where: { session } });
  if (row && !isNumberPaused(row)) {
    await prisma.whatsappNumber.update({
      where: { session },
      data:
        kind === 'TIMELOCK'
          ? { timelockActive: true, timelockEndsAt: new Date(Date.now() + 3600_000), limitsCheckedAt: new Date() }
          : { cappingStatus: 'CAPPED', limitsCheckedAt: new Date() },
    });
  }
  return Boolean(row);
}

async function runBroadcastLoop(campaignId: string) {
  let consecutiveErrors = 0;
  const deferred = new Set<string>();

  while (true) {
    const campaign = await prisma.broadcastCampaign.findUnique({
      where: { id: campaignId },
    });

    if (!campaign || campaign.status !== 'RUNNING') {
      break;
    }

    // Check daily guardrail quota before sending
    const settings = await getWorkspaceSettings();
    const sentToday = await getSentTodayCount();
    if (sentToday >= settings.guardrail.maxDailyMessages) {
      await pauseCampaign(
        campaignId,
        campaign.name,
        `kuota pesan harian (${sentToday}/${settings.guardrail.maxDailyMessages}) tercapai.`
      );
      break;
    }

    if (campaign.audience === 'LEAD') {
      const outreachToday = await countOutreachSentToday();
      if (outreachToday >= settings.guardrail.outreachDailyLimit) {
        await pauseCampaign(
          campaignId,
          campaign.name,
          `batas kontak Outreach hari ini (${outreachToday}/${settings.guardrail.outreachDailyLimit}) tercapai. Lanjutkan besok.`
        );
        break;
      }
    }

    const pick = await pickNext(campaign, deferred);
    if (pick.kind === 'done') {
      await prisma.broadcastCampaign.update({
        where: { id: campaignId },
        data: { status: 'COMPLETED', completedAt: new Date(), statusNote: null },
      });
      await createLog(
        'BROADCAST',
        'SUCCESS',
        `Campaign "${campaign.name}" selesai: ${campaign.sentCount} terkirim, ${campaign.failedCount} gagal`
      );
      break;
    }
    if (pick.kind === 'blocked') {
      await pauseCampaign(campaignId, campaign.name, pick.note);
      break;
    }
    const { recipient: nextRecipient, session } = pick;
    const chatId = chatKey(session, nextRecipient.jid);

    // Interpolate message per recipient
    const personalizedText = interpolateTemplate(campaign.messageBody, {
      name: nextRecipient.contactName,
      storeName: nextRecipient.storeName,
      category: nextRecipient.businessCategory,
    });

    try {
      const wahaRes = await paceOutbound('BROADCAST', async (waitAfterManual) => {
        await waitAfterManual();
        const current = await prisma.broadcastCampaign.findUnique({
          where: { id: campaignId }, select: { status: true },
        });
        if (current?.status !== 'RUNNING') throw new OutboundBlocked('CANCELLED');
        return waha.sendText(nextRecipient.jid, personalizedText, undefined, session);
      });
      if (wahaRes?.error || wahaRes?.statusCode >= 400) {
        const limit = detectWhatsappLimitError(wahaRes);
        // Penerima tetap di antrean; iterasi berikutnya memilih nomor lain (atau menunda
        // calon seller yang terikat ke nomor ini).
        if (limit && (await markNumberLimited(session, limit))) {
          await createLog(
            'SESSION_CHANGE',
            'WARNING',
            `Nomor "${pick.label}" dijeda WhatsApp (${limit === 'TIMELOCK' ? 'kontak baru diblok sementara' : 'kuota pesan habis'}) saat broadcast "${campaign.name}"`,
            { session, campaignId }
          );
          await sleep(2000);
          continue;
        }
        throw new Error(wahaRes?.message || wahaRes?.error || 'WAHA menolak pengiriman');
      }

      const timestamp = new Date();
      const rawId = wahaRes?.id || wahaRes?.key?.id || `bc_${campaignId}_${nextRecipient.id}`;
      const msgId = typeof rawId === 'string' ? rawId : rawId?._serialized || `bc_${Date.now()}`;
      markMessageProcessed(msgId);

      // AI hanya menindaklanjuti balasan di nomor Support (AI Outreach menyusul).
      const aiAllowed = await isAiAllowedForSession(session);
      const useAi = campaign.enableAiFollowup && aiAllowed;
      const campaignCtxPayload = useAi
        ? JSON.stringify({
            campaignId: campaign.id,
            campaignName: campaign.name,
            audience: campaign.audience,
            goal:
              campaign.campaignGoal ||
              (campaign.audience === 'LEAD'
                ? 'Pandu calon seller (prospek) yang belum punya toko agar mendaftar akun seller Lapaq'
                : 'Follow-up awareness seller Lapaq yang belum menyelesaikan setup toko atau upload produk'),
            openerSent: personalizedText,
            sentAt: timestamp.toISOString(),
          })
        : undefined;

      // A chat an operator has taken over (or that waits on the technical team) keeps its
      // mode: a campaign must not silently switch the AI back on for that merchant.
      const existingChat = await prisma.chat.findUnique({
        where: { id: chatId },
        select: { agentMode: true },
      });
      const keepCurrentMode =
        existingChat?.agentMode === 'HUMAN_TAKEOVER' || existingChat?.agentMode === 'WAITING_TECH';

      // Ensure Chat exists and store Message so history appears in Inbox
      await prisma.chat.upsert({
        where: { id: chatId },
        create: {
          id: chatId,
          session,
          name: nextRecipient.contactName || nextRecipient.storeName || nextRecipient.phone,
          lastMessage: personalizedText,
          lastMessageAt: timestamp,
          unreadCount: 0,
          agentMode: useAi ? 'AI_ACTIVE' : 'HUMAN_TAKEOVER',
          campaignContext: campaignCtxPayload || null,
          contactId: nextRecipient.contactId || null,
        },
        update: {
          lastMessage: personalizedText,
          lastMessageAt: timestamp,
          ...(useAi
            ? {
                campaignContext: campaignCtxPayload,
                ...(keepCurrentMode ? {} : { agentMode: 'AI_ACTIVE' }),
              }
            : {}),
        },
      });

      await prisma.message
        .create({
          data: {
            id: msgId,
            chatId,
            contactId: nextRecipient.contactId || null,
            fromMe: true,
            outboundKind: 'BROADCAST',
            body: personalizedText,
            mediaType: 'text',
            ackStatus: 1,
            timestamp,
          },
        })
        .catch(() => null);

      // Prospek yang baru pertama kali disapa otomatis naik ke "Sudah Dihubungi".
      if (campaign.audience === 'LEAD' && nextRecipient.contactId) {
        await prisma.contact
          .updateMany({
            where: {
              id: nextRecipient.contactId,
              contactType: 'LEAD',
              OR: [{ leadStatus: 'NEW' }, { leadStatus: null }],
            },
            data: { leadStatus: 'CONTACTED' },
          })
          .catch(() => null);
      }

      await prisma.$transaction([
        prisma.broadcastRecipient.update({
          where: { id: nextRecipient.id },
          data: { status: 'SENT', session, sentAt: timestamp, error: null },
        }),
        prisma.broadcastCampaign.update({
          where: { id: campaignId },
          data: { sentCount: { increment: 1 } },
        }),
      ]);

      consecutiveErrors = 0;
    } catch (err: any) {
      if (err instanceof OutboundBlocked && ['OUTBOUND_LIMIT', 'OUTBOUND_CIRCUIT', 'CANCELLED'].includes(err.reason)) {
        if (err.reason !== 'CANCELLED') {
          await prisma.broadcastCampaign.updateMany({
            where: { id: campaignId, status: 'RUNNING' },
            data: {
              status: 'PAUSED',
              statusNote:
                err.reason === 'OUTBOUND_LIMIT'
                  ? 'batas pesan otomatis per jam tercapai.'
                  : 'pengiriman otomatis dihentikan sementara karena error beruntun.',
            },
          });
        }
        break;
      }
      consecutiveErrors++;
      const errMsg = err?.message || 'Gagal mengirim pesan';

      await prisma.$transaction([
        prisma.broadcastRecipient.update({
          where: { id: nextRecipient.id },
          data: { status: 'FAILED', error: errMsg, session },
        }),
        prisma.broadcastCampaign.update({
          where: { id: campaignId },
          data: { failedCount: { increment: 1 } },
        }),
      ]);

      await createLog(
        'BROADCAST',
        'ERROR',
        `Gagal broadcast ke ${nextRecipient.phone} (${campaign.name}): ${errMsg}`,
        { campaignId, recipientId: nextRecipient.id },
        errMsg
      );

      // Circuit breaker check
      if (consecutiveErrors >= settings.guardrail.circuitBreakerErrors) {
        await prisma.broadcastCampaign.update({
          where: { id: campaignId },
          data: { status: 'PAUSED', statusNote: `${consecutiveErrors} error berturut-turut (circuit breaker).` },
        });
        await createLog(
          'BROADCAST',
          'WARNING',
          `Circuit breaker aktif pada "${campaign.name}": ${consecutiveErrors} error berturut-turut, antrean otomatis dijeda`
        );
        break;
      }
    }

    // Wait anti-ban delay respecting admin minimum delay
    const minSec = Math.max(campaign.delayMinSec, settings.guardrail.minDelaySec);
    const maxSec = Math.max(campaign.delayMaxSec, minSec + 2);
    const delayMs = randomDelayMs(minSec, maxSec);

    // Sleep in 1s chunks so PAUSE/CANCEL reacts quickly
    let elapsed = 0;
    while (elapsed < delayMs) {
      const step = Math.min(1000, delayMs - elapsed);
      await sleep(step);
      elapsed += step;
      const check = await prisma.broadcastCampaign.findUnique({
        where: { id: campaignId },
        select: { status: true },
      });
      if (!check || check.status !== 'RUNNING') {
        return;
      }
    }
  }
}
