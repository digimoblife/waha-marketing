import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { sanitizePhone, isLid, normalizeJid, jidToPhone } from '@/lib/phone';
import { resolveLidToPhone } from '@/lib/lid';
import { createLog } from '@/lib/logger';
import { forgetProcessedMessage, isMessageProcessed, markMessageProcessed, extractStanzaId } from '@/lib/msg-cache';
import {
  describeNonMediaMessage,
  detectMediaType,
  downloadWahaMedia,
  isWahaInternalMediaUrl,
} from '@/lib/waha-media';
import { getWorkspaceSettings, isOutsideWorkingHours } from '@/lib/settings';
import { evaluateBotGate } from '@/lib/agent/security-guard';
import { lockChat, storeInboundTurn } from '@/lib/agent/turn-store';
import { wakeTurnWorker } from '@/lib/agent/turn-worker';
import { sendAwayMessage } from '@/lib/agent/away-message';
import { flagAgentHelp } from '@/lib/agent/admin-handoff';
import { getOutboundStats } from '@/lib/outbound-pacer';
import { PRIMARY_SESSION, chatKey } from '@/lib/chat-key';
import { isAiAllowedForSession, recordNumberLimits } from '@/lib/whatsapp-numbers';
import { verifyWebhookSignature } from '@/lib/webhook-signature';

/**
 * WAHA Webhook Handler
 * Receives events from WAHA container:
 * - 'message' / 'message.any' (incoming & outgoing messages)
 * - 'message.ack' (sent/delivered/read receipt)
 * - 'session.status' (connection updates)
 */
