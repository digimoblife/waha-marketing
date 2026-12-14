import { prisma } from '@/lib/prisma';
import { getWorkspaceSettings, isOutsideWorkingHours } from '@/lib/settings';
import { waha } from '@/lib/waha';
import { markMessageProcessed } from '@/lib/msg-cache';
import { outboundRejected, paceOutbound } from '@/lib/outbound-pacer';
import { evaluateBotGate } from './security-guard';
import type { DeliveryJournal } from './turn-control';
import { chatJid } from '@/lib/chat-key';

export async function sendAwayMessage(chatId: string, journal?: DeliveryJournal) {
  await paceOutbound('AWAY', async (waitAfterManual) => {
    await waitAfterManual();
    const [settings, chat] = await Promise.all([
      getWorkspaceSettings(),
      prisma.chat.findUnique({ where: { id: chatId } }),
    ]);
    const now = new Date();
    if (!chat || chat.agentMode === 'HUMAN_TAKEOVER' || !settings.slaHours.awayEnabled
      || !isOutsideWorkingHours(now, settings.slaHours.workStart, settings.slaHours.workEnd)
      || (chat.lastAwaySentAt && now.getTime() - chat.lastAwaySentAt.getTime() < 86_400_000)) {
      return { skipped: true };
    }
    const gate = evaluateBotGate({ fromMe: false, chatId, settings, agentMode: chat.agentMode });
    if (gate.shouldProcess && !chat.agentHelpReason) return { skipped: true };
    const text = settings.slaHours.awayMessage;
    const token = journal ? await journal.begin() : null;
    if (journal && !token) return { skipped: true };
    let result;
    try {
      result = await waha.sendText(chatId, text);
    } catch (error) {
      if (token) await journal?.finish(token, 'UNKNOWN');
      throw error;
    }
    if (token) {
      const rawId = result?.key?.id ?? result?.id;
      const code = Number(result?.statusCode ?? result?.status);
      await journal?.finish(token, !outboundRejected(result) ? 'SENT' : code >= 400 && code < 500 ? 'FAILED' : 'UNKNOWN',
        typeof rawId === 'string' ? rawId : undefined);
    }
    if (!outboundRejected(result)) {
      const rawId = result?.key?.id ?? result?.id;
      const id = typeof rawId === 'string' && rawId.startsWith('true_') ? rawId
        : typeof rawId === 'string' ? `true_${chatJid(chatId)}_${rawId}` : `away_${chatId}_${now.getTime()}`;
      markMessageProcessed(id);
      if (typeof rawId === 'string') markMessageProcessed(rawId);
      await prisma.chat.update({ where: { id: chatId }, data: { lastAwaySentAt: now } });
      await prisma.message.upsert({
        where: { id },
        create: { id, chatId, fromMe: true, body: text, mediaType: 'text', outboundKind: 'AWAY', timestamp: now, ackStatus: 1 },
        update: { outboundKind: 'AWAY' },
      });
    }
    return result;
  });
}
