'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { X, Search, Store, UserPlus, ChevronLeft, Loader2 } from 'lucide-react';
import { formatDisplayPhone } from '@/lib/phone';
import {
  CONTACT_TYPE_LABEL,
  LEAD_STATUS_BADGE,
  LEAD_STATUS_LABEL,
  parseLeadStatus,
  type BroadcastAudience,
} from '@/lib/contact-type';

const MIN_QUERY = 3;

interface NewChatPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Dipanggil dengan kontak terpilih; Inbox lalu membuka chat ke `contact.jid`. */
  onPick: (contact: any) => void;
}

/**
 * "Chat Baru" di Inbox: pilih database (Merchant / Outreach), lalu cari kontak dari minimal
 * 3 huruf atau angka. Tidak membuat atau mengubah kontak; kontak baru ditambah di
 * Database Merchant / Database Outreach.
 */
export default function NewChatPickerModal({ isOpen, onClose, onPick }: NewChatPickerModalProps) {
  const [type, setType] = useState<BroadcastAudience | null>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setType(null);
    setQuery('');
    setResults([]);
  }, [isOpen]);

  useEffect(() => {
    if (type) inputRef.current?.focus();
  }, [type]);

  const trimmed = query.trim();
  useEffect(() => {
    if (!type || trimmed.length < MIN_QUERY) {
      setResults([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/contacts?type=${type}&q=${encodeURIComponent(trimmed)}&limit=20`, {
        cache: 'no-store',
        signal: controller.signal,
      })
        .then((r) => r.json())
        .then((data) => setResults(data.contacts || []))
        .catch(() => null)
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [type, trimmed]);

  if (!isOpen) return null;

  const typeLabel = type ? CONTACT_TYPE_LABEL[type] : '';
  const addHref = type === 'LEAD' ? '/outreach' : '/merchants';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-[2px] p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Mulai obrolan baru"
        className="bg-white rounded-[10px] shadow-2xl max-w-[440px] w-full overflow-hidden border border-[#B0C4CF]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3.5 border-b border-[#D1DEE5] flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            {type && (
              <button
                type="button"
                onClick={() => {
                  setType(null);
                  setQuery('');
                }}
                aria-label="Kembali pilih database"
                className="p-1 -ml-1 text-[#5C7685] hover:text-[#0F232E] rounded-md hover:bg-[#ECF6FA] cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
            )}
            <h3 className="font-bold text-[14.5px] text-[#0F232E] truncate">
              {type ? `Mulai Obrolan · ${typeLabel}` : 'Mulai Obrolan Baru'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            className="p-1 text-[#5C7685] hover:text-[#0F232E] rounded-md hover:bg-[#ECF6FA] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {!type ? (
          <div className="p-4 space-y-2.5">
            <p className="text-xs text-[#5C7685]">Pilih database kontak yang ingin dihubungi.</p>
            <div className="grid grid-cols-2 gap-2.5">
              {([
                ['MERCHANT', Store, 'Pemilik toko yang sudah terdaftar di Lapaq'],
                ['LEAD', UserPlus, 'Calon seller yang belum punya toko'],
              ] as const).map(([key, Icon, desc]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setType(key)}
                  className="p-3 text-left rounded-lg border border-[#D1DEE5] bg-white hover:border-[#00688E] hover:bg-[#ECF6FA] transition cursor-pointer space-y-1.5"
                >
                  <Icon className="w-5 h-5 text-[#00688E]" strokeWidth={1.85} />
                  <div className="text-[13px] font-bold text-[#0F232E]">{CONTACT_TYPE_LABEL[key]}</div>
                  <div className="text-[11px] text-[#5C7685] leading-snug">{desc}</div>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="p-4 space-y-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#809AA8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label={`Cari ${typeLabel}`}
                placeholder={
                  type === 'MERCHANT' ? 'Cari nama, toko, atau nomor...' : 'Cari nama atau nomor...'
                }
                className="w-full h-9 pl-8 pr-8 border border-[#B0C4CF] rounded-md text-[13px] focus:outline-none focus:border-[#00688E]"
              />
              {loading && (
                <Loader2 className="w-3.5 h-3.5 text-[#809AA8] animate-spin absolute right-3 top-1/2 -translate-y-1/2" />
              )}
            </div>

            <div className="border border-[#D1DEE5] rounded-md overflow-hidden">
              <div className="max-h-[300px] overflow-y-auto divide-y divide-[#E8EFF3]">
                {trimmed.length < MIN_QUERY ? (
                  <p className="py-6 text-center text-xs text-[#809AA8]">
                    Ketik minimal {MIN_QUERY} huruf atau angka untuk mencari.
                  </p>
                ) : !loading && results.length === 0 ? (
                  <div className="py-6 px-4 text-center text-xs text-[#809AA8] space-y-1">
                    <p>Tidak ada {typeLabel.toLowerCase()} yang cocok dengan &quot;{trimmed}&quot;.</p>
                    <Link href={addHref} onClick={onClose} className="font-semibold text-[#00688E] hover:underline">
                      Tambah di Database {typeLabel}
                    </Link>
                  </div>
                ) : (
                  results.map((c) => {
                    const status = parseLeadStatus(c.leadStatus) || 'NEW';
                    const title =
                      type === 'MERCHANT'
                        ? c.storeName || c.name || formatDisplayPhone(c.phone)
                        : c.name || c.pushName || formatDisplayPhone(c.phone);
                    const subtitle =
                      type === 'MERCHANT' ? (c.storeName && c.name ? c.name : '') : c.businessCategory || '';
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          onPick(c);
                          onClose();
                        }}
                        className="w-full px-3 py-2 flex items-center gap-2.5 text-left hover:bg-[#F4F8FA] cursor-pointer"
                      >
                        <div className="flex-1 min-w-0">
                          <div className="text-[12.5px] font-semibold text-[#0F232E] truncate">
                            {title}
                            {subtitle && <span className="font-normal text-[#5C7685]"> · {subtitle}</span>}
                          </div>
                          <div className="text-[11px] font-mono tabular-nums text-[#5C7685]">
                            {formatDisplayPhone(c.phone)}
                          </div>
                        </div>
                        {type === 'LEAD' && (
                          <span
                            className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border shrink-0 ${LEAD_STATUS_BADGE[status]}`}
                          >
                            {LEAD_STATUS_LABEL[status]}
                          </span>
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
