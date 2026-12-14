import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { normalizeJid } from '@/lib/phone';
import { cancelStoredChatTurns } from '@/lib/agent/turn-worker';
import { getRequestUser } from '@/lib/session-user';
import { createLog } from '@/lib/logger';
import { isAiAllowedForSession } from '@/lib/whatsapp-numbers';
import { canViewerAccessChat, getViewer } from '@/lib/workspace';

export const dynamic = 'force-dynamic';

export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const rawId = decodeURIComponent(params.id || '');
    if (!rawId) {
      return NextResponse.json({ error: 'Chat ID wajib diisi' }, { status: 400 });
    }

    const chatId = normalizeJid(rawId);
    const viewer = await getViewer(req);
    if (!viewer || !(await canViewerAccessChat(viewer, chatId))) {
      return NextResponse.json({ error: 'Chat ini milik workspace lain' }, { status: 403 });
    }
    const body = await req.json();
    const nextMode = String(body.agentMode || '');

    if (!['AI_ACTIVE', 'STEP_BY_STEP', 'WAITING_TECH', 'HUMAN_TAKEOVER'].includes(nextMode)) {
      return NextResponse.json({ error: 'agentMode tidak valid' }, { status: 400 });
    }

    if (nextMode !== 'HUMAN_TAKEOVER') {
      const chat = await prisma.chat.findUnique({ where: { id: chatId }, select: { session: true } });
      if (chat && !(await isAiAllowedForSession(chat.session))) {
        return NextResponse.json(
          { error: 'Chat di nomor ini dilayani operator. AI hanya aktif untuk nomor workspace Support.' },
          { status: 400 }
        );
      }
    }

    if (nextMode === 'HUMAN_TAKEOVER') {
      await cancelStoredChatTurns(chatId);
    }

    const updated = await prisma.chat.update({
      where: { id: chatId },
      data: {
        agentMode: nextMode,
        ...(nextMode === 'AI_ACTIVE' ? { activeGuideState: null } : {}),
      },
      include: {
        contact: true,
        assignee: {
          select: { id: true, name: true, username: true, role: true },
        },
      },
    });

    const user = await getRequestUser(req);
    await createLog(
      'AGENT',
      'SUCCESS',
      `Mode Agent pada chat ${chatId} diubah ke ${nextMode} oleh ${user?.name || 'Operator'}`,
      { chatId, agentMode: nextMode }
    );

    return NextResponse.json({ ok: true, chat: updated });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Gagal mengubah mode chat' }, { status: 500 });
  }
}
