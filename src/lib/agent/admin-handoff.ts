import { prisma } from '@/lib/prisma';
import { createLog } from '@/lib/logger';
import { getWorkspaceSettings } from '@/lib/settings';
import { cancelDebouncedChat, queuedChatIds } from './debouncer';

export async function flagAgentHelp(chatId: string, reason: string, inboundAt: Date) {
  const chat = await prisma.chat.findUnique({
    where: { id: chatId },
    select: { agentMode: true, agentHelpSince: true, assignee: { select: { isActive: true } } },
  });
  if (!chat || (chat.agentMode === 'HUMAN_TAKEOVER' && reason !== 'DAILY_QUOTA')) return;
  const settings = await getWorkspaceSettings();
  const assignee = settings.slaHours.assignMode === 'ROUND_ROBIN' && !chat.assignee?.isActive
    ? await findAvailableOperator() : null;
  const result = await prisma.chat.updateMany({
    where: {
      id: chatId,
      agentPendingAt: { gte: inboundAt },
      ...(reason === 'DAILY_QUOTA' ? {} : { agentMode: { not: 'HUMAN_TAKEOVER' } }),
      OR: [{ agentHelpLatest: null }, { agentHelpLatest: { lt: inboundAt } }],
    },
    data: {
      status: 'FOLLOW_UP',
      agentHelpReason: reason,
      agentHelpSince: chat.agentHelpSince ?? inboundAt,
      agentHelpLatest: inboundAt,
      agentHelpAcknowledgedAt: null,
      ...(assignee ? { assigneeId: assignee.id } : {}),
    },
  });
  if (result.count) {
    cancelDebouncedChat(chatId);
    if (!chat.agentHelpSince) {
      await createLog('AGENT', 'WARNING', 'Chat perlu bantuan admin', { chatId, reason });
    }
  }
}

async function findAvailableOperator() {
  const [operators, counts] = await Promise.all([
    prisma.user.findMany({ where: { isActive: true }, select: { id: true }, orderBy: { createdAt: 'asc' } }),
    prisma.chat.groupBy({
      by: ['assigneeId'],
      where: { status: { not: 'RESOLVED' }, assigneeId: { not: null } },
      _count: { _all: true },
    }),
  ]);
  const load = new Map(counts.map(({ assigneeId, _count }) => [assigneeId, _count._all]));
  return operators.sort((a, b) => (load.get(a.id) ?? 0) - (load.get(b.id) ?? 0))[0] ?? null;
}

export const clearedAgentHelp = {
  agentHelpReason: null,
  agentHelpSince: null,
  agentHelpLatest: null,
  agentHelpAcknowledgedAt: null,
} as const;

export async function recoverStaleAgentHandoffs() {
  const cutoff = new Date(Date.now() - 30_000);
  const chats = await prisma.chat.findMany({
    where: {
      id: { notIn: queuedChatIds() },
      isGroup: false,
      agentMode: { not: 'HUMAN_TAKEOVER' },
      agentHelpReason: null,
      agentPendingAt: { lt: cutoff },
    },
    select: { id: true, agentPendingAt: true },
    take: 100,
  });
  for (const chat of chats) {
    if (chat.agentPendingAt) await flagAgentHelp(chat.id, 'RECOVERY_REQUIRED', chat.agentPendingAt);
  }
}
