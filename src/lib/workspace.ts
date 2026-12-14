import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getRequestUser } from '@/lib/session-user';
import { AUTH_COOKIE_NAME, verifyAuthToken } from '@/lib/auth-token';
import { PRIMARY_SESSION, chatKey } from '@/lib/chat-key';
import { getNumberWorkspace, isWorkspace, type Workspace } from '@/lib/whatsapp-numbers';
import { WORKSPACE_COOKIE } from '@/lib/workspace-shared';

export { WORKSPACE_COOKIE };

/** Awal hari ini (WIB) dalam UTC. Batas harian dihitung per hari kalender WIB. */
export function startOfTodayWib(now = new Date()): Date {
  const wib = new Date(now.getTime() + 7 * 3600_000);
  return new Date(Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth(), wib.getUTCDate()) - 7 * 3600_000);
}

export interface WorkspaceViewer {
  id: string;
  name: string;
  role: 'ADMIN' | 'OPERATOR';
  /** Workspace yang sedang dibuka. Operator selalu di workspace miliknya; Admin memilih lewat switcher. */
  workspace: Workspace;
}

/**
 * Siapa yang meminta dan workspace mana yang sedang ia buka. Role dan workspace operator dibaca
 * dari database (bukan dari token), supaya pemindahan operator oleh Admin langsung berlaku.
 */
export async function getViewer(req: NextRequest): Promise<WorkspaceViewer | null> {
  const token = await getRequestUser(req);
  if (!token) return null;
  return viewerFromToken(token.id, req.cookies.get(WORKSPACE_COOKIE)?.value);
}

/** Sama seperti getViewer, untuk Server Component yang membaca cookie lewat next/headers. */
export async function getViewerFromCookies(): Promise<WorkspaceViewer | null> {
  const { cookies } = await import('next/headers');
  const store = cookies();
  const raw = store.get(AUTH_COOKIE_NAME)?.value;
  const token = raw ? await verifyAuthToken(raw) : null;
  if (!token) return null;
  return viewerFromToken(token.id, store.get(WORKSPACE_COOKIE)?.value);
}

async function viewerFromToken(userId: string, cookieWs: string | undefined): Promise<WorkspaceViewer | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, role: true, workspace: true, isActive: true },
  });
  if (!user || !user.isActive) return null;
  const role = user.role === 'ADMIN' ? 'ADMIN' : 'OPERATOR';
  const workspace: Workspace =
    role === 'ADMIN'
      ? isWorkspace(cookieWs)
        ? cookieWs
        : 'SUPPORT'
      : isWorkspace(user.workspace)
        ? user.workspace
        : 'SUPPORT';
  return { id: user.id, name: user.name, role, workspace };
}

/**
 * Semua sesi milik sebuah workspace, termasuk nomor yang sudah diarsipkan (chat lamanya tetap
 * terlihat di workspace itu). Sesi utama tanpa baris dianggap Support.
 */
export async function getWorkspaceSessions(workspace: Workspace): Promise<string[]> {
  const rows = await prisma.whatsappNumber.findMany({ where: { workspace }, select: { session: true } });
  const sessions = rows.map((r) => r.session);
  if (workspace === 'SUPPORT' && !sessions.includes(PRIMARY_SESSION)) {
    const primaryRow = await prisma.whatsappNumber.findUnique({
      where: { session: PRIMARY_SESSION },
      select: { id: true },
    });
    if (!primaryRow) sessions.push(PRIMARY_SESSION);
  }
  return sessions;
}

/** Workspace pemilik chat, dari nomor yang dipakai chat itu. */
export async function getChatWorkspace(chatId: string): Promise<Workspace | null> {
  const chat = await prisma.chat.findUnique({ where: { id: chatId }, select: { session: true } });
  if (!chat) return null;
  return getNumberWorkspace(chat.session);
}

/**
 * Operator hanya boleh membuka chat di workspace-nya. Admin boleh membuka chat mana pun
 * (mis. dari tautan atau pencarian), meskipun sedang berada di workspace lain.
 */
export async function canViewerAccessChat(viewer: WorkspaceViewer, chatId: string): Promise<boolean> {
  if (viewer.role === 'ADMIN') return true;
  const ws = await getChatWorkspace(chatId);
  // Chat yang belum tersimpan dinilai dari id-nya ketika dibuat; di sini cukup cek yang sudah ada.
  return ws === null || ws === viewer.workspace;
}

type NumberRow = {
  session: string;
  label: string;
  archivedAt: Date | null;
  timelockActive: boolean;
  timelockEndsAt: Date | null;
  cappingStatus: string | null;
};

/** Nomor sedang dijeda WhatsApp: reachout timelock (463) masih berjalan atau kuota capping habis (475). */
export function isNumberPaused(row: Pick<NumberRow, 'timelockActive' | 'timelockEndsAt' | 'cappingStatus'>, now = new Date()) {
  const timelocked = row.timelockActive && (!row.timelockEndsAt || row.timelockEndsAt.getTime() > now.getTime());
  return timelocked || row.cappingStatus === 'CAPPED';
}

