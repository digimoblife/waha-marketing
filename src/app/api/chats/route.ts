import { clearedAgentHelp } from '@/lib/agent/admin-handoff';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { sanitizePhone, normalizeJid, isLid } from '@/lib/phone';
import { healDuplicateLidChats, resolveLidToPhone } from '@/lib/lid';
import { createLog } from '@/lib/logger';
import { getWorkspaceSettings } from '@/lib/settings';
import { cancelStoredChatTurns } from '@/lib/agent/turn-worker';
import { PRIMARY_SESSION, chatJid, chatKey, chatSession } from '@/lib/chat-key';
import { isAiAllowedForSession } from '@/lib/whatsapp-numbers';
import { canViewerAccessChat, getViewer, getWorkspaceSessions, routeOutreachContact } from '@/lib/workspace';

const OUTREACH_ROUTING_ERRORS: Record<string, string> = {
  NO_NUMBER: 'Belum ada nomor WhatsApp di workspace Outreach. Minta Admin menambahkannya di Pengaturan › Nomor WhatsApp.',
  ALL_PAUSED: 'Semua nomor Outreach sedang dijeda WhatsApp. Coba lagi setelah jedanya selesai.',
  STICKY_PAUSED: 'Nomor Outreach yang biasa menghubungi kontak ini sedang dijeda WhatsApp. Coba lagi setelah jedanya selesai.',
};

export const dynamic = 'force-dynamic';

const isGroupJid = (jid: string) => jid.endsWith('@g.us');

