'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { AgentCapacity } from '@/lib/agent/capacity';
import { agentHelpLabel } from '@/lib/agent/help-labels';

const number = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 });
const wib = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' });

function duration(ms: number | null) {
  return ms === null ? '–' : `${number.format(ms / 1000)} dtk`;
}

function time(value: string | number) {
  return `${wib.format(new Date(value))} WIB`;
}

export default function AgentCapacityPanel() {
  const [data, setData] = useState<AgentCapacity | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let request: AbortController | undefined;
    async function refresh() {
      if (stopped || document.hidden) return;
      clearTimeout(timer);
      request?.abort();
      const controller = new AbortController();
      request = controller;
      const timeout = setTimeout(() => controller.abort(), 10_000);
      try {
        const resp = await fetch('/api/admin/agent/capacity', { cache: 'no-store', signal: controller.signal });
        if (!resp.ok) throw new Error('capacity unavailable');
        const snapshot: AgentCapacity = await resp.json();
        if (request === controller && !stopped) {
          setData(snapshot);
          setError(false);
        }
      } catch {
        if (request === controller && !stopped) setError(true);
      } finally {
        clearTimeout(timeout);
        if (request === controller && !stopped) timer = setTimeout(refresh, 5000);
      }
    }
    void refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => {
      stopped = true;
      clearTimeout(timer);
      request?.abort();
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

  const used = data ? Math.min(100, (data.outbound.automaticLastHour / data.outbound.hourlyLimit) * 100) : 0;

  return (
    <section aria-labelledby="agent-capacity-title" className="rounded-lg border border-[#D1DEE5] bg-white shadow-sm">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[#D1DEE5] px-4 py-3 sm:px-5">
        <h2 id="agent-capacity-title" className="text-sm font-bold text-[#0F232E]">Kapasitas Agent</h2>
        {data && <span className="text-xs text-[#5C7685]">Pembaruan {time(data.updatedAt)}</span>}
      </header>
      {error && (
        <p role="status" className="bg-amber-50 px-5 py-2 text-xs text-amber-900">
          {data ? 'Data belum bisa diperbarui. Angka terakhir tetap ditampilkan.' : 'Data kapasitas belum tersedia. Sistem akan mencoba lagi.'}
        </p>
      )}
      {!data && !error && <p className="px-5 py-4 text-xs text-[#5C7685]">Memuat kapasitas Agent…</p>}
      {data && (
        <>
          <dl className="grid grid-cols-2 gap-px bg-[#D1DEE5] text-xs text-[#5C7685] lg:grid-cols-4">
            <div className="bg-white p-4 sm:px-5">
              <dt>Slot AI terpakai</dt>
              <dd className="mt-1 text-xl font-bold tabular-nums text-[#0F232E]">{data.queue.slotsInUse} / {data.queue.limit}</dd>
              <dd className="mt-1">Menyiapkan pengiriman {data.queue.reserved - data.queue.slotsInUse}</dd>
            </div>
            <div className="bg-white p-4 sm:px-5">
              <dt>Sedang antre</dt>
              <dd className="mt-1 text-xl font-bold tabular-nums text-[#0F232E]">{data.queue.pending}</dd>
              <dd className="mt-1">Puncak hari ini {data.queue.peakToday}</dd>
            </div>
            <div className="bg-white p-4 sm:px-5">
              <dt>Waktu tunggu hari ini</dt>
              <dd className="mt-1 text-lg font-bold tabular-nums text-[#0F232E]">{duration(data.timings.wait.p50)} / {duration(data.timings.wait.p95)}</dd>
              <dd className="mt-1">p50 / p95 · {data.timings.wait.samples} sampel</dd>
            </div>
            <div className="bg-white p-4 sm:px-5">
              <dt>Durasi pemrosesan hari ini</dt>
              <dd className="mt-1 text-lg font-bold tabular-nums text-[#0F232E]">{duration(data.timings.think.p50)} / {duration(data.timings.think.p95)}</dd>
              <dd className="mt-1">p50 / p95 · {data.timings.think.samples} sampel</dd>
            </div>
          </dl>
          <div className="grid gap-4 border-y border-[#D1DEE5] px-4 py-4 sm:px-5 lg:grid-cols-2">
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-[#0F232E]">Gemini · 24 jam terakhir</h3>
              <p className="text-xs text-[#5C7685]">{data.gemini.rateLimits} kena batas (429) · {data.gemini.fallbacks} percobaan model cadangan</p>
              {data.gemini.cooldownUntil && <p className="text-xs font-semibold text-amber-800">Dijeda hingga {time(data.gemini.cooldownUntil)}</p>}
            </div>
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-[#0F232E]">
                <h3>WhatsApp · satu jam terakhir</h3>
                <span className="tabular-nums">{data.outbound.automaticLastHour} / {data.outbound.hourlyLimit} kuota</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded bg-[#E8EFF3]" aria-hidden="true">
                <div className={used >= 80 ? 'h-full bg-amber-600' : 'h-full bg-[#00688E]'} style={{ width: `${used}%` }} />
              </div>
              <p className="text-xs text-[#5C7685]">
                Terkirim {data.outbound.csSent} CS · {data.outbound.broadcastSent} broadcast · {data.outbound.pending} menunggu kirim
              </p>
              <p className={`text-xs ${data.outbound.circuitUntil ? 'font-semibold text-amber-800' : 'text-[#5C7685]'}`}>
                {data.outbound.circuitUntil ? `Pemutus aktif hingga ${time(data.outbound.circuitUntil)}` : 'Pemutus kirim tidak aktif'}
              </p>
            </div>
          </div>
          <div className="px-4 py-4 sm:px-5">
            <h3 className="text-xs font-semibold text-[#0F232E]">Chat yang dialihkan atau gagal · 24 jam terakhir</h3>
            <p className="mt-1 text-xs text-[#5C7685]">{data.attention.escalated} dialihkan · {data.attention.failed} gagal</p>
            {data.attention.jobs.length > 0 && (
              <ul className="mt-2 divide-y divide-[#E8EFF3]">
                {data.attention.jobs.map((job) => (
                  <li key={job.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-xs">
                    <div>
                      <Link className="font-semibold text-[#00688E] hover:underline" href={`/inbox?jid=${encodeURIComponent(job.chatId)}`}>
                        {job.name || 'Buka chat'}
                      </Link>
                      <span className="ml-2 text-[#5C7685]">{job.reason ? agentHelpLabel(job.reason) : 'Agent mengalami kendala'}</span>
                    </div>
                    <span className={job.needsHelp ? 'text-amber-800' : 'text-[#5C7685]'}>
                      {job.needsHelp ? 'Perlu bantuan admin' : job.status === 'FAILED' ? 'Gagal' : 'Dialihkan'}
                      {job.finishedAt ? ` · ${time(job.finishedAt)}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  );
}