export async function POST(req: NextRequest) {
  const receivedAt = new Date();
  let provisionalIds: string[] = [];
  try {
    const rawBody = await req.text();
    const signature = verifyWebhookSignature(rawBody, req.headers);
    if (!signature.ok) {
      console.warn(`[Webhook] Rejected: ${signature.reason}`);
      return NextResponse.json({ error: 'invalid signature' }, { status: 401 });
    }
    let payload: any;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ ok: true, ignored: 'invalid_json' });
    }
    const event = payload?.event;
    const data = payload?.payload;
    // Nomor (sesi WAHA) yang menerima/mengirim event ini.
    const session: string =
      typeof payload?.session === 'string' && payload.session ? payload.session : PRIMARY_SESSION;

    if (event === 'session.status') {
      // Status batas kirim WhatsApp ikut dikirim di event WORKING (reachoutTimelock / messageCapping).
      await recordNumberLimits(session, {
        timelock: data?.data?.reachoutTimelock ?? null,
        capping: data?.data?.messageCapping ?? null,
        me: payload?.me ?? null,
      }).catch((e) => console.warn('[Webhook] Could not record number limits:', e));
      return NextResponse.json({ ok: true, processed: 'session.status' });
    }

    if (!event || !data) {
      return NextResponse.json({ ok: true, ignored: true });
    }

    console.log(`[Webhook] Received event: ${event} (${session}), fromMe: ${data?.fromMe}, from: ${data?.from}, to: ${data?.to}`);

    // 1. Handle incoming / outgoing message
    if (event === 'message' || event === 'message.any') {
      const msgId = data.id;
      if (!msgId) {
        return NextResponse.json({ ok: true, ignored: 'no_id' });
      }

      const stanzaId = data._data?.key?.id || data.key?.id || extractStanzaId(msgId);

      // Fast in-memory deduplication: if this msgId or stanzaId is already being processed, discard immediately
      if (isMessageProcessed(msgId) || (stanzaId && isMessageProcessed(stanzaId))) {
        console.log(`[Webhook] Concurrent duplicate ignored in-memory for msgId: ${msgId}, stanzaId: ${stanzaId}`);
        return NextResponse.json({ ok: true, ignored: 'duplicate_in_memory' });
      }
      markMessageProcessed(msgId);
      if (stanzaId) markMessageProcessed(stanzaId);
      provisionalIds = [msgId, stanzaId].filter(Boolean);

      const fromMe = Boolean(data.fromMe);
      let rawChatId =
        (fromMe
          ? (data.to || data._data?.key?.remoteJid || data.from)
          : (data.from || data._data?.key?.remoteJid)) || '';

      if (!rawChatId) {
        console.warn('[Webhook] Could not determine chatId from payload:', data);
        return NextResponse.json({ ok: true, ignored: 'no_chat_id' });
      }

      // Immediately normalize rawChatId from @s.whatsapp.net to canonical @c.us
      rawChatId = normalizeJid(rawChatId);

      // Chat grup tidak dipakai: pesannya tidak disimpan dan tidak diproses (sesi juga diatur
      // agar WAHA tidak mengirim event grup, lihat buildSessionConfig).
      if (rawChatId.endsWith('@g.us')) {
        return NextResponse.json({ ok: true, ignored: 'group' });
      }

      // Check if this rawChatId is a LID that can be resolved to phone via payload remoteJidAlt or Baileys reverse mapping
      let resolvedPhone: string | null = null;
      if (isLid(rawChatId)) {
        const altJid = String(data._data?.key?.remoteJidAlt || data.key?.remoteJidAlt || '');
        if (altJid && !isLid(altJid) && !altJid.endsWith('@g.us')) {
          resolvedPhone = sanitizePhone(jidToPhone(altJid));
        }
        if (!resolvedPhone) {
          resolvedPhone = resolveLidToPhone(rawChatId);
        }
      }

      const canonicalPhone = resolvedPhone
        ? sanitizePhone(resolvedPhone)
        : jidToPhone(rawChatId);
      const canonicalJid = rawChatId.endsWith('@g.us')
        ? rawChatId
        : isLid(rawChatId) && !resolvedPhone
        ? rawChatId
        : `${canonicalPhone}@c.us`;

      // Check if this rawChatId is already mapped to a contact!
      let mappedContact = await prisma.contact.findFirst({
        where: {
          OR: [
            { jid: canonicalJid },
            { jid: rawChatId },
            { phone: canonicalPhone },
            { lid: rawChatId },
            ...(resolvedPhone ? [{ phone: resolvedPhone }, { jid: `${resolvedPhone}@c.us` }] : []),
          ],
        },
      });

      // Heal mappedContact.jid if it still ends with @s.whatsapp.net OR @lid when real phone is known
      if (mappedContact) {
        const rawLidDigits = mappedContact.jid.replace(/@lid$/, '');
        const knownRealPhone =
          resolvedPhone ||
          (!isLid(rawChatId) ? canonicalPhone : null) ||
          (mappedContact.phone && mappedContact.phone !== rawLidDigits
            ? sanitizePhone(mappedContact.phone)
            : null);

        const desiredJid = knownRealPhone ? `${knownRealPhone}@c.us` : canonicalJid;
        if (
          (mappedContact.jid.endsWith('@s.whatsapp.net') ||
            (mappedContact.jid.endsWith('@lid') && desiredJid.endsWith('@c.us'))) &&
          mappedContact.jid !== desiredJid
        ) {
          try {
            mappedContact = await prisma.contact.update({
              where: { id: mappedContact.id },
              data: {
                jid: desiredJid,
                phone: knownRealPhone || mappedContact.phone,
                lid: isLid(rawChatId)
                  ? rawChatId
                  : mappedContact.lid || (mappedContact.jid.endsWith('@lid') ? mappedContact.jid : null),
              },
            });
          } catch (e) {
            console.warn('[Webhook] Could not canonicalize contact JID:', e);
          }
        }
      }

      // If mappedContact exists and this is a LID, ensure the contact's lid field is saved
      if (mappedContact && isLid(rawChatId) && !mappedContact.lid) {
        try {
          mappedContact = await prisma.contact.update({
            where: { id: mappedContact.id },
            data: { lid: rawChatId },
          });
        } catch (e) {
          console.warn('[Webhook] Could not link LID to contact:', e);
        }
      }

      // If there was an old temporary chat / contact created for this LID before it was resolved, migrate it
      const rawChatKey = chatKey(session, rawChatId);
      if (mappedContact && isLid(rawChatId) && rawChatId !== mappedContact.jid
        && !await prisma.agentTurnJob.count({ where: { chatId: rawChatKey } })) {
        try {
          await prisma.message.updateMany({
            where: { chatId: rawChatKey },
            data: { chatId: chatKey(session, normalizeJid(mappedContact.jid)), contactId: mappedContact.id },
          });
          await prisma.chat.deleteMany({
            where: { id: rawChatKey },
          });
        } catch (e) {
          // ignore cleanup errors
        }
      }

      // Canonical JID: use mapped contact's JID (normalized), or resolved phone JID, or fallback to canonicalJid
      const jid = mappedContact
        ? normalizeJid(mappedContact.jid)
        : (resolvedPhone ? `${resolvedPhone}@c.us` : canonicalJid);
      // Chat = percakapan antara kontak ini dan nomor (sesi) kita; satu kontak bisa punya chat di beberapa nomor.
      const chatId = chatKey(session, jid);

      // Auto-migrate any stray messages that were logged under @s.whatsapp.net for this number
      if (jid.endsWith('@c.us')) {
        const straySNetId = chatKey(session, `${canonicalPhone}@s.whatsapp.net`);
        if (!await prisma.agentTurnJob.count({ where: { chatId: straySNetId } })) {
          await prisma.message.updateMany({
            where: { chatId: straySNetId },
            data: { chatId },
          }).catch(() => null);
          await prisma.chat.deleteMany({
            where: { id: straySNetId },
          }).catch(() => null);
        }
      }

      let text: string = data.body || (data._data && data._data.body) || '';

      // Media detection & local persistence (needed early for captionless media dedup)
      const rawMediaUrl = data.mediaUrl || data._data?.mediaUrl || data.media?.url || null;
      const fileName = data.filename || data._data?.filename || data.media?.filename || null;
      const mediaType = detectMediaType(data, rawMediaUrl, fileName);
      if (!text && mediaType === 'text') {
        // Location / contact card / poll: store a readable body instead of an empty bubble
        text = describeNonMediaMessage(data) || '';
      }

      // Database check: verify if message already exists by msgId OR stanzaId OR serializedId
      const safeStanza = stanzaId && stanzaId.length >= 8 ? stanzaId : '';
      const existingMsg = await prisma.message.findFirst({
        where: {
          OR: [
            { id: msgId },
            ...(safeStanza ? [
              { id: safeStanza },
              { id: { endsWith: safeStanza } },
              { id: { contains: `_${safeStanza}_` } }, // group IDs end with the participant JID
              { id: `true_${jid}_${safeStanza}` },
              { id: `false_${jid}_${safeStanza}` },
            ] : []),
          ],
        },
      });
      if (existingMsg) {
        console.log(`[Webhook] Duplicate message ignored (already in DB: ${existingMsg.id})`);
        return NextResponse.json({ ok: true, ignored: 'already_exists_in_db' });
      }

      // Outgoing echo deduplication: only rows saved under a local fallback ID (no WhatsApp
      // stanza known) can be matched by content. Rows with a real stanza were already caught
      // above, and matching them by text would drop genuine repeated messages.
      if (fromMe) {
        const fallbackIdFilter = {
          OR: [
            { id: { startsWith: 'out_' } },
            { id: { startsWith: 'ai_' } },
            { id: { startsWith: 'bc_' } },
          ],
        };
        const recentDuplicate = text
          ? await prisma.message.findFirst({
              where: {
                chatId,
                fromMe: true,
                body: text,
                timestamp: { gte: new Date(Date.now() - 15000) },
                ...fallbackIdFilter,
              },
            })
          : mediaType !== 'text'
          ? await prisma.message.findFirst({
              where: {
                chatId,
                fromMe: true,
                mediaType,
                timestamp: { gte: new Date(Date.now() - 15000) },
                ...fallbackIdFilter,
              },
            })
          : null;

        if (recentDuplicate) {
          console.log(`[Webhook] Outgoing message already recorded for chatId ${chatId}`);
          return NextResponse.json({ ok: true, ignored: 'recent_outgoing_duplicate' });
        }
      }

      // Look for real sender / pushName in all possible WAHA fields
      const pushName =
        data.pushName ||
        data._data?.notifyName ||
        data._data?.pushName ||
        data._data?.verifiedName ||
        null;

      const rawPhone = (resolvedPhone || jid).replace(/@c\.us$/, '').replace(/@g\.us$/, '').replace(/@lid$/, '');
      const phone = isLid(jid) ? rawPhone : sanitizePhone(rawPhone);
      
      // Local persistence for WAHA internal media URL
      let mediaUrl = rawMediaUrl;
      if (rawMediaUrl && isWahaInternalMediaUrl(rawMediaUrl)) {
        const localUrl = await downloadWahaMedia(rawMediaUrl);
        if (localUrl) {
          mediaUrl = localUrl;
        }
      }

      const timestamp = data.timestamp ? new Date(data.timestamp * 1000) : new Date();

      // Extract Reply / Quoted Context
      const quotedMsgId =
        data.replyTo?.id ||
        data._data?.contextInfo?.stanzaId ||
        data._data?.quotedStanzaId ||
        data._data?.quotedMsg?.id ||
        null;

      let quotedBody =
        data.replyTo?.body ||
        data._data?.quotedMsg?.body ||
        data._data?.contextInfo?.quotedMessage?.conversation ||
        data._data?.contextInfo?.quotedMessage?.extendedTextMessage?.text ||
        data._data?.contextInfo?.quotedMessage?.imageMessage?.caption ||
        null;

      let quotedSender =
        data.replyTo?.participant ||
        data._data?.contextInfo?.participant ||
        null;

      // If quotedMsgId is present but quotedBody is missing, resolve from our local Message store!
      if (quotedMsgId && !quotedBody) {
        const originalMsg = await prisma.message.findFirst({
          where: {
            OR: [
              { id: quotedMsgId },
              { id: { contains: quotedMsgId } },
            ],
          },
        });
        if (originalMsg) {
          quotedBody = originalMsg.body || (originalMsg.mediaType !== 'text' ? `[${originalMsg.mediaType}]` : '');
          quotedSender = originalMsg.fromMe ? 'Anda' : (mappedContact?.name || 'Kontak');
        }
      } else if (quotedSender && quotedSender.includes('@')) {
        quotedSender = quotedSender.includes(data.fromMe ? data.from : data.to) ? 'Anda' : (mappedContact?.name || 'Kontak');
      }

      const defaultDisplayName =
        mappedContact?.name ||
        pushName ||
        (isLid(jid) ? `WhatsApp User (${phone.slice(-6)})` : phone);

      // Ensure Contact exists if not mapped
      if (!mappedContact && !chatId.endsWith('@g.us')) {
        const existingByPhone = await prisma.contact.findFirst({
          where: { phone },
        });
        if (existingByPhone) {
          mappedContact = await prisma.contact.update({
            where: { id: existingByPhone.id },
            data: {
              jid: canonicalJid,
              lid: isLid(rawChatId) ? rawChatId : existingByPhone.lid,
              pushName: pushName || undefined,
            },
          });
        } else {
          try {
            mappedContact = await prisma.contact.upsert({
              where: { jid },
              create: {
                phone,
                jid,
                lid: isLid(rawChatId) ? rawChatId : null,
                pushName,
                name: defaultDisplayName,
                isWAUser: true,
              },
              update: {
                lid: isLid(rawChatId) ? rawChatId : undefined,
                pushName: pushName || undefined,
              },
            });
          } catch (error) {
            if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'P2002') throw error;
            // A different inbound request may have created the same contact first.
            mappedContact = await prisma.contact.findFirst({ where: { OR: [{ jid }, { phone }] } });
            if (!mappedContact) throw error;
          }
        }
      } else if (mappedContact && pushName && (!mappedContact.name || mappedContact.name === phone)) {
        mappedContact = await prisma.contact.update({
          where: { id: mappedContact.id },
          data: {
            pushName,
            name: pushName,
          },
        });
      }

      // Determine chat last message preview
      let lastMsgSnippet = text || '';
      if (mediaType !== 'text') {
        if (mediaType === 'image') lastMsgSnippet = text ? `📷 ${text}` : '📷 Foto';
        else if (mediaType === 'video') lastMsgSnippet = text ? `🎬 ${text}` : '🎬 Video';
        else if (mediaType === 'audio') lastMsgSnippet = '🎵 Audio';
        else lastMsgSnippet = fileName ? `📄 ${fileName}` : '📄 Dokumen';
      }

      // Step 1: Ensure Chat record exists first (so foreign key on Message is valid)
      const wsSettings = await getWorkspaceSettings();
      // Fase 1: chat di nomor selain Support (mis. Outreach) ditangani operator, bukan AI CS.
      const aiAllowed = await isAiAllowedForSession(session);
      const initialAgentMode = chatId.endsWith('@g.us') || !aiAllowed
        ? 'HUMAN_TAKEOVER'
        : wsSettings.agentConfig.defaultChatAgentMode || 'AI_ACTIVE';

      await prisma.chat.upsert({
        where: { id: chatId },
        create: {
          id: chatId,
          name: mappedContact?.name || mappedContact?.pushName || defaultDisplayName,
          isGroup: chatId.endsWith('@g.us'),
          agentMode: initialAgentMode,
          session,
          lastMessage: lastMsgSnippet,
          lastMessageAt: timestamp,
          unreadCount: 0,
          contactId: mappedContact?.id || null,
        },
        update: {
          name: mappedContact?.name || mappedContact?.pushName || undefined,
          contactId: mappedContact?.id || undefined,
        },
      });

      // Commit the inbox message and its queue reference together. A restart
      // cannot leave an accepted, eligible message without a durable job.
      let updatedChat;
      try {
        updatedChat = await prisma.$transaction(async (tx) => {
          if (!fromMe) await lockChat(tx, chatId);
          await tx.message.create({
            data: {
              id: msgId,
              chatId,
              contactId: mappedContact?.id || null,
              fromMe,
              body: text,
              mediaType,
              mediaUrl,
              fileName,
              ackStatus: fromMe ? 1 : 0,
              quotedMsgId,
              quotedBody,
              quotedSender,
              senderName: chatId.endsWith('@g.us') && !fromMe ? (pushName || data._data?.key?.participant || null) : null,
              timestamp,
            },
          });

          if (!fromMe && aiAllowed) {
            await storeInboundTurn(tx, { chatId, messageId: msgId, senderPhone: phone, receivedAt, settings: wsSettings });
          }
          return tx.chat.update({
            where: { id: chatId },
            data: {
              lastMessage: lastMsgSnippet,
              lastMessageAt: timestamp,
              ...(fromMe ? {} : { lastInboundAt: timestamp }),
              unreadCount: fromMe ? 0 : { increment: 1 },
            },
          });
        });
      } catch (err: any) {
        if (err.code === 'P2002' && err.meta?.modelName === 'Message') {
          return NextResponse.json({ ok: true, ignored: 'db_unique_collision' });
        }
        throw err;
      }
      provisionalIds = [];
      if (!fromMe) wakeTurnWorker();

      if (!fromMe) {
        await createLog(
          'MESSAGE_RECEIVED',
          'SUCCESS',
          `Pesan baru dari ${mappedContact?.name || pushName || chatId}: ${lastMsgSnippet}`,
          { chatId, msgId, mediaType }
        );

        // Optional automation from Admin Settings (Auto-Assign Round-Robin + Away Message)
        try {
          const settings = await getWorkspaceSettings();

          // 3a. Round-Robin Auto-Assign for unassigned private chats
          if (
            !updatedChat.assigneeId &&
            !updatedChat.isGroup &&
            settings.slaHours.assignMode === 'ROUND_ROBIN'
          ) {
            const activeOps = await prisma.user.findMany({
              where: { isActive: true },
              select: { id: true },
              orderBy: { createdAt: 'asc' },
            });
            if (activeOps.length > 0) {
              // Pick operator with fewest open/follow-up chats
              const counts = await Promise.all(
                activeOps.map(async (op) => ({
                  id: op.id,
                  count: await prisma.chat.count({
                    where: { assigneeId: op.id, status: { not: 'RESOLVED' } },
                  }),
                }))
              );
              counts.sort((a, b) => a.count - b.count);
              await prisma.chat.updateMany({
                where: { id: chatId, assigneeId: null },
                data: { assigneeId: counts[0].id },
              });
            }
          }

          // 3b. Agentic CS Gate & Debouncer (takes priority over static Away Message when Bot is active)
          const botGate = aiAllowed
            ? evaluateBotGate({ fromMe: false, chatId, agentMode: updatedChat.agentMode, settings })
            : { shouldProcess: false, reason: 'number_not_served_by_ai' };

          // Only messages the agent accepted can need a handoff. While the agent is OFF or
          // outside its schedule, operators work the inbox normally and nothing is flagged.
          const outbound = getOutboundStats();
          const blocked = outbound.circuitUntil ? 'OUTBOUND_CIRCUIT'
            : outbound.automaticLastHour >= settings.guardrail.outboundMaxPerHour ? 'OUTBOUND_LIMIT' : null;
          const needsHandoff = botGate.shouldProcess ? blocked : null;
          if (needsHandoff) await flagAgentHelp(chatId, needsHandoff, receivedAt);

          if (aiAllowed && (!botGate.shouldProcess || needsHandoff) && settings.slaHours.awayEnabled
            && !updatedChat.isGroup && chatId !== 'status@broadcast' && updatedChat.agentMode !== 'HUMAN_TAKEOVER'
            && settings.slaHours.awayMessage
            && isOutsideWorkingHours(new Date(), settings.slaHours.workStart, settings.slaHours.workEnd)) {
            // Keep the webhook response independent of the outbound queue.
            void sendAwayMessage(chatId).catch(() => undefined);
          }
        } catch (autoErr) {
          console.warn('[Webhook] Automation hook skipped:', autoErr);
        }
      }

      return NextResponse.json({ ok: true, processed: 'message', routedTo: chatId, isNewIncoming: !fromMe });
    }

    // 2. Handle Message Delivery / Read Receipt (ACK)
    if (event === 'message.ack') {
      const rawAckId = data.id?.id || data.id;
      const ack = typeof data.ack === 'number' ? data.ack : 1;

      if (rawAckId) {
        const stanza = typeof rawAckId === 'string' ? extractStanzaId(rawAckId) : '';
        await prisma.message.updateMany({
          where: {
            OR: [
              { id: rawAckId },
              ...(stanza ? [
                { id: stanza },
                { id: { endsWith: stanza } },
                { id: { contains: `_${stanza}_` } }, // group IDs end with the participant JID
              ] : []),
            ],
            // ACK events can arrive out of order (read before delivered). Status only moves
            // forward; an ERROR (-1) is recorded only while the message was not yet delivered.
            ackStatus: ack < 0 ? { lt: 2 } : { lt: ack },
          },
          data: { ackStatus: ack },
        });
      }
      return NextResponse.json({ ok: true, processed: 'message.ack' });
    }

    return NextResponse.json({ ok: true });
  } catch (err: any) {
    for (const id of provisionalIds) forgetProcessedMessage(id);
    console.error('Webhook processing error:', err);
    await createLog('ERROR', 'ERROR', `Webhook error: ${err.message}`, undefined, err.message);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