export async function GET(req: NextRequest) {
  try {
    const viewer = await getViewer(req);
    if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    // 1. Auto-heal any stray @s.whatsapp.net chats
    const sNetChats = await prisma.chat.findMany({
      where: { id: { endsWith: '@s.whatsapp.net' }, agentTurnJobs: { none: {} } },
    });
    for (const sc of sNetChats) {
      const canonicalId = sc.id.replace(/@s\.whatsapp\.net$/, '@c.us');
      await prisma.message.updateMany({
        where: { chatId: sc.id },
        data: { chatId: canonicalId },
      });
      await prisma.chat.delete({ where: { id: sc.id } }).catch(() => null);
    }

    // 2. Auto-heal any contacts saved with @s.whatsapp.net jid
    const sNetContacts = await prisma.contact.findMany({
      where: { jid: { endsWith: '@s.whatsapp.net' } },
    });
    for (const sc of sNetContacts) {
      const canonicalJid = sc.jid.replace(/@s\.whatsapp\.net$/, '@c.us');
      await prisma.contact.update({
        where: { id: sc.id },
        data: { jid: canonicalJid },
      }).catch(() => null);
    }

    // 3. Auto-heal & merge any split @lid vs @c.us chats/contacts
    await healDuplicateLidChats(prisma);

    // Inbox hanya berisi chat dari nomor milik workspace yang sedang dibuka.
    const workspaceSessions = await getWorkspaceSessions(viewer.workspace);
    const chats = await prisma.chat.findMany({
      where: { session: { in: workspaceSessions } },
      include: {
        contact: true,
        assignee: {
          select: {
            id: true,
            name: true,
            username: true,
            role: true,
          },
        },
      },
      orderBy: {
        updatedAt: 'desc',
      },
    });

    // Label nomor untuk chat di luar nomor utama, agar operator tahu chat masuk lewat nomor mana.
    const otherSessions = Array.from(new Set(chats.map((c) => c.session).filter((x) => x !== PRIMARY_SESSION)));
    const labels = otherSessions.length
      ? new Map(
          (
            await prisma.whatsappNumber.findMany({
              where: { session: { in: otherSessions } },
              select: { session: true, label: true },
            })
          ).map((n) => [n.session, n.label])
        )
      : new Map<string, string>();
    const withLabels = chats.map((c) =>
      c.session === PRIMARY_SESSION ? c : { ...c, numberLabel: labels.get(c.session) || c.session }
    );

    return NextResponse.json({ chats: withLabels, workspace: viewer.workspace });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// POST: Open/Create chat and reset unread count
export async function POST(req: NextRequest) {
  try {
    const viewer = await getViewer(req);
    if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const body = await req.json();
    const rawChatId = body.chatId;

    if (!rawChatId) {
      return NextResponse.json({ error: 'chatId is required' }, { status: 400 });
    }

    // id chat bisa berprefix sesi ("<sesi>|<JID>"); tanpa prefix berarti nomor utama.
    let session = chatSession(String(rawChatId));
    let jid = normalizeJid(chatJid(String(rawChatId)));
    if (isLid(jid)) {
      const resolved = resolveLidToPhone(jid);
      if (resolved) {
        jid = `${sanitizePhone(resolved)}@c.us`;
      }
    }
    const phone = sanitizePhone(jid.replace(/@c\.us$/, '').replace(/@g\.us$/, '').replace(/@lid$/, ''));

    // Find contact if exists by jid, lid, or phone
    const contact = await prisma.contact.findFirst({
      where: {
        OR: [
          { jid },
          { lid: normalizeJid(chatJid(String(rawChatId))) },
          { phone },
        ],
      },
    });
    if (contact?.jid && contact.jid.endsWith('@c.us')) {
      jid = contact.jid;
    }

    // JID polos (dari Chat Baru, Database, atau tautan) di workspace Outreach belum punya chat:
    // pilih nomor Outreach untuk kontak ini (nomor lamanya bila pernah dihubungi).
    const hasSessionPrefix = String(rawChatId) !== chatJid(String(rawChatId));
    if (!hasSessionPrefix && viewer.workspace === 'OUTREACH' && !isGroupJid(jid)) {
      const existingPrimary = await prisma.chat.findUnique({ where: { id: jid }, select: { id: true } });
      if (!existingPrimary || viewer.role !== 'ADMIN') {
        const routed = await routeOutreachContact(jid);
        if (!routed.ok) {
          return NextResponse.json({ error: OUTREACH_ROUTING_ERRORS[routed.reason] }, { status: 409 });
        }
        session = routed.session;
      }
    }
    const chatId = chatKey(session, jid);

    const existingChat = await prisma.chat.findUnique({ where: { id: chatId }, select: { session: true } });
    const allowed = existingChat
      ? await canViewerAccessChat(viewer, chatId)
      : viewer.role === 'ADMIN' || (await getWorkspaceSessions(viewer.workspace)).includes(session);
    if (!allowed) {
      return NextResponse.json({ error: 'Chat ini milik workspace lain' }, { status: 403 });
    }

    const displayName = contact?.name || contact?.pushName || phone;
    const settings = await getWorkspaceSettings();
    const initialMode = jid.endsWith('@g.us') || !(await isAiAllowedForSession(session))
      ? 'HUMAN_TAKEOVER'
      : settings.agentConfig.defaultChatAgentMode || 'AI_ACTIVE';

    // Ensure Chat exists in database
    const chat = await prisma.chat.upsert({
      where: { id: chatId },
      create: {
        id: chatId,
        session,
        name: displayName,
        isGroup: chatId.endsWith('@g.us'),
        agentMode: initialMode,
        unreadCount: 0,
        contactId: contact?.id || null,
      },
      update: {
        unreadCount: 0,
        contactId: contact?.id || undefined,
      },
      include: {
        contact: true,
        assignee: {
          select: {
            id: true,
            name: true,
            username: true,
            role: true,
          },
        },
      },
    });

    return NextResponse.json({ ok: true, chat });
  } catch (err: any) {
    console.error('Error in POST /api/chats:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// PATCH: Update chat status, agentMode (single or bulk), assigneeId, or follow-up reminder
export async function PATCH(req: NextRequest) {
  try {
    const viewer = await getViewer(req);
    if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const body = await req.json();

    // Bulk per-chat AI ON/OFF toggle from Inbox list
    if (body.bulkAgentMode && ['AI_ACTIVE', 'HUMAN_TAKEOVER'].includes(body.bulkAgentMode)) {
      const targetMode = body.bulkAgentMode as 'AI_ACTIVE' | 'HUMAN_TAKEOVER';
      const ids: string[] | undefined = Array.isArray(body.chatIds)
        ? body.chatIds.map((id: unknown) => normalizeJid(String(id))).filter(Boolean)
        : undefined;

      if (targetMode === 'HUMAN_TAKEOVER' && ids) {
        await Promise.all(ids.map(cancelStoredChatTurns));
      }

      // Hanya chat di workspace yang sedang dibuka; AI hanya boleh dinyalakan di nomor Support.
      const scopeSessions = await getWorkspaceSessions(viewer.workspace);
      const aiSessions = targetMode === 'AI_ACTIVE' ? await getWorkspaceSessions('SUPPORT') : scopeSessions;
      const result = await prisma.chat.updateMany({
        where: {
          isGroup: false,
          session: { in: scopeSessions.filter((x) => aiSessions.includes(x)) },
          ...(ids && ids.length > 0 ? { id: { in: ids } } : {}),
        },
        data: {
          agentMode: targetMode,
          ...(targetMode === 'AI_ACTIVE' ? { activeGuideState: null } : {}),
        },
      });

      await createLog(
        'AGENT',
        'SUCCESS',
        `Mode AI massal diubah ke ${targetMode} pada ${result.count} obrolan`
      );

      return NextResponse.json({ ok: true, updatedCount: result.count, agentMode: targetMode });
    }

    const { chatId: rawChatId, status, agentMode, assigneeId, reminderAt, reminderNote, clearReminder } = body;

    if (!rawChatId) {
      return NextResponse.json({ error: 'chatId is required' }, { status: 400 });
    }

    const chatId = normalizeJid(rawChatId);
    if (!(await canViewerAccessChat(viewer, chatId))) {
      return NextResponse.json({ error: 'Chat ini milik workspace lain' }, { status: 403 });
    }
    const data: any = {};

    if (status !== undefined) {
      if (!['OPEN', 'FOLLOW_UP', 'RESOLVED'].includes(status)) {
        return NextResponse.json({ error: 'Invalid status' }, { status: 400 });
      }
      data.status = status;
      if (status === 'RESOLVED') {
        Object.assign(data, clearedAgentHelp, { agentPendingAt: null });
        await cancelStoredChatTurns(chatId);
      }
    }

    if (agentMode !== undefined) {
      if (!['AI_ACTIVE', 'STEP_BY_STEP', 'WAITING_TECH', 'HUMAN_TAKEOVER'].includes(agentMode)) {
        return NextResponse.json({ error: 'Invalid agentMode' }, { status: 400 });
      }
      if (agentMode !== 'HUMAN_TAKEOVER') {
        const target = await prisma.chat.findUnique({ where: { id: chatId }, select: { session: true } });
        if (target && !(await isAiAllowedForSession(target.session))) {
          return NextResponse.json(
            { error: 'AI belum tersedia untuk nomor di luar workspace Support. Chat ini ditangani operator.' },
            { status: 400 }
          );
        }
      }
      data.agentMode = agentMode;
      if (agentMode === 'HUMAN_TAKEOVER') {
        await cancelStoredChatTurns(chatId);
      } else if (agentMode === 'AI_ACTIVE') {
        data.activeGuideState = null;
      }
    }

    if (assigneeId !== undefined) {
      data.assigneeId = assigneeId ? String(assigneeId) : null;
    }

    if (body.acknowledgeAgentHelp === true) {
      data.agentHelpAcknowledgedAt = new Date();
    }

    if (clearReminder) {
      data.reminderAt = null;
      data.reminderNote = null;
    } else {
      if (reminderAt !== undefined) {
        data.reminderAt = reminderAt ? new Date(reminderAt) : null;
      }
      if (reminderNote !== undefined) {
        data.reminderNote = reminderNote ? String(reminderNote).trim() : null;
      }
    }

    const updated = await prisma.chat.update({
      where: { id: chatId },
      data,
      include: {
        contact: true,
        assignee: {
          select: {
            id: true,
            name: true,
            username: true,
            role: true,
          },
        },
      },
    });

    return NextResponse.json({ ok: true, chat: updated });
  } catch (err: any) {
    console.error('Error in PATCH /api/chats:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// DELETE: Clear chat messages or delete chat completely
export async function DELETE(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const rawChatId = searchParams.get('chatId');
    const mode = searchParams.get('mode') || 'clear_messages'; // 'clear_messages' | 'delete_chat'

    if (!rawChatId) {
      return NextResponse.json({ error: 'chatId is required' }, { status: 400 });
    }

    const chatId = normalizeJid(rawChatId);
    const viewer = await getViewer(req);
    if (!viewer || !(await canViewerAccessChat(viewer, chatId))) {
      return NextResponse.json({ error: 'Chat ini milik workspace lain' }, { status: 403 });
    }
    const sNetId = chatId.endsWith('@c.us') ? chatId.replace(/@c\.us$/, '@s.whatsapp.net') : null;

    if (mode === 'delete_chat') {
      // 1. Delete all messages for this chat (both canonical and sNet if any)
      await prisma.message.deleteMany({
        where: {
          OR: [
            { chatId },
            ...(sNetId ? [{ chatId: sNetId }] : []),
          ],
        },
      });

      // 2. Delete the chat record(s)
      await prisma.chat.deleteMany({
        where: {
          OR: [
            { id: chatId },
            ...(sNetId ? [{ id: sNetId }] : []),
          ],
        },
      });

      await createLog('CHAT_CLEARED', 'SUCCESS', `Obrolan ${chatId} dihapus sepenuhnya`);

      return NextResponse.json({
        ok: true,
        mode: 'delete_chat',
        message: 'Obrolan berhasil dihapus',
      });
    } else {
      // Clear messages only, retain chat thread
      const deleted = await prisma.message.deleteMany({
        where: {
          OR: [
            { chatId },
            ...(sNetId ? [{ chatId: sNetId }] : []),
          ],
        },
      });

      await prisma.chat.update({
        where: { id: chatId },
        data: {
          lastMessage: null,
          unreadCount: 0,
        },
      }).catch(() => null);

      await createLog(
        'CHAT_CLEARED',
        'SUCCESS',
        `Riwayat ${deleted.count} pesan dalam obrolan ${chatId} berhasil dibersihkan`
      );

      return NextResponse.json({
        ok: true,
        mode: 'clear_messages',
        count: deleted.count,
        message: 'Riwayat pesan obrolan berhasil dibersihkan',
      });
    }
  } catch (err: any) {
    console.error('Error in DELETE /api/chats:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
