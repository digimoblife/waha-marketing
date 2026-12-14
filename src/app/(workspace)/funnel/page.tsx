'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2, RefreshCw, MessageSquare } from 'lucide-react';
import { LEAD_STATUS_LABEL, parseLeadStatus } from '@/lib/contact-type';

interface Stage {
  key: string;
  label: string;
  count: number;
}
interface Tally {
  sent: number;
  replied: number;
  converted: number;
  sentToday: number;
}
interface FunnelData {
  stages: Stage[];
  campaigns: (Tally & { id: string; name: string; status: string; createdAt: string; totalCount: number; failedCount: number })[];
  numbers: (Tally & { session: string; label: string; archived: boolean })[];
  followUps: {
    chatId: string;
    name: string;
    numberLabel: string;
    leadStatus: string | null;
    assignee: string | null;
    lastMessage: string | null;
    waitingSince: string;
  }[];
}

const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : '–');

function waitingFor(iso: string) {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 60) return `${mins} mnt`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours} jam`;
  return `${Math.round(hours / 24)} hari`;
}

const card = 'bg-white border border-[#D1DEE5] rounded-lg shadow-[0_1px_2px_rgba(17,24,39,0.04)] overflow-hidden';
const th = 'py-2 px-3 text-[11px] font-semibold uppercase tracking-wider text-[#5C7685]';
const td = 'py-2.5 px-3 tabular-nums';

export default function FunnelPage() {
  const [data, setData] = useState<FunnelData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/outreach/funnel', { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal memuat funnel');
      setData(json);
      setError('');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const total = data?.stages[0]?.count || 0;
  const maxCount = Math.max(1, ...(data?.stages.map((s) => s.count) || [1]));

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-y-auto bg-[#F4F8FA]">
      <header className="bg-white border-b border-[#D1DEE5] px-4 md:px-7 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
        <div>
          <h1 className="text-[17px] font-bold text-[#0F232E] tracking-tight">Funnel Outreach</h1>
          <p className="text-[12.5px] text-[#5C7685] mt-0.5">
            Perjalanan calon seller dari pertama dihubungi sampai menjadi merchant.
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="self-start sm:self-auto h-8 px-3 bg-white hover:bg-[#F4F8FA] border border-[#B0C4CF] text-[#0F232E] text-xs font-semibold rounded-md inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          Muat ulang
        </button>
      </header>

      <div className="p-4 md:p-7 max-w-[1280px] w-full mx-auto space-y-5">
        {error && (
          <div className="p-2.5 bg-[#FDECEC] border border-[#F7B4B6] text-[#9E1F23] text-xs rounded-md">{error}</div>
        )}

        {!data && loading ? (
          <div className="py-16 text-center text-xs text-[#809AA8]">
            <Loader2 className="w-4 h-4 animate-spin inline mr-2" />
            Menghitung funnel...
          </div>
        ) : data ? (
          <>
            {/* Tahapan funnel */}
            <section className={card}>
              <div className="px-4 py-3 border-b border-[#E8EFF3]">
                <h2 className="text-[13.5px] font-bold text-[#0F232E]">Tahapan</h2>
                <p className="text-[11.5px] text-[#5C7685]">
                  Persentase dihitung dari total prospek. &quot;Membalas&quot; = ada pesan masuk setelah dihubungi.
                </p>
              </div>
              <div className="p-4 space-y-2.5">
                {data.stages.map((s, i) => (
                  <div key={s.key} className="grid grid-cols-[120px_1fr_90px] items-center gap-3">
                    <span className="text-[12.5px] font-semibold text-[#0F232E]">{s.label}</span>
                    <div className="h-6 bg-[#F4F8FA] rounded-md overflow-hidden">
                      <div
                        className="h-full rounded-md"
                        style={{
                          width: `${Math.max(2, Math.round((s.count / maxCount) * 100))}%`,
                          background: ['#C4B5FD', '#A78BFA', '#8B5CF6', '#7C3AED', '#16A34A'][i] || '#8B5CF6',
                        }}
                      />
                    </div>
                    <span className="text-[12.5px] tabular-nums text-right">
                      <strong className="text-[#0F232E]">{s.count}</strong>
                      <span className="text-[#809AA8]"> · {i === 0 ? '100%' : pct(s.count, total)}</span>
                    </span>
                  </div>
                ))}
              </div>
            </section>

            {/* Perlu ditindaklanjuti */}
            <section className={card}>
              <div className="px-4 py-3 border-b border-[#E8EFF3]">
                <h2 className="text-[13.5px] font-bold text-[#0F232E]">Perlu Ditindaklanjuti</h2>
                <p className="text-[11.5px] text-[#5C7685]">Calon seller yang pesan terakhirnya belum dijawab, terlama di atas.</p>
              </div>
              {data.followUps.length === 0 ? (
                <p className="px-4 py-6 text-center text-xs text-[#809AA8]">Semua balasan sudah dijawab.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-[12.5px]">
                    <thead>
                      <tr className="bg-[#F4F8FA] border-b border-[#D1DEE5]">
                        <th className={th}>Calon Seller</th>
                        <th className={th}>Pesan Terakhir</th>
                        <th className={th}>Nomor</th>
                        <th className={th}>Status</th>
                        <th className={th}>Menunggu</th>
                        <th className={th} />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E8EFF3]">
                      {data.followUps.map((f) => {
                        const st = parseLeadStatus(f.leadStatus);
                        return (
                          <tr key={f.chatId} className="hover:bg-[#FAFBFB]">
                            <td className="py-2.5 px-3 font-semibold text-[#0F232E]">
                              {f.name}
                              {f.assignee && <div className="text-[11px] font-normal text-[#809AA8]">PIC: {f.assignee}</div>}
                            </td>
                            <td className="py-2.5 px-3 text-[#435A68] max-w-[320px] truncate">{f.lastMessage || '(media)'}</td>
                            <td className="py-2.5 px-3 text-[#5B21B6]">{f.numberLabel}</td>
                            <td className="py-2.5 px-3 text-[#435A68]">{st ? LEAD_STATUS_LABEL[st] : '–'}</td>
                            <td className="py-2.5 px-3 tabular-nums text-[#8F5A05]">{waitingFor(f.waitingSince)}</td>
                            <td className="py-2.5 px-3 text-right">
                              <Link
                                href={`/inbox?jid=${encodeURIComponent(f.chatId)}`}
                                className="h-7 px-2.5 border border-[#B0C4CF] rounded-md text-[11.5px] font-semibold inline-flex items-center gap-1 hover:bg-[#F4F8FA]"
                              >
                                <MessageSquare className="w-3.5 h-3.5" />
                                Balas
                              </Link>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Per campaign */}
              <section className={card}>
                <div className="px-4 py-3 border-b border-[#E8EFF3]">
                  <h2 className="text-[13.5px] font-bold text-[#0F232E]">Per Campaign</h2>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-[12.5px]">
                    <thead>
                      <tr className="bg-[#F4F8FA] border-b border-[#D1DEE5]">
                        <th className={th}>Campaign</th>
                        <th className={`${th} text-right`}>Terkirim</th>
                        <th className={`${th} text-right`}>Membalas</th>
                        <th className={`${th} text-right`}>Jadi Merchant</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E8EFF3]">
                      {data.campaigns.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="py-6 text-center text-xs text-[#809AA8]">Belum ada broadcast Outreach.</td>
                        </tr>
                      ) : (
                        data.campaigns.map((c) => (
                          <tr key={c.id}>
                            <td className="py-2.5 px-3">
                              <div className="font-semibold text-[#0F232E] truncate max-w-[220px]">{c.name}</div>
                              <div className="text-[11px] text-[#809AA8]">
                                {new Date(c.createdAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })} · {c.status}
                              </div>
                            </td>
                            <td className={`${td} text-right`}>
                              {c.sent}
                              <span className="text-[#809AA8]">/{c.totalCount}</span>
                            </td>
                            <td className={`${td} text-right`}>
                              {c.replied} <span className="text-[#809AA8]">{pct(c.replied, c.sent)}</span>
                            </td>
                            <td className={`${td} text-right`}>
                              {c.converted} <span className="text-[#809AA8]">{pct(c.converted, c.sent)}</span>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Per nomor */}
              <section className={card}>
                <div className="px-4 py-3 border-b border-[#E8EFF3]">
                  <h2 className="text-[13.5px] font-bold text-[#0F232E]">Per Nomor Outreach</h2>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-[12.5px]">
                    <thead>
                      <tr className="bg-[#F4F8FA] border-b border-[#D1DEE5]">
                        <th className={th}>Nomor</th>
                        <th className={`${th} text-right`}>Hari Ini</th>
                        <th className={`${th} text-right`}>Terkirim</th>
                        <th className={`${th} text-right`}>Membalas</th>
                        <th className={`${th} text-right`}>Jadi Merchant</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E8EFF3]">
                      {data.numbers.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-6 text-center text-xs text-[#809AA8]">Belum ada nomor Outreach.</td>
                        </tr>
                      ) : (
                        data.numbers.map((n) => (
                          <tr key={n.session}>
                            <td className="py-2.5 px-3 font-semibold text-[#0F232E]">
                              {n.label}
                              {n.archived && <span className="ml-1.5 text-[10.5px] font-normal text-[#809AA8]">(dihapus)</span>}
                            </td>
                            <td className={`${td} text-right`}>{n.sentToday}</td>
                            <td className={`${td} text-right`}>{n.sent}</td>
                            <td className={`${td} text-right`}>
                              {n.replied} <span className="text-[#809AA8]">{pct(n.replied, n.sent)}</span>
                            </td>
                            <td className={`${td} text-right`}>
                              {n.converted} <span className="text-[#809AA8]">{pct(n.converted, n.sent)}</span>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
