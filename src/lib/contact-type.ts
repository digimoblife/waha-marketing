/**
 * Tipe kontak memisahkan merchant terdaftar, kontak outreach (calon seller), dan nomor yang belum dikenal.
 * Satu nomor WA tetap satu Contact: kontak outreach yang mendaftar cukup diubah tipenya menjadi MERCHANT,
 * sehingga riwayat chat, catatan, dan broadcast tetap utuh.
 */

export const CONTACT_TYPES = ['MERCHANT', 'LEAD', 'UNKNOWN'] as const;
export type ContactType = (typeof CONTACT_TYPES)[number];

export const LEAD_STATUSES = ['NEW', 'CONTACTED', 'INTERESTED', 'LOST'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const CONTACT_TYPE_LABEL: Record<ContactType, string> = {
  MERCHANT: 'Merchant',
  LEAD: 'Outreach',
  UNKNOWN: 'Belum dikenal',
};

export const LEAD_STATUS_LABEL: Record<LeadStatus, string> = {
  NEW: 'Baru',
  CONTACTED: 'Sudah Dihubungi',
  INTERESTED: 'Tertarik',
  LOST: 'Tidak Lanjut',
};

/** Kelas Tailwind chip status kontak outreach (palet yang sama dengan chip status di Inbox). */
export const LEAD_STATUS_BADGE: Record<LeadStatus, string> = {
  NEW: 'bg-[#E8EFF3] text-[#435A68] border-[#D1DEE5]',
  CONTACTED: 'bg-[#ECF6FA] text-[#00688E] border-[#A7D6E7]',
  INTERESTED: 'bg-[#E7F8F1] text-[#0D6945] border-[#A7E7CB]',
  LOST: 'bg-[#FDECEC] text-[#9E1F23] border-[#F7B4B6]',
};

/** Kunci sessionStorage untuk membawa pilihan kontak outreach dari Database Outreach ke halaman Broadcast. */
export const BROADCAST_PRESELECT_KEY = 'broadcast:preselect-leads';

export const BROADCAST_AUDIENCES = ['MERCHANT', 'LEAD'] as const;
export type BroadcastAudience = (typeof BROADCAST_AUDIENCES)[number];

export function parseContactType(value: unknown): ContactType | null {
  const v = String(value ?? '').trim().toUpperCase();
  return (CONTACT_TYPES as readonly string[]).includes(v) ? (v as ContactType) : null;
}

export function parseLeadStatus(value: unknown): LeadStatus | null {
  const v = String(value ?? '').trim().toUpperCase();
  return (LEAD_STATUSES as readonly string[]).includes(v) ? (v as LeadStatus) : null;
}

export function parseBroadcastAudience(value: unknown): BroadcastAudience {
  return String(value ?? '').trim().toUpperCase() === 'LEAD' ? 'LEAD' : 'MERCHANT';
}

/**
 * Tipe efektif sebuah kontak. Kontak lama yang belum di-backfill (masih UNKNOWN) tetapi sudah
 * punya data toko diperlakukan sebagai MERCHANT. Kontak tanpa baris Contact dianggap UNKNOWN.
 */
export function effectiveContactType(
  contact:
    | {
        contactType?: string | null;
        storeName?: string | null;
        lapaqStoreSlug?: string | null;
      }
    | null
    | undefined
): ContactType {
  if (!contact) return 'UNKNOWN';
  const stored = parseContactType(contact.contactType);
  if (stored && stored !== 'UNKNOWN') return stored;
  if (contact.storeName?.trim() || contact.lapaqStoreSlug?.trim()) return 'MERCHANT';
  return 'UNKNOWN';
}

/** Kontak outreach tidak pernah boleh mendapat akses data toko, apa pun isi kolom lainnya. */
export function canBeVerifiedOwner(
  contact: Parameters<typeof effectiveContactType>[0]
): boolean {
  return effectiveContactType(contact) === 'MERCHANT';
}

const HAS_STORE = {
  OR: [
    { AND: [{ storeName: { not: null } }, { storeName: { not: '' } }] },
    { AND: [{ lapaqStoreSlug: { not: null } }, { lapaqStoreSlug: { not: '' } }] },
  ],
};

/** Prisma `where` untuk memfilter Contact menurut tipe efektifnya (selaras dengan effectiveContactType). */
export function contactTypeWhere(type: ContactType): Record<string, unknown> {
  if (type === 'LEAD') return { contactType: 'LEAD' };
  if (type === 'MERCHANT') {
    return { OR: [{ contactType: 'MERCHANT' }, { AND: [{ contactType: 'UNKNOWN' }, HAS_STORE] }] };
  }
  return { AND: [{ contactType: 'UNKNOWN' }, { NOT: HAS_STORE }] };
}

export interface ContactTypeChangeInput {
  contactType?: unknown;
  leadStatus?: unknown;
  leadSource?: unknown;
  storeName?: unknown;
}

export interface ContactTypeSnapshot {
  contactType?: string | null;
  storeName?: string | null;
  lapaqStoreSlug?: string | null;
  leadStatus?: string | null;
}

export type ContactTypeChange =
  | {
      ok: true;
      data: {
        contactType?: ContactType;
        leadStatus?: LeadStatus | null;
        leadSource?: string | null;
        leadConvertedAt?: Date;
      };
    }
  | { ok: false; error: string };

/**
 * Validasi perubahan tipe kontak dari UI operator. Menjadikan MERCHANT wajib punya Nama Toko
 * (dipakai verifikasi nomor pemilik), status kontak outreach hanya berlaku untuk LEAD, dan konversi
 * LEAD -> MERCHANT mencatat leadConvertedAt.
 */
export function resolveContactTypeChange(
  existing: ContactTypeSnapshot | null,
  input: ContactTypeChangeInput,
  now: Date = new Date()
): ContactTypeChange {
  const requested = input.contactType === undefined ? null : parseContactType(input.contactType);
  if (input.contactType !== undefined && !requested) {
    return { ok: false, error: 'Tipe kontak tidak dikenal' };
  }
  const current = effectiveContactType(existing);
  const target = requested ?? current;
  const data: Extract<ContactTypeChange, { ok: true }>['data'] = {};

  if (requested) {
    if (requested === 'MERCHANT') {
      const store =
        typeof input.storeName === 'string' && input.storeName.trim()
          ? input.storeName.trim()
          : existing?.storeName?.trim() || existing?.lapaqStoreSlug?.trim() || '';
      if (!store) return { ok: false, error: 'Nama Toko wajib diisi untuk menjadikan merchant' };
    }
    data.contactType = requested;
    if (requested === 'MERCHANT' && current === 'LEAD') data.leadConvertedAt = now;
    if (requested === 'LEAD' && current !== 'LEAD') {
      data.leadStatus = parseLeadStatus(existing?.leadStatus) ?? 'NEW';
    }
  }

  if (input.leadStatus !== undefined) {
    const status = parseLeadStatus(input.leadStatus);
    if (!status) return { ok: false, error: 'Status outreach tidak dikenal' };
    if (target !== 'LEAD') return { ok: false, error: 'Status outreach hanya untuk kontak Outreach' };
    data.leadStatus = status;
  }

  if (input.leadSource !== undefined) {
    const source = String(input.leadSource ?? '').trim();
    data.leadSource = source ? source.slice(0, 120) : null;
  }

  return { ok: true, data };
}