/** Nomor aktif (tidak diarsipkan) milik workspace, urut dari yang paling lama dibuat. */
export async function listActiveNumbers(workspace: Workspace) {
  return prisma.whatsappNumber.findMany({
    where: { workspace, archivedAt: null },
    orderBy: { createdAt: 'asc' },
    select: {
      session: true,
      label: true,
      archivedAt: true,
      timelockActive: true,
      timelockEndsAt: true,
      cappingStatus: true,
    },
  });
}

/**
 * Nomor Outreach yang sudah pernah dipakai mengobrol dengan kontak ini. Aturan "satu calon seller
 * tetap di satu nomor": semua follow-up memakai nomor yang pertama kali menghubunginya.
 */
export async function findStickyOutreachSession(jid: string, outreachSessions: string[]): Promise<string | null> {
  if (outreachSessions.length === 0) return null;
  const chat = await prisma.chat.findFirst({
    where: { id: { in: outreachSessions.map((s) => chatKey(s, jid)) } },
    orderBy: { createdAt: 'asc' },
    select: { session: true },
  });
  return chat?.session ?? null;
}

/** Jumlah kontak Outreach yang dihubungi lewat broadcast hari ini, per nomor. */
export async function outreachSentTodayBySession(): Promise<Map<string, number>> {
  const groups = await prisma.broadcastRecipient.groupBy({
    by: ['session'],
    where: { status: 'SENT', sentAt: { gte: startOfTodayWib() }, campaign: { audience: 'LEAD' } },
    _count: { _all: true },
  });
  return new Map(groups.filter((g) => g.session).map((g) => [g.session as string, g._count._all]));
}

export type OutreachRouting =
  | { ok: true; session: string; sticky: boolean }
  | { ok: false; reason: 'NO_NUMBER' | 'ALL_PAUSED' | 'STICKY_PAUSED'; session?: string };

/**
 * Memilih nomor Outreach untuk sebuah kontak.
 * - Kontak yang sudah pernah dihubungi nomor Outreach tetap memakai nomor itu. Bila nomor itu
 *   sedang dijeda WhatsApp, kontak ditunda (bukan dipindah), agar percakapannya tidak terpecah.
 * - Kontak baru diberikan ke nomor aktif yang tidak dijeda dan paling sedikit mengirim hari ini.
 */
export async function routeOutreachContact(
  jid: string,
  numbers?: NumberRow[],
  sentToday?: Map<string, number>
): Promise<OutreachRouting> {
  const active = numbers ?? (await listActiveNumbers('OUTREACH'));
  const allOutreach = await getWorkspaceSessions('OUTREACH');
  const sticky = await findStickyOutreachSession(jid, allOutreach);
  if (sticky) {
    const row = active.find((n) => n.session === sticky);
    if (!row) {
      // Nomor lamanya sudah diarsipkan: kontak boleh dipegang nomor aktif lain.
    } else if (isNumberPaused(row)) {
      return { ok: false, reason: 'STICKY_PAUSED', session: sticky };
    } else {
      return { ok: true, session: sticky, sticky: true };
    }
  }
  if (active.length === 0) return { ok: false, reason: 'NO_NUMBER' };
  const available = active.filter((n) => !isNumberPaused(n));
  if (available.length === 0) return { ok: false, reason: 'ALL_PAUSED' };
  const counts = sentToday ?? (await outreachSentTodayBySession());
  const pick = available.reduce((best, n) =>
    (counts.get(n.session) || 0) < (counts.get(best.session) || 0) ? n : best
  );
  return { ok: true, session: pick.session, sticky: false };
}

/** Jumlah kontak yang dihubungi broadcast Outreach hari ini, dari semua nomor. */
export async function countOutreachSentToday(): Promise<number> {
  return prisma.broadcastRecipient.count({
    where: { status: 'SENT', sentAt: { gte: startOfTodayWib() }, campaign: { audience: 'LEAD' } },
  });
}

/**
 * Error kirim karena batas WhatsApp: 463 = reachout timelock (kontak baru diblok sementara),
 * 475 = message capping (kuota pesan ke kontak baru habis). Selain kode HTTP, teks error ikut
 * dicek karena isi badan error belum didokumentasikan WAHA.
 */
export function detectWhatsappLimitError(res: any): 'TIMELOCK' | 'CAPPING' | null {
  const status = Number(res?.statusCode || res?.status);
  const text = JSON.stringify(res ?? '').toLowerCase();
  if (status === 463 || /reachout|timelock/.test(text)) return 'TIMELOCK';
  if (status === 475 || /capping|capped/.test(text)) return 'CAPPING';
  return null;
}
