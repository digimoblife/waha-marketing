'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { X, Loader2, AlertCircle } from 'lucide-react';
import Select from '@/components/ui/Select';

interface EscalationTicketModalProps {
  isOpen: boolean;
  chatId: string;
  onClose: () => void;
  onCreated: (issue: { id: string; code: string }) => void;
}

interface OpenIssue {
  id: string;
  code: string;
  title: string;
  status: string;
}

const CATEGORY_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'TECHNICAL_BUG', label: 'Kendala Teknis' },
  { value: 'UPLOAD_SAVE_ERROR', label: 'Gagal Simpan / Upload' },
  { value: 'PAYMENT_WALLET', label: 'Pembayaran & Dompet' },
  { value: 'REFUND_REQUEST', label: 'Permintaan Refund' },
  { value: 'OTHER', label: 'Lainnya' },
];

export default function EscalationTicketModal({ isOpen, chatId, onClose, onCreated }: EscalationTicketModalProps) {
  const [category, setCategory] = useState('TECHNICAL_BUG');
  const [title, setTitle] = useState('');
  const [symptomSummary, setSymptomSummary] = useState('');
  const [stepsTried, setStepsTried] = useState('');
  const [attachRecentImages, setAttachRecentImages] = useState(true);
  const [openIssues, setOpenIssues] = useState<OpenIssue[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setCategory('TECHNICAL_BUG');
    setTitle('');
    setSymptomSummary('');
    setStepsTried('');
    setAttachRecentImages(true);
    setError(null);
    setOpenIssues([]);
    let cancelled = false;
    fetch(`/api/issues?chatId=${encodeURIComponent(chatId)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data?.issues) return;
        setOpenIssues(
          (data.issues as OpenIssue[]).filter((issue) => issue.status !== 'RESOLVED')
        );
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [isOpen, chatId]);

  if (!isOpen) return null;

  const canSubmit = title.trim().length >= 3 && symptomSummary.trim().length >= 5 && !saving;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/issues', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chatId,
          category,
          title: title.trim(),
          symptomSummary: symptomSummary.trim(),
          stepsTried: stepsTried.trim(),
          attachRecentImages,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Gagal membuat tiket');
      onCreated(data.issue);
      onClose();
    } catch (err: any) {
      setError(err.message || 'Gagal membuat tiket');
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
        className="bg-white border border-[#B0C4CF] rounded-[10px] shadow-2xl max-w-[480px] w-full max-h-[90vh] overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3.5 border-b border-[#D1DEE5] flex items-center justify-between shrink-0">
          <h3 className="font-bold text-[14.5px] text-[#0F232E]">Buat Tiket Eskalasi</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            className="p-1 text-[#5C7685] hover:text-[#0F232E] rounded-md hover:bg-[#ECF6FA] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col min-h-0">
          <div className="p-4 space-y-3.5 overflow-y-auto">
            {openIssues.length > 0 && (
              <div className="p-2.5 bg-[#FEF5E4] border border-[#F7D488] rounded-md text-[11.5px] text-[#8F5A05] leading-relaxed">
                Chat ini sudah punya tiket yang belum selesai:{' '}
                {openIssues.map((issue, index) => (
                  <span key={issue.id}>
                    {index > 0 && ', '}
                    <strong>{issue.code}</strong> ({issue.title})
                  </span>
                ))}
                . Pastikan kendalanya berbeda sebelum membuat tiket baru, atau lanjutkan di{' '}
                <Link href="/issues" className="font-semibold underline">
                  Tiket Eskalasi
                </Link>
                .
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-[#0F232E] mb-1">Kategori</label>
              <Select
                value={category}
                onChange={(v) => setCategory(v)}
                title="Kategori tiket"
                className="w-full h-9 px-3 border border-[#B0C4CF] rounded-md text-[13px] bg-white focus:outline-none focus:border-[#00688E]"
              >
                {CATEGORY_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#0F232E] mb-1">Judul</label>
              <input
                type="text"
                required
                maxLength={160}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Contoh: Produk gagal disimpan setelah upload foto"
                className="w-full h-9 px-3 border border-[#B0C4CF] rounded-md text-[13px] focus:outline-none focus:border-[#00688E]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#0F232E] mb-1">Ringkasan Kendala</label>
              <textarea
                required
                maxLength={2000}
                rows={4}
                value={symptomSummary}
                onChange={(e) => setSymptomSummary(e.target.value)}
                placeholder="Apa yang dialami seller, sejak kapan, dan pesan error yang muncul"
                className="w-full px-3 py-2 border border-[#B0C4CF] rounded-md text-[13px] leading-relaxed resize-y focus:outline-none focus:border-[#00688E]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#0F232E] mb-1">
                Langkah yang Sudah Dicoba <span className="font-normal text-[#5C7685]">(opsional)</span>
              </label>
              <textarea
                maxLength={1500}
                rows={2}
                value={stepsTried}
                onChange={(e) => setStepsTried(e.target.value)}
                placeholder="Contoh: Sudah logout-login dan ganti browser"
                className="w-full px-3 py-2 border border-[#B0C4CF] rounded-md text-[13px] leading-relaxed resize-y focus:outline-none focus:border-[#00688E]"
              />
            </div>

            <label className="flex items-start gap-2 text-[12.5px] text-[#0F232E] cursor-pointer">
              <input
                type="checkbox"
                checked={attachRecentImages}
                onChange={(e) => setAttachRecentImages(e.target.checked)}
                className="mt-0.5 accent-[#00688E]"
              />
              <span>Lampirkan hingga 3 gambar terakhir yang dikirim seller (24 jam terakhir)</span>
            </label>

            <div className="p-2.5 bg-[#F4F8FA] border border-[#D1DEE5] rounded-md text-[11.5px] text-[#435A68] leading-relaxed">
              Tiket masuk ke menu <strong>Tiket Eskalasi</strong> dan status chat menjadi{' '}
              <strong>Follow Up</strong>. Mode AI pada chat ini tidak berubah. Seller tidak menerima
              pesan apa pun dari pembuatan tiket ini.
            </div>

            {error && (
              <div className="p-2.5 bg-[#FDECEC] border border-[#F7B4B6] rounded-md text-[12px] text-[#9E1F23] flex items-start gap-2">
                <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}
          </div>

          <div className="px-4 py-3 border-t border-[#D1DEE5] bg-[#F4F8FA] flex justify-end gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3 border border-[#B0C4CF] bg-white text-xs font-semibold rounded-md cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="h-8 px-3.5 bg-[#00688E] hover:bg-[#005575] text-white text-xs font-semibold rounded-md flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Buat Tiket</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
