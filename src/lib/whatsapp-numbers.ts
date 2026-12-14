import { prisma } from '@/lib/prisma';
import { PRIMARY_SESSION, SESSION_NAME_PATTERN } from '@/lib/chat-key';
import type { WAHAMe, WAHAMessageCapping, WAHAReachoutTimelock } from '@/lib/waha';

export const WORKSPACES = ['SUPPORT', 'OUTREACH'] as const;
export type Workspace = (typeof WORKSPACES)[number];

export function isWorkspace(value: unknown): value is Workspace {
  return typeof value === 'string' && (WORKSPACES as readonly string[]).includes(value);
}

/** Label default sesi utama saat baris nomornya dibuat pertama kali (migrasi data lama). */
export const PRIMARY_LABEL = 'CS Utama';

/** Memastikan sesi utama tercatat sebagai nomor workspace Support. Aman dipanggil berulang. */
export async function ensurePrimaryNumber() {
  return prisma.whatsappNumber.upsert({
    where: { session: PRIMARY_SESSION },
    create: { session: PRIMARY_SESSION, label: PRIMARY_LABEL, workspace: 'SUPPORT' },
    update: {},
  });
}

const workspaceCache = new Map<string, { workspace: Workspace | null; at: number }>();
const CACHE_MS = 30_000;

export function forgetNumberWorkspace(session?: string) {
  if (session) workspaceCache.delete(session);
  else workspaceCache.clear();
}

/**
 * Workspace pemilik sebuah sesi. Sesi utama tanpa baris dianggap Support (perilaku lama).
 * Sesi lain yang tidak dikenal aplikasi (mis. dibuat langsung di WAHA) mengembalikan null:
 * pesannya tetap tersimpan, tetapi tidak diproses AI.
 */
export async function getNumberWorkspace(session: string): Promise<Workspace | null> {
  const cached = workspaceCache.get(session);
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.workspace;
  const row = await prisma.whatsappNumber.findUnique({ where: { session }, select: { workspace: true } });
  const workspace = row ? (isWorkspace(row.workspace) ? row.workspace : null) : session === PRIMARY_SESSION ? 'SUPPORT' : null;
  workspaceCache.set(session, { workspace, at: Date.now() });
  return workspace;
}

/**
 * Fase 1: hanya nomor Support yang dilayani AI CS. Nomor Outreach dilayani operator sampai
 * persona AI Outreach tersedia, supaya calon seller tidak dijawab oleh persona CS merchant.
 */
export async function isAiAllowedForSession(session: string): Promise<boolean> {
  return (await getNumberWorkspace(session)) === 'SUPPORT';
}

/** Nama sesi dari label: huruf kecil, angka, dan tanda hubung; unik di tabel nomor. */
export async function generateSessionName(label: string): Promise<string> {
  const base =
    label
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'nomor';
  const safeBase = SESSION_NAME_PATTERN.test(base) ? base : `wa-${base}`.slice(0, 32);
  for (let i = 1; i < 100; i++) {
    const candidate = i === 1 ? safeBase : `${safeBase}-${i}`;
    if (candidate === PRIMARY_SESSION) continue;
    const taken = await prisma.whatsappNumber.findUnique({ where: { session: candidate }, select: { id: true } });
    if (!taken) return candidate;
  }
  return `${safeBase}-${Date.now().toString(36)}`;
}

function fromUnix(seconds: number | null | undefined): Date | null {
  return typeof seconds === 'number' && seconds > 0 ? new Date(seconds * 1000) : null;
}

export interface NumberLimitsUpdate {
  timelock?: WAHAReachoutTimelock | null;
  capping?: WAHAMessageCapping | null;
  me?: Pick<WAHAMe, 'id' | 'pushName'> | null;
}

/** Menyimpan status batas kirim WhatsApp terakhir yang diketahui untuk sebuah sesi. */
export async function recordNumberLimits(session: string, update: NumberLimitsUpdate) {
  const data: Record<string, unknown> = {};
  if (update.timelock) {
    data.timelockActive = Boolean(update.timelock.isActive);
    data.timelockEndsAt = update.timelock.isActive ? fromUnix(update.timelock.timeEnforcementEnds) : null;
  }
  if (update.capping) {
    data.cappingStatus = update.capping.cappingStatus || null;
    data.cappingUsed = typeof update.capping.usedQuota === 'number' ? update.capping.usedQuota : null;
    data.cappingTotal = typeof update.capping.totalQuota === 'number' ? update.capping.totalQuota : null;
  }
  if (update.me?.id) {
    data.phone = update.me.id.replace(/@.+$/, '').replace(/:\d+$/, '');
    if (update.me.pushName) data.pushName = update.me.pushName;
  }
  if (Object.keys(data).length === 0) return;
  if (update.timelock || update.capping) data.limitsCheckedAt = new Date();
  await prisma.whatsappNumber.updateMany({ where: { session }, data });
}
