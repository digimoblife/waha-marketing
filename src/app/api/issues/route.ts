import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getRequestUser } from '@/lib/session-user';
import { sanitizeKnowledgeText } from '@/lib/agent/knowledge-sanitizer';
import { createLog } from '@/lib/logger';
import { normalizeJid } from '@/lib/phone';
import { createIssueWithNextCode, ISSUE_CATEGORIES } from '@/lib/agent/tools';

export const dynamic = 'force-dynamic';

/**
 * Operator-created escalation ticket for a chat.
 * Unlike the AI escalation tool, this never changes the chat's agentMode: operators decide
 * when the Agent may enter a chat. The chat is only marked FOLLOW_UP.
 */
export async function POST(req: NextRequest) {
  try {
    const user = await getRequestUser(req);
    if (!user) {
      return NextResponse.json({ error: 'Sesi login tidak valid' }, { status: 401 });
    }
    const body = await req.json().catch(() => ({}));
    const chatId = normalizeJid(String(body.chatId || ''));
    const category = String(body.category || '').toUpperCase();
    const title = sanitizeKnowledgeText(String(body.title || '')).trim().slice(0, 160);
    const symptomSummary = sanitizeKnowledgeText(String(body.symptomSummary || '')).trim().slice(0, 2000);
    const stepsTriedRaw = sanitizeKnowledgeText(String(body.stepsTried || '')).trim().slice(0, 1500);

    if (!chatId) {
      return NextResponse.json({ error: 'Chat wajib dipilih' }, { status: 400 });
    }
    if (!(ISSUE_CATEGORIES as readonly string[]).includes(category)) {
      return NextResponse.json({ error: 'Kategori tiket tidak valid' }, { status: 400 });
    }
    if (title.length < 3) {
      return NextResponse.json({ error: 'Judul tiket minimal 3 karakter' }, { status: 400 });
    }
    if (symptomSummary.length < 5) {
      return NextResponse.json({ error: 'Ringkasan kendala minimal 5 karakter' }, { status: 400 });
    }

    const chat = await prisma.chat.findUnique({
      where: { id: chatId },
      select: { id: true, isGroup: true, contactId: true },
    });
    if (!chat) {
      return NextResponse.json({ error: 'Chat tidak ditemukan' }, { status: 404 });
    }
    if (chat.isGroup) {
      return NextResponse.json({ error: 'Tiket eskalasi hanya untuk chat pribadi' }, { status: 400 });
    }

    let screenshotUrls: string | null = null;
    if (body.attachRecentImages === true) {
      const images = await prisma.message.findMany({
        where: {
          chatId,
          fromMe: false,
          mediaType: 'image',
          mediaUrl: { not: null },
          timestamp: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
        },
        orderBy: { timestamp: 'desc' },
        take: 3,
        select: { mediaUrl: true },
      });
      const urls = images.map((m) => m.mediaUrl).filter((u): u is string => Boolean(u));
      if (urls.length > 0) screenshotUrls = JSON.stringify(urls.reverse());
    }

    const issue = await createIssueWithNextCode({
      chatId,
      contactId: chat.contactId,
      category,
      title,
      symptomSummary,
      stepsTried: stepsTriedRaw || null,
      screenshotUrls,
      status: 'OPEN',
    });

    await prisma.chat.update({ where: { id: chatId }, data: { status: 'FOLLOW_UP' } });

    await createLog(
      'AGENT',
      'SUCCESS',
      `Tiket eskalasi [${issue.code}] dibuat manual oleh ${user.name || 'Operator'}`,
      { issueId: issue.id, code: issue.code, category, chatId }
    );

    return NextResponse.json({ ok: true, issue }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Gagal membuat tiket' }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const status = url.searchParams.get('status') || '';
    const category = url.searchParams.get('category') || '';
    const chatId = url.searchParams.get('chatId') || '';

    const where: any = {};
    if (status && ['OPEN', 'IN_PROGRESS', 'RESOLVED'].includes(status)) {
      where.status = status;
    }
    if (category) {
      where.category = category;
    }
    if (chatId) {
      where.chatId = chatId;
    }

    const issues = await prisma.supportIssue.findMany({
      where,
      include: {
        contact: {
          select: {
            id: true,
            name: true,
            phone: true,
            storeName: true,
            lapaqStoreSlug: true,
            businessCategory: true,
          },
        },
        chat: {
          select: {
            id: true,
            name: true,
            agentMode: true,
            status: true,
          },
        },
        resolvedBy: {
          select: { id: true, name: true, username: true },
        },
        caseMemory: {
          select: { id: true, applicability: true, hitCount: true, isActive: true },
        },
      },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    });

    const [openCount, inProgressCount, resolvedCount, caseMemoryCount] = await Promise.all([
      prisma.supportIssue.count({ where: { status: 'OPEN' } }),
      prisma.supportIssue.count({ where: { status: 'IN_PROGRESS' } }),
      prisma.supportIssue.count({ where: { status: 'RESOLVED' } }),
      prisma.caseMemory.count({ where: { isActive: true } }),
    ]);

    return NextResponse.json({
      issues,
      counts: {
        OPEN: openCount,
        IN_PROGRESS: inProgressCount,
        RESOLVED: resolvedCount,
        caseMemoryCount,
      },
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Gagal memuat daftar isu' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const user = await getRequestUser(req);
    const body = await req.json();
    const id = String(body.id || '');
    if (!id) {
      return NextResponse.json({ error: 'ID tiket wajib diisi' }, { status: 400 });
    }

    const data: any = {};
    if (body.status && ['OPEN', 'IN_PROGRESS'].includes(body.status)) {
      data.status = body.status;
    }
    if (body.techResolutionNote !== undefined) {
      data.techResolutionNote = sanitizeKnowledgeText(String(body.techResolutionNote || ''));
    }

    const updated = await prisma.supportIssue.update({
      where: { id },
      data,
    });

    await createLog(
      'AGENT',
      'SUCCESS',
      `Tiket [${updated.code}] diperbarui ke ${updated.status} oleh ${user?.name || 'Admin'}`,
      { issueId: updated.id, status: updated.status }
    );

    return NextResponse.json({ ok: true, issue: updated });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Gagal memperbarui tiket' }, { status: 500 });
  }
}
