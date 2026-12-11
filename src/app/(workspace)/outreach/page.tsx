'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Search, Upload, Plus, Trash2, Loader2, AlertCircle, MessageSquare, Send, X } from 'lucide-react';
import { formatDisplayPhone } from '@/lib/phone';
import {
  BROADCAST_PRESELECT_KEY,
  LEAD_STATUSES,
  LEAD_STATUS_BADGE,
  LEAD_STATUS_LABEL,
  parseLeadStatus,
} from '@/lib/contact-type';
import ImportContactModal from '@/components/ImportContactModal';
import ConvertToMerchantModal from '@/components/ConvertToMerchantModal';
import { useWorkspace } from '@/components/WorkspaceContext';
import Select from '@/components/ui/Select';

export default function OutreachPage() {
  const router = useRouter();
  const { notify } = useWorkspace();
  const [contacts, setContacts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [sourceFilter, setSourceFilter] = useState('ALL');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkStatus, setBulkStatus] = useState('');

  const [isImportOpen, setIsImportOpen] = useState(false);
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [convertTarget, setConvertTarget] = useState<any | null>(null);
  const [contactToDelete, setContactToDelete] = useState<any | null>(null);
  const [deleting, setDeleting] = useState(false);

  const fetchContacts = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch('/api/contacts?type=LEAD', { cache: 'no-store' });
      const data = await res.json();
      setContacts(data.contacts || []);
    } catch (err) {
      console.error('Fetch leads error:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchContacts();
  }, [fetchContacts]);

  const sources = Array.from(
    new Set(contacts.map((c) => c.leadSource).filter((s): s is string => Boolean(s && s.trim())))
  ).sort();

  const filtered = contacts.filter((c) => {
    const q = searchQuery.trim().toLowerCase();
    const matchQ =
      !q ||
      [c.name, c.pushName, c.phone, c.businessCategory, c.leadSource, c.tags]
        .some((v) => (v || '').toLowerCase().includes(q));
    const matchStatus = statusFilter === 'ALL' || (c.leadStatus || 'NEW') === statusFilter;
    const matchSource = sourceFilter === 'ALL' || c.leadSource === sourceFilter;
    return matchQ && matchStatus && matchSource;
  });

  const selectedInView = filtered.filter((c) => selectedIds.has(c.id));
  const allInViewSelected = filtered.length > 0 && selectedInView.length === filtered.length;

  const toggle = (id: string) =>
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const toggleAllInView = () =>
    setSelectedIds((prev) => {
      const next = new Set(prev);
      filtered.forEach((c) => (allInViewSelected ? next.delete(c.id) : next.add(c.id)));
      return next;
    });

  const patchContact = async (jid: string, payload: Record<string, unknown>) => {
    const res = await fetch('/api/contacts', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jid, ...payload }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal menyimpan');
    return data.contact;
  };

  const handleBulkStatus = async (value: string) => {
    const status = parseLeadStatus(value);
    if (!status || selectedInView.length === 0) return;
    setBulkStatus(value);
    try {
      await Promise.all(selectedInView.map((c) => patchContact(c.jid, { leadStatus: status })));
      notify(`${selectedInView.length} kontak outreach diubah ke "${LEAD_STATUS_LABEL[status]}"`);
      setSelectedIds(new Set());
      fetchContacts();
    } catch (err: any) {
      notify(`Gagal: ${err.message}`);
    } finally {
      setBulkStatus('');
    }
  };

  const handleBroadcastSelected = () => {
    sessionStorage.setItem(BROADCAST_PRESELECT_KEY, JSON.stringify(selectedInView.map((c) => c.id)));
    router.push('/broadcast?audience=LEAD');
  };

  const handleDelete = async () => {
    if (!contactToDelete || deleting) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/contacts?id=${encodeURIComponent(contactToDelete.id)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal menghapus data');
      setContactToDelete(null);
      notify('Kontak outreach berhasil dihapus');
      fetchContacts();
    } catch (err: any) {
      notify(`Gagal: ${err.message}`);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-y-auto bg-[#F4F8FA]">
      <header className="bg-white border-b border-[#D1DEE5] px-4 md:px-7 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
        <div>
          <h1 className="text-[17px] font-bold text-[#0F232E] tracking-tight">Database Outreach</h1>
          <p className="text-[12.5px] text-[#5C7685] mt-0.5">
            Calon seller yang belum punya toko di Lapaq. Terpisah dari Database Merchant, terhubung ke Inbox dan Broadcast.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setIsAddOpen(true)}
            className="h-8 px-3 bg-white hover:bg-[#F4F8FA] border border-[#B0C4CF] text-[#0F232E] text-[12.5px] font-semibold rounded-md flex items-center gap-1.5 transition cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Tambah</span>
          </button>
          <button
            type="button"
            onClick={() => setIsImportOpen(true)}
            className="h-8 px-3 bg-[#00688E] hover:bg-[#005575] text-white text-[12.5px] font-semibold rounded-md flex items-center gap-1.5 transition cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Import CSV / Excel</span>
          </button>
        </div>
      </header>

      <div className="p-4 md:p-7 max-w-[1280px] w-full mx-auto space-y-4">
        <div className="bg-white border border-[#D1DEE5] rounded-lg shadow-[0_1px_2px_rgba(17,24,39,0.04)] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E8EFF3] flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <div className="relative w-full sm:w-[270px]">
                <Search className="w-3.5 h-3.5 text-[#809AA8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cari nama, nomor, sumber..."
                  className="w-full h-8 pl-8 pr-3 border border-[#D1DEE5] rounded-md text-[12.5px] focus:outline-none focus:border-[#00688E]"
                />
              </div>
              <Select
                value={statusFilter}
                onChange={(v) => setStatusFilter(v)}
                title="Status outreach"
                className="h-8 px-2.5 border border-[#D1DEE5] rounded-md text-[12.5px] bg-white focus:outline-none focus:border-[#00688E]"
              >
                <option value="ALL">Semua Status</option>
                {LEAD_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {LEAD_STATUS_LABEL[s]}
                  </option>
                ))}
              </Select>
              <Select
                value={sourceFilter}
                onChange={(v) => setSourceFilter(v)}
                title="Sumber outreach"
                className="h-8 px-2.5 border border-[#D1DEE5] rounded-md text-[12.5px] bg-white focus:outline-none focus:border-[#00688E]"
              >
                <option value="ALL">Semua Sumber</option>
                {sources.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </Select>
            </div>
            <span className="text-xs text-[#5C7685] tabular-nums">
              Menampilkan {filtered.length} dari {contacts.length} kontak outreach
            </span>
          </div>

          {selectedInView.length > 0 && (
            <div className="px-4 py-2 bg-[#ECF6FA] border-b border-[#A7D6E7] flex flex-wrap items-center gap-2.5">
              <span className="text-xs font-semibold text-[#00688E] tabular-nums">
                {selectedInView.length} kontak outreach dipilih
              </span>
              <div className="ml-auto flex items-center gap-1.5">
                <Select
                  value={bulkStatus}
                  onChange={(v) => handleBulkStatus(v)}
                  title="Ubah status kontak outreach terpilih"
                  className="h-7 px-2 border border-[#B0C4CF] rounded-md text-xs font-semibold bg-white text-[#0F232E]"
                >
                  <option value="">Ubah Status...</option>
                  {LEAD_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {LEAD_STATUS_LABEL[s]}
                    </option>
                  ))}
                </Select>
                <button
                  type="button"
                  onClick={handleBroadcastSelected}
                  className="h-7 px-2.5 bg-[#00688E] hover:bg-[#005575] text-white text-xs font-semibold rounded-md inline-flex items-center gap-1 cursor-pointer"
                >
                  <Send className="w-3 h-3" />
                  <span>Broadcast ke Terpilih</span>
                </button>
              </div>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[12.5px]">
              <thead>
                <tr className="bg-[#F4F8FA] border-b border-[#D1DEE5] text-[11px] font-semibold uppercase tracking-wider text-[#5C7685]">
                  <th className="py-2.5 pl-4 pr-1 w-8">
                    <input
                      type="checkbox"
                      aria-label="Pilih semua kontak outreach yang tampil"
                      checked={allInViewSelected}
                      onChange={toggleAllInView}
                      className="w-4 h-4 accent-[#00688E] cursor-pointer"
                    />
                  </th>
                  <th className="py-2.5 px-4">Nama & Minat</th>
                  <th className="py-2.5 px-4">WhatsApp</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4">Sumber</th>
                  <th className="py-2.5 px-4">Tags</th>
                  <th className="py-2.5 px-4 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8EFF3]">
                {loading ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-xs text-[#809AA8]">
                      <Loader2 className="w-4 h-4 animate-spin inline mr-2" />
                      Memuat database outreach...
                    </td>
                  </tr>
                ) : filtered.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-xs text-[#809AA8]">
                      Belum ada kontak outreach yang cocok. Import CSV/Excel, tambah manual, atau tandai kontak dari Inbox.
                    </td>
                  </tr>
                ) : (
                  filtered.map((c) => {
                    const status = parseLeadStatus(c.leadStatus) || 'NEW';
                    const tags = (c.tags || '')
                      .split(',')
                      .map((t: string) => t.trim())
                      .filter(Boolean);
                    return (
                      <tr key={c.id} className="hover:bg-[#FAFBFB] transition">
                        <td className="py-3 pl-4 pr-1">
                          <input
                            type="checkbox"
                            aria-label={`Pilih ${c.name || c.phone}`}
                            checked={selectedIds.has(c.id)}
                            onChange={() => toggle(c.id)}
                            className="w-4 h-4 accent-[#00688E] cursor-pointer"
                          />
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-[#0F232E]">
                            {c.name || c.pushName || formatDisplayPhone(c.phone)}
                          </div>
                          <div className="text-[11.5px] text-[#5C7685]">{c.businessCategory || '—'}</div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-mono tabular-nums text-[12px] text-[#0F232E]">
                            {formatDisplayPhone(c.phone)}
                          </div>
                          <div
                            className={`text-[11px] font-semibold mt-0.5 ${
                              c.isWAUser ? 'text-[#0D6945]' : 'text-[#8F5A05]'
                            }`}
                          >
                            ● {c.isWAUser ? 'Aktif WA' : 'Belum Verifikasi'}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded border text-[11px] font-semibold ${LEAD_STATUS_BADGE[status]}`}
                          >
                            {LEAD_STATUS_LABEL[status]}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-[#435A68]">
                          <div className="truncate max-w-[200px]">{c.leadSource || '—'}</div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex flex-wrap gap-1">
                            {tags.length > 0 ? (
                              tags.slice(0, 3).map((t: string) => (
                                <span
                                  key={t}
                                  className="inline-flex px-1.5 py-0.5 rounded bg-[#ECF6FA] border border-[#A7D6E7] text-[#00688E] text-[10.5px] font-semibold"
                                >
                                  {t}
                                </span>
                              ))
                            ) : (
                              <span className="text-[#809AA8]">—</span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <Link
                              href={`/inbox?jid=${encodeURIComponent(c.jid)}`}
                              className="h-7 px-2.5 bg-white hover:bg-[#F4F8FA] border border-[#B0C4CF] text-[#0F232E] text-xs font-semibold rounded-md inline-flex items-center gap-1 transition"
                            >
                              <MessageSquare className="w-3 h-3 text-[#00688E]" />
                              <span>Chat</span>
                            </Link>
                            <button
                              type="button"
                              onClick={() => setConvertTarget(c)}
                              className="h-7 px-2.5 bg-white hover:bg-[#F4F8FA] border border-[#B0C4CF] text-[#0F232E] text-xs font-semibold rounded-md inline-flex items-center transition cursor-pointer"
                            >
                              Jadikan Merchant
                            </button>
                            <button
                              type="button"
                              onClick={() => setContactToDelete(c)}
                              title="Hapus kontak outreach"
                              aria-label="Hapus kontak outreach"
                              className="w-7 h-7 rounded-md text-[#809AA8] hover:text-[#9E1F23] hover:bg-[#FDECEC] inline-flex items-center justify-center transition cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
        <p className="text-[11.5px] text-[#5C7685]">
          &quot;Jadikan Merchant&quot; memindahkan kontak ke Database Merchant. Riwayat chat dan catatan tetap utuh.
        </p>
      </div>

      <ImportContactModal
        isOpen={isImportOpen}
        onClose={() => setIsImportOpen(false)}
        onImportSuccess={fetchContacts}
        contactType="LEAD"
      />

      <AddLeadModal
        isOpen={isAddOpen}
        onClose={() => setIsAddOpen(false)}
        onCreated={() => {
          notify('Kontak outreach ditambahkan');
          fetchContacts();
        }}
      />

      <ConvertToMerchantModal
        isOpen={Boolean(convertTarget)}
        onClose={() => setConvertTarget(null)}
        contact={convertTarget}
        onConverted={() => {
          notify('Kontak dipindah ke Database Merchant');
          fetchContacts();
        }}
      />

      {contactToDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          onClick={() => setContactToDelete(null)}
        >
          <div
            className="bg-white border border-[#B0C4CF] rounded-[10px] shadow-2xl max-w-sm w-full overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 space-y-2">
              <div className="flex items-center gap-2 text-[#9E1F23] font-bold text-sm">
                <AlertCircle className="w-4 h-4" />
                <span>Hapus Kontak</span>
              </div>
              <p className="text-xs text-[#435A68] leading-relaxed">
                Hapus <strong>{contactToDelete.name || contactToDelete.phone}</strong> dari database? Riwayat chat tetap
                tersimpan di Inbox.
              </p>
            </div>
            <div className="px-4 py-3 border-t border-[#D1DEE5] bg-[#F4F8FA] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setContactToDelete(null)}
                className="h-8 px-3 border border-[#B0C4CF] bg-white text-xs font-semibold rounded-md cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleDelete}
                className="h-8 px-3 bg-[#9E1F23] text-white text-xs font-semibold rounded-md cursor-pointer disabled:opacity-50"
              >
                {deleting ? 'Menghapus...' : 'Ya, Hapus'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function AddLeadModal({
  isOpen,
  onClose,
  onCreated,
}: {
  isOpen: boolean;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [interest, setInterest] = useState('');
  const [source, setSource] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setName('');
    setPhone('');
    setInterest('');
    setSource('');
    setError(null);
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!phone.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/contacts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim() || undefined,
          phone: phone.trim(),
          businessCategory: interest.trim() || undefined,
          contactType: 'LEAD',
          leadSource: source.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal menyimpan');
      onCreated();
      onClose();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const field =
    'w-full h-9 px-3 border border-[#B0C4CF] rounded-md text-[13px] focus:outline-none focus:border-[#00688E]';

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
          <h3 className="font-bold text-[14.5px] text-[#0F232E]">Tambah Kontak Outreach</h3>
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
              <label className="block text-xs font-semibold text-[#0F232E] mb-1">Nomor WhatsApp</label>
              <input
                type="text"
                required
                autoFocus
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="Contoh: 08123456789"
                className={`${field} font-mono`}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#0F232E] mb-1">Nama</label>
              <input type="text" value={name} onChange={(e) => setName(e.target.value)} className={field} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#0F232E] mb-1">Minat</label>
                <input
                  type="text"
                  value={interest}
                  onChange={(e) => setInterest(e.target.value)}
                  placeholder="Contoh: Fashion"
                  className={field}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#0F232E] mb-1">Sumber</label>
                <input
                  type="text"
                  value={source}
                  onChange={(e) => setSource(e.target.value)}
                  placeholder="Contoh: Expo UMKM"
                  className={field}
                />
              </div>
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
              disabled={saving || !phone.trim()}
              className="h-8 px-3.5 bg-[#00688E] hover:bg-[#005575] text-white text-xs font-semibold rounded-md flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Simpan Kontak</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
