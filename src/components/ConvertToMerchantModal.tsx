'use client';

import React, { useEffect, useState } from 'react';
import { X, Loader2 } from 'lucide-react';

interface ConvertToMerchantModalProps {
  isOpen: boolean;
  onClose: () => void;
  contact: {
    jid: string;
    name?: string | null;
    storeName?: string | null;
    businessCategory?: string | null;
  } | null;
  onConverted: (contact: any) => void;
}

/**
 * Menjadikan kontak outreach / kontak belum dikenal sebagai merchant. Nama Toko wajib, karena dipakai
 * verifikasi nomor pemilik toko oleh Agentic CS.
 */
export default function ConvertToMerchantModal({
  isOpen,
  onClose,
  contact,
  onConverted,
}: ConvertToMerchantModalProps) {
  const [storeName, setStoreName] = useState('');
  const [category, setCategory] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setStoreName(contact?.storeName || '');
    setCategory(contact?.businessCategory || '');
    setError(null);
    // Hanya reset saat modal dibuka / kontak berganti, bukan setiap render induk.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, contact?.jid]);

  if (!isOpen || !contact) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!storeName.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/contacts', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jid: contact.jid,
          contactType: 'MERCHANT',
          storeName: storeName.trim(),
          businessCategory: category.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal menyimpan');
      onConverted(data.contact);
      onClose();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-[2px] p-4"
      onClick={onClose}
    >
      <div
        className="bg-white border border-[#B0C4CF] rounded-[10px] shadow-2xl max-w-[430px] w-full overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3.5 border-b border-[#D1DEE5] flex items-center justify-between">
          <h3 className="font-bold text-[14.5px] text-[#0F232E]">Jadikan Merchant</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            className="p-1 text-[#5C7685] hover:text-[#0F232E] rounded-md hover:bg-[#ECF6FA] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="p-4 space-y-3.5">
            {error && (
              <div className="p-2.5 bg-[#FDECEC] border border-[#F7B4B6] text-[#9E1F23] text-xs rounded-md">
                {error}
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-[#0F232E] mb-1">Nama Toko</label>
              <input
                type="text"
                required
                autoFocus
                value={storeName}
                onChange={(e) => setStoreName(e.target.value)}
                placeholder="Nama toko di Lapaq"
                className="w-full h-9 px-3 border border-[#B0C4CF] rounded-md text-[13px] focus:outline-none focus:border-[#00688E]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#0F232E] mb-1">Kategori Bisnis</label>
              <input
                type="text"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="Contoh: Kuliner"
                className="w-full h-9 px-3 border border-[#B0C4CF] rounded-md text-[13px] focus:outline-none focus:border-[#00688E]"
              />
            </div>
            <div className="p-2.5 bg-[#F4F8FA] border border-[#D1DEE5] rounded-md text-[11.5px] text-[#435A68] leading-relaxed">
              Kontak <strong>{contact.name || contact.jid.replace(/@.+$/, '')}</strong> pindah ke{' '}
              <strong>Database Merchant</strong>. Riwayat chat dan catatan tetap utuh.
            </div>
          </div>

          <div className="px-4 py-3 border-t border-[#D1DEE5] bg-[#F4F8FA] flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3 border border-[#B0C4CF] bg-white text-xs font-semibold rounded-md cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving || !storeName.trim()}
              className="h-8 px-3.5 bg-[#00688E] hover:bg-[#005575] text-white text-xs font-semibold rounded-md flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Jadikan Merchant</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
