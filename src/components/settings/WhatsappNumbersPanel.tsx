'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Loader2,
  Plus,
  RotateCw,
  Square,
  LogOut,
  Pencil,
  Trash2,
  X,
  RefreshCw,
  ShieldCheck,
  ShieldAlert,
  SlidersHorizontal,
} from 'lucide-react';
import { usePending } from '@/lib/use-pending';
import { formatDisplayPhone } from '@/lib/phone';
import { useWorkspace } from '@/components/WorkspaceContext';

type Workspace = 'SUPPORT' | 'OUTREACH';

interface NumberRow {
  id: string;
  session: string;
  label: string;
  workspace: Workspace;
  phone: string | null;
  pushName: string | null;
  timelockActive: boolean;
  timelockEndsAt: string | null;
  cappingStatus: string | null;
  cappingUsed: number | null;
  cappingTotal: number | null;
  limitsCheckedAt: string | null;
  isPrimary: boolean;
  status: string;
  me: { id: string; pushName: string | null } | null;
  sentToday: number;
}

const WS_LABEL: Record<Workspace, string> = { SUPPORT: 'Support', OUTREACH: 'Outreach' };
const WS_CHIP: Record<Workspace, string> = {
  SUPPORT: 'bg-[#ECF6FA] border-[#A7D6E7] text-[#00688E]',
  OUTREACH: 'bg-[#F1EDFB] border-[#D5CBF2] text-[#5B3FA8]',
};
const CHIP = 'inline-block px-2 py-0.5 rounded border text-[11px] font-semibold whitespace-nowrap';
const OK = 'bg-[#E7F8F1] border-[#A7E7CB] text-[#0D6945]';
const WARN = 'bg-[#FEF5E4] border-[#F7D488] text-[#8F5A05]';
const BAD = 'bg-[#FDECEC] border-[#F7B4B6] text-[#9E1F23]';
const OFF = 'bg-[#F4F8FA] border-[#D1DEE5] text-[#435A68]';

const STATUS: Record<string, { label: string; cls: string }> = {
  WORKING: { label: 'Tersambung', cls: OK },
  SCAN_QR_CODE: { label: 'Scan QR', cls: WARN },
  STARTING: { label: 'Menyiapkan', cls: WARN },
  STOPPED: { label: 'Berhenti', cls: OFF },
  FAILED: { label: 'Gagal', cls: BAD },
  NOT_FOUND: { label: 'Belum dibuat', cls: OFF },
  UNKNOWN: { label: 'WAHA tidak terjangkau', cls: BAD },
};

const CAPPING_LABEL: Record<string, { label: string; cls: string }> = {
  NONE: { label: 'Normal', cls: OK },
  FIRST_WARNING: { label: 'Peringatan 1', cls: WARN },
  SECOND_WARNING: { label: 'Peringatan 2', cls: WARN },
  CAPPED: { label: 'Kuota habis', cls: BAD },
};

function formatTime(iso: string | null) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** Ringkasan batas kirim WhatsApp: timelock (kontak baru diblok) lebih penting dari capping. */
function limitInfo(n: NumberRow): { label: string; cls: string; note: string } {
  if (n.timelockActive) {
    return {
      label: 'Dijeda WhatsApp',
      cls: BAD,
      note: n.timelockEndsAt ? `Kontak baru diblok s/d ${formatTime(n.timelockEndsAt)}` : 'Kontak baru diblok sementara',
    };
  }
  if (n.cappingStatus && CAPPING_LABEL[n.cappingStatus]) {
    const c = CAPPING_LABEL[n.cappingStatus];
    const quota =
      typeof n.cappingTotal === 'number' && n.cappingTotal > 0 && typeof n.cappingUsed === 'number'
        ? `Kuota ${n.cappingUsed}/${n.cappingTotal} siklus ini`
        : 'Tanpa batas';
    return { ...c, note: quota };
  }
  if (n.status === 'WORKING') return { label: 'Normal', cls: OK, note: n.limitsCheckedAt ? '' : 'Belum dicek' };
  return { label: '-', cls: OFF, note: '' };
}

async function api(url: string, init?: RequestInit) {
  const res = await fetch(url, {
    ...init,
    headers: init?.body ? { 'Content-Type': 'application/json' } : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Gagal (${res.status})`);
  return data;
}

export default function WhatsappNumbersPanel() {
  const { notify } = useWorkspace();
  const { run, isPending } = usePending();
  const [numbers, setNumbers] = useState<NumberRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [wahaReachable, setWahaReachable] = useState(true);
  const [webhookHmac, setWebhookHmac] = useState(false);
  const [filter, setFilter] = useState<'ALL' | Workspace>('ALL');
  const [addOpen, setAddOpen] = useState(false);
  const [linking, setLinking] = useState<NumberRow | null>(null);
  const [editing, setEditing] = useState<NumberRow | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await api('/api/admin/whatsapp-numbers');
      setNumbers(data.numbers || []);
      setWahaReachable(data.wahaReachable !== false);
      setWebhookHmac(Boolean(data.webhookHmac));
      return (data.numbers || []) as NumberRow[];
    } catch (err: any) {
      notify(err.message || 'Gagal memuat nomor WhatsApp');
      return [];
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void load();
  }, [load]);

  const action = (n: NumberRow, act: string, confirmText?: string) => {
    if (confirmText && !window.confirm(confirmText)) return;
    void run(`${n.id}:${act}`, async () => {
      try {
        const data = await api(`/api/admin/whatsapp-numbers/${n.id}/action`, {
          method: 'POST',
          body: JSON.stringify({ action: act }),
        });
        if (act === 'check-limits') {
          const locked = data.timelock?.isActive;
          notify(locked ? `${n.label}: kontak baru sedang diblok WhatsApp` : `${n.label}: batas kirim sudah dicek`);
        } else {
          notify(`${n.label}: perintah ${act} dikirim`);
        }
        const fresh = await load();
        const updated = fresh.find((x) => x.id === n.id);
        if (updated && ['logout', 'start', 'restart'].includes(act) && updated.status !== 'WORKING') {
          setLinking(updated);
        }
      } catch (err: any) {
        notify(err.message);
      }
    });
  };

  const remove = (n: NumberRow) => {
    if (!window.confirm(`Hapus nomor "${n.label}"? Nomor akan logout dari WhatsApp dan sesinya dihapus. Riwayat chat tetap tersimpan.`)) return;
    void run(`${n.id}:delete`, async () => {
      try {
        await api(`/api/admin/whatsapp-numbers/${n.id}`, { method: 'DELETE' });
        notify(`Nomor "${n.label}" dihapus`);
        await load();
      } catch (err: any) {
        notify(err.message);
      }
    });
  };

  const shown = numbers.filter((n) => filter === 'ALL' || n.workspace === filter);

  const iconBtn =
    'w-[30px] h-[30px] grid place-items-center rounded-md border border-[#D1DEE5] bg-white text-[#435A68] hover:bg-[#F4F8FA] disabled:opacity-50 disabled:cursor-wait cursor-pointer';

  return (
    <div className="space-y-5">
      <section className="bg-white border border-[#D1DEE5] rounded-lg shadow-[0_1px_2px_rgba(17,24,39,0.04)] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#E8EFF3] flex flex-wrap items-center justify-between gap-2.5">
          <div>
            <h2 className="text-[13.5px] font-bold text-[#0F232E]">Nomor WhatsApp</h2>
            <p className="text-[11.5px] text-[#5C7685]">
              Satu nomor hanya untuk satu workspace. Hanya Admin yang bisa menambah atau mengubah nomor.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label="Filter workspace" className="flex gap-1 p-0.5 bg-[#F4F8FA] border border-[#E8EFF3] rounded-md">
              {(['ALL', 'SUPPORT', 'OUTREACH'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  aria-pressed={filter === f}
                  onClick={() => setFilter(f)}
                  className={`h-7 px-2.5 rounded text-[11.5px] font-semibold cursor-pointer ${
                    filter === f ? 'bg-white border border-[#D1DEE5] text-[#0F232E]' : 'text-[#5C7685] border border-transparent'
                  }`}
                >
                  {f === 'ALL' ? 'Semua' : WS_LABEL[f]}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => run('reload', load)}
              disabled={isPending('reload')}
              aria-label="Muat ulang status"
              title="Muat ulang status"
              className={iconBtn}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isPending('reload') ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => setAddOpen(true)}
              className="h-8 px-3 bg-[#00688E] hover:bg-[#005575] text-white text-xs font-semibold rounded-md inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Tambah Nomor
            </button>
          </div>
        </div>

        {!wahaReachable && (
          <div className="mx-5 mt-4 p-2.5 bg-[#FDECEC] border border-[#F7B4B6] text-[#9E1F23] text-xs rounded-md">
            WAHA tidak dapat dihubungi. Status nomor di bawah mungkin tidak terbaru.
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] border-collapse text-[12.5px]">
            <thead>
              <tr className="bg-[#F4F8FA] text-[#435A68] text-[11.5px] text-left">
                <th className="font-semibold px-4 py-2.5">Nama</th>
                <th className="font-semibold px-3 py-2.5">Workspace</th>
                <th className="font-semibold px-3 py-2.5">Akun Tertaut</th>
                <th className="font-semibold px-3 py-2.5">Status</th>
                <th className="font-semibold px-3 py-2.5">Batas Kirim WhatsApp</th>
                <th className="font-semibold px-3 py-2.5">Terkirim Hari Ini</th>
                <th className="font-semibold px-4 py-2.5 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-xs text-[#809AA8]">
                    <Loader2 className="w-4 h-4 animate-spin inline mr-2" />
                    Memuat nomor...
                  </td>
                </tr>
              )}
              {!loading && shown.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-xs text-[#809AA8]">
                    Belum ada nomor di workspace ini.
                  </td>
                </tr>
              )}
              {shown.map((n) => {
                const st = STATUS[n.status] || { label: n.status, cls: OFF };
                const lim = limitInfo(n);
                const phone = n.me?.id ? n.me.id.replace(/@.+$/, '').replace(/:\d+$/, '') : n.phone;
                const linked = n.status === 'WORKING';
                const busy = (a: string) => isPending(`${n.id}:${a}`);
                return (
                  <tr key={n.id} className="border-t border-[#E8EFF3] align-top">
                    <td className="px-4 py-3">
                      <span className="block font-semibold text-[#0F232E]">
                        {n.label}
                        {n.isPrimary && <span className="ml-1.5 text-[10px] font-semibold text-[#5C7685]">(utama)</span>}
                      </span>
                      <span className="block text-[11px] text-[#809AA8] font-mono">sesi: {n.session}</span>
                    </td>
                    <td className="px-3 py-3">
                      <span className={`${CHIP} ${WS_CHIP[n.workspace] || OFF}`}>{WS_LABEL[n.workspace] || n.workspace}</span>
                    </td>
                    <td className="px-3 py-3">
                      <span className="block font-mono text-xs">{phone ? formatDisplayPhone(phone) : 'Belum tertaut'}</span>
                      <span className="block text-[11px] text-[#5C7685]">
                        {n.me?.pushName || n.pushName || (n.status === 'SCAN_QR_CODE' ? 'Menunggu scan QR' : '')}
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      <span className={`${CHIP} ${st.cls}`}>{st.label}</span>
                    </td>
                    <td className="px-3 py-3">
                      <span className={`${CHIP} ${lim.cls}`}>{lim.label}</span>
                      {lim.note && <span className="block text-[11px] text-[#5C7685] mt-1">{lim.note}</span>}
                    </td>
                    <td className="px-3 py-3 font-semibold">{n.sentToday}</td>
                    <td className="px-4 py-3">
                      <div className="flex gap-1 justify-end">
                        {!linked && n.status !== 'UNKNOWN' && (
                          <button
                            type="button"
                            onClick={() => (n.status === 'SCAN_QR_CODE' ? setLinking(n) : action(n, 'start'))}
                            disabled={busy('start')}
                            className="h-[30px] px-2.5 rounded-md bg-[#00688E] hover:bg-[#005575] text-white text-[11.5px] font-semibold cursor-pointer disabled:opacity-50"
                          >
                            {n.status === 'SCAN_QR_CODE' ? 'Tautkan' : 'Mulai'}
                          </button>
                        )}
                        {n.status === 'FAILED' && (
                          <button
                            type="button"
                            onClick={() => action(n, 'reset', `Reset "${n.label}"? Login lama dihapus dan nomor harus ditautkan ulang dengan scan QR. Pesan dan kontak tidak terhapus.`)}
                            disabled={busy('reset')}
                            className="h-[30px] px-2.5 rounded-md border border-[#F7D488] bg-[#FEF5E4] hover:bg-[#FCEBC6] text-[#8F5A05] text-[11.5px] font-semibold cursor-pointer disabled:opacity-50"
                            title="Hapus login lama lalu minta QR baru"
                          >
                            {busy('reset') ? 'Mereset...' : 'Reset & tautkan ulang'}
                          </button>
                        )}
                        {linked && (
                          <button type="button" className={iconBtn} title="Cek batas kirim sekarang" aria-label="Cek batas kirim" disabled={busy('check-limits')} onClick={() => action(n, 'check-limits')}>
                            {busy('check-limits') ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                          </button>
                        )}
                        <button
                          type="button"
                          className={iconBtn}
                          title="Restart"
                          aria-label="Restart sesi"
                          disabled={busy('restart')}
                          onClick={() => action(n, 'restart', n.timelockActive ? `${n.label} sedang dijeda WhatsApp. Restart tidak mempercepat jeda. Tetap restart?` : undefined)}
                        >
                          {busy('restart') ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCw className="w-3.5 h-3.5 text-[#00688E]" />}
                        </button>
                        <button type="button" className={iconBtn} title="Stop" aria-label="Hentikan sesi" disabled={busy('stop')} onClick={() => action(n, 'stop', `Hentikan sesi "${n.label}"? Pesan ke nomor ini tidak akan masuk sampai sesi dijalankan lagi.`)}>
                          <Square className="w-3.5 h-3.5" />
                        </button>
                        <button type="button" className={iconBtn} title="Logout" aria-label="Logout nomor" disabled={busy('logout')} onClick={() => action(n, 'logout', `Logout "${n.label}" dari WhatsApp? Nomor harus ditautkan ulang dengan scan QR.`)}>
                          <LogOut className="w-3.5 h-3.5 text-[#9A4A08]" />
                        </button>
                        <button
                          type="button"
                          className={iconBtn}
                          title="Samakan konfigurasi (filter event, nama perangkat, workspace)"
                          aria-label="Samakan konfigurasi sesi"
                          disabled={busy('apply-config')}
                          onClick={() =>
                            action(
                              n,
                              'apply-config',
                              `Samakan konfigurasi sesi "${n.label}"? Sesi di-restart sebentar; nomor tetap tertaut.`
                            )
                          }
                        >
                          {busy('apply-config') ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <SlidersHorizontal className="w-3.5 h-3.5" />}
                        </button>
                        <button type="button" className={iconBtn} title="Ubah nama / workspace" aria-label="Ubah nomor" onClick={() => setEditing(n)}>
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        {!n.isPrimary && (
                          <button type="button" className={iconBtn} title="Hapus nomor" aria-label="Hapus nomor" disabled={busy('delete')} onClick={() => remove(n)}>
                            <Trash2 className="w-3.5 h-3.5 text-[#9E1F23]" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="px-5 py-2.5 border-t border-[#E8EFF3] bg-[#FAFBFB] text-[11.5px] text-[#5C7685] leading-relaxed">
          Nomor yang kena batas WhatsApp dijeda sampai batasnya selesai. Jangan restart atau scan ulang: itu tidak mempercepat.
          Untuk sementara AI CS hanya menjawab chat di nomor Support; chat di nomor Outreach ditangani operator.
        </div>
      </section>

      <section className="bg-white border border-[#D1DEE5] rounded-lg shadow-[0_1px_2px_rgba(17,24,39,0.04)]">
        <div className="px-5 py-3.5 border-b border-[#E8EFF3]">
          <h2 className="text-[13.5px] font-bold text-[#0F232E]">Keamanan Webhook</h2>
          <p className="text-[11.5px] text-[#5C7685]">Berlaku untuk semua nomor.</p>
        </div>
        <div className="px-5 py-4 flex items-start gap-3 text-xs">
          {webhookHmac ? (
            <ShieldCheck className="w-4 h-4 text-[#0D6945] shrink-0 mt-0.5" />
          ) : (
            <ShieldAlert className="w-4 h-4 text-[#8F5A05] shrink-0 mt-0.5" />
          )}
          <div className="space-y-1">
            <div className="font-semibold text-[#0F232E]">
              Tanda tangan HMAC:{' '}
              <span className={`${CHIP} ${webhookHmac ? OK : WARN}`}>{webhookHmac ? 'Aktif' : 'Belum aktif'}</span>
            </div>
            <p className="text-[#5C7685] leading-relaxed">
              {webhookHmac
                ? 'Event dari WAHA yang tidak bertanda tangan ditolak, jadi pesan palsu tidak bisa dikirim ke aplikasi.'
                : 'Isi kunci HMAC webhook di konfigurasi server (lihat panduan deploy) agar event palsu ditolak.'}
            </p>
          </div>
        </div>
      </section>

      {addOpen && (
        <AddNumberModal
          onClose={() => setAddOpen(false)}
          onCreated={async (id) => {
            setAddOpen(false);
            const fresh = await load();
            const created = fresh.find((x) => x.id === id);
            if (created) setLinking(created);
          }}
        />
      )}
      {linking && (
        <LinkNumberModal
          number={linking}
          onClose={() => {
            setLinking(null);
            void load();
          }}
        />
      )}
      {editing && (
        <EditNumberModal
          number={editing}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await load();
          }}
        />
      )}
    </div>
  );
}

function ModalShell({ title, onClose, children, footer }: { title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-[2px] p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-label={title}
        className="bg-white border border-[#B0C4CF] rounded-[10px] shadow-2xl max-w-[460px] w-full overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3.5 border-b border-[#D1DEE5] flex items-center justify-between">
          <h3 className="font-bold text-[14.5px] text-[#0F232E]">{title}</h3>
          <button type="button" onClick={onClose} aria-label="Tutup" className="p-1 text-[#5C7685] hover:text-[#0F232E] rounded-md hover:bg-[#ECF6FA] cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        {children}
        {footer && <div className="px-4 py-3 border-t border-[#D1DEE5] bg-[#F4F8FA] flex justify-end gap-2">{footer}</div>}
      </div>
    </div>
  );
}

function WorkspacePicker({ value, onChange, disabled }: { value: Workspace; onChange: (w: Workspace) => void; disabled?: boolean }) {
  const opts: Array<{ id: Workspace; desc: string }> = [
    { id: 'SUPPORT', desc: 'Terima chat merchant' },
    { id: 'OUTREACH', desc: 'Hubungi calon seller' },
  ];
  return (
    <div className="grid grid-cols-2 gap-2">
      {opts.map((o) => (
        <label
          key={o.id}
          className={`p-2.5 rounded-lg border flex gap-2 items-start ${disabled ? 'opacity-60' : 'cursor-pointer'} ${
            value === o.id ? 'border-[#00688E] bg-[#ECF6FA]' : 'border-[#D1DEE5]'
          }`}
        >
          <input type="radio" name="workspace" checked={value === o.id} disabled={disabled} onChange={() => onChange(o.id)} className="mt-0.5 accent-[#00688E]" />
          <span>
            <span className="block text-[12.5px] font-bold text-[#0F232E]">{WS_LABEL[o.id]}</span>
            <span className="block text-[11px] text-[#5C7685]">{o.desc}</span>
          </span>
        </label>
      ))}
    </div>
  );
}

const INPUT = 'w-full h-9 px-3 border border-[#B0C4CF] rounded-md text-[13px] focus:outline-none focus:border-[#00688E]';
const BTN_SECONDARY = 'h-8 px-3 border border-[#B0C4CF] bg-white text-xs font-semibold rounded-md cursor-pointer';
const BTN_PRIMARY =
  'h-8 px-3.5 bg-[#00688E] hover:bg-[#005575] text-white text-xs font-semibold rounded-md inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer';

function AddNumberModal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [label, setLabel] = useState('');
  const [workspace, setWorkspace] = useState<Workspace>('OUTREACH');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const data = await api('/api/admin/whatsapp-numbers', { method: 'POST', body: JSON.stringify({ label, workspace }) });
      onCreated(data.number.id);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell title="Tambah Nomor WhatsApp" onClose={onClose}>
      <form onSubmit={submit}>
        <div className="p-4 space-y-3.5">
          {error && <div className="p-2.5 bg-[#FDECEC] border border-[#F7B4B6] text-[#9E1F23] text-xs rounded-md">{error}</div>}
          <div>
            <label className="block text-xs font-semibold text-[#0F232E] mb-1">Nama Nomor</label>
            <input autoFocus required maxLength={40} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Contoh: Outreach 1" className={INPUT} />
          </div>
          <div>
            <span className="block text-xs font-semibold text-[#0F232E] mb-1">Workspace</span>
            <WorkspacePicker value={workspace} onChange={setWorkspace} />
          </div>
          <p className="text-[11.5px] text-[#5C7685] leading-relaxed">
            Setelah disimpan, tautkan nomor dengan scan QR atau kode pairing dari HP pemilik nomor.
          </p>
        </div>
        <div className="px-4 py-3 border-t border-[#D1DEE5] bg-[#F4F8FA] flex justify-end gap-2">
          <button type="button" onClick={onClose} className={BTN_SECONDARY}>
            Batal
          </button>
          <button type="submit" disabled={saving || !label.trim()} className={BTN_PRIMARY}>
            {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Simpan &amp; Tautkan
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

function LinkNumberModal({ number, onClose }: { number: NumberRow; onClose: () => void }) {
  const [method, setMethod] = useState<'qr' | 'pair'>('qr');
  const [status, setStatus] = useState(number.status);
  const [tick, setTick] = useState(0);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [requesting, setRequesting] = useState(false);

  // Pantau status sampai tersambung; QR dari WhatsApp berganti tiap ~20 detik.
  useEffect(() => {
    if (status === 'WORKING') return;
    const t = setInterval(async () => {
      setTick((x) => x + 1);
      try {
        const data = await api('/api/admin/whatsapp-numbers');
        const row = (data.numbers || []).find((x: NumberRow) => x.id === number.id);
        if (row) setStatus(row.status);
      } catch {
        // abaikan, coba lagi di putaran berikutnya
      }
    }, 5000);
    return () => clearInterval(t);
  }, [number.id, status]);

  const requestCode = async () => {
    setRequesting(true);
    setError('');
    setCode('');
    try {
      const data = await api(`/api/admin/whatsapp-numbers/${number.id}/pairing-code`, {
        method: 'POST',
        body: JSON.stringify({ phoneNumber: phone }),
      });
      setCode(data.code);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setRequesting(false);
    }
  };

  const tabCls = (on: boolean) =>
    `flex-1 h-[30px] rounded text-xs font-semibold cursor-pointer border ${on ? 'bg-white text-[#0F232E] border-[#D1DEE5]' : 'text-[#5C7685] border-transparent'}`;

  return (
    <ModalShell
      title={`Tautkan ${number.label}`}
      onClose={onClose}
      footer={
        <button type="button" onClick={onClose} className={status === 'WORKING' ? BTN_PRIMARY : BTN_SECONDARY}>
          {status === 'WORKING' ? 'Selesai' : 'Tutup'}
        </button>
      }
    >
      <div className="p-4 space-y-3.5">
        {status === 'WORKING' ? (
          <div className="p-3 bg-[#E7F8F1] border border-[#A7E7CB] text-[#0D6945] text-[12.5px] rounded-md font-semibold">
            Nomor berhasil tersambung.
          </div>
        ) : (
          <>
            <div role="tablist" className="flex gap-1 p-0.5 bg-[#F4F8FA] border border-[#E8EFF3] rounded-md">
              <button type="button" role="tab" aria-selected={method === 'qr'} onClick={() => setMethod('qr')} className={tabCls(method === 'qr')}>
                Scan QR
              </button>
              <button type="button" role="tab" aria-selected={method === 'pair'} onClick={() => setMethod('pair')} className={tabCls(method === 'pair')}>
                Kode Pairing
              </button>
            </div>
            {method === 'qr' ? (
              <div className="flex gap-3.5 items-center">
                {status === 'SCAN_QR_CODE' ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={`/api/admin/whatsapp-numbers/${number.id}/qr?t=${tick}`}
                    alt="Kode QR untuk menautkan nomor"
                    className="w-[150px] h-[150px] shrink-0 border border-[#D1DEE5] rounded-md p-1.5 bg-white"
                  />
                ) : (
                  <div className="w-[150px] h-[150px] shrink-0 border border-[#D1DEE5] rounded-md grid place-items-center text-[11px] text-[#809AA8] text-center p-2">
                    <span>
                      <Loader2 className="w-4 h-4 animate-spin inline mb-1" />
                      <br />
                      {status === 'FAILED' ? 'QR kedaluwarsa. Tutup lalu klik Mulai.' : 'Menyiapkan QR...'}
                    </span>
                  </div>
                )}
                <p className="text-xs leading-relaxed text-[#435A68]">
                  Buka WhatsApp di HP nomor tersebut › <strong>Perangkat Tertaut</strong> › <strong>Tautkan Perangkat</strong>, lalu arahkan
                  kamera ke kode ini. Kode diperbarui otomatis.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {error && <div className="p-2.5 bg-[#FDECEC] border border-[#F7B4B6] text-[#9E1F23] text-xs rounded-md">{error}</div>}
                <div>
                  <label className="block text-xs font-semibold text-[#0F232E] mb-1">Nomor HP yang ditautkan</label>
                  <div className="flex gap-2">
                    <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0813xxxxxxxx" inputMode="tel" className={`${INPUT} font-mono`} />
                    <button type="button" onClick={requestCode} disabled={requesting || phone.replace(/\D/g, '').length < 9} className={`${BTN_PRIMARY} h-9 shrink-0`}>
                      {requesting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      Minta Kode
                    </button>
                  </div>
                </div>
                {code && (
                  <div className="p-3 rounded-lg bg-[#F4F8FA] border border-[#E8EFF3] text-center">
                    <span className="block text-[11px] text-[#5C7685]">
                      Di HP: Perangkat Tertaut › Tautkan Perangkat › <strong>Tautkan dengan nomor telepon</strong>, lalu masukkan kode:
                    </span>
                    <span className="block text-[22px] font-bold tracking-[0.12em] font-mono mt-1">{code}</span>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </ModalShell>
  );
}

function EditNumberModal({ number, onClose, onSaved }: { number: NumberRow; onClose: () => void; onSaved: () => void }) {
  const [label, setLabel] = useState(number.label);
  const [workspace, setWorkspace] = useState<Workspace>(number.workspace);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (workspace !== number.workspace) {
      const ok = window.confirm(
        `Pindahkan "${number.label}" ke workspace ${WS_LABEL[workspace]}? Chat baru di nomor ini akan mengikuti aturan workspace tersebut.`
      );
      if (!ok) return;
    }
    setSaving(true);
    setError('');
    try {
      await api(`/api/admin/whatsapp-numbers/${number.id}`, { method: 'PATCH', body: JSON.stringify({ label, workspace }) });
      onSaved();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell title={`Ubah ${number.label}`} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="p-4 space-y-3.5">
          {error && <div className="p-2.5 bg-[#FDECEC] border border-[#F7B4B6] text-[#9E1F23] text-xs rounded-md">{error}</div>}
          <div>
            <label className="block text-xs font-semibold text-[#0F232E] mb-1">Nama Nomor</label>
            <input autoFocus required maxLength={40} value={label} onChange={(e) => setLabel(e.target.value)} className={INPUT} />
            <span className="block text-[11px] text-[#809AA8] mt-1 font-mono">sesi: {number.session} (tidak berubah)</span>
          </div>
          <div>
            <span className="block text-xs font-semibold text-[#0F232E] mb-1">Workspace</span>
            <WorkspacePicker value={workspace} onChange={setWorkspace} disabled={number.isPrimary} />
            {number.isPrimary && (
              <span className="block text-[11px] text-[#5C7685] mt-1">Nomor utama tetap di Support karena broadcast dan chat baru masih lewat nomor ini.</span>
            )}
          </div>
        </div>
        <div className="px-4 py-3 border-t border-[#D1DEE5] bg-[#F4F8FA] flex justify-end gap-2">
          <button type="button" onClick={onClose} className={BTN_SECONDARY}>
            Batal
          </button>
          <button type="submit" disabled={saving || !label.trim()} className={BTN_PRIMARY}>
            {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Simpan
          </button>
        </div>
      </form>
    </ModalShell>
  );
}
