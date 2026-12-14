'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Check, Copy, ShieldCheck, XCircle, ClipboardList, Info } from 'lucide-react';
import {
  REACHOUT_AVOID,
  REACHOUT_INTRO,
  REACHOUT_OPENERS,
  REACHOUT_PRINCIPLES,
  REACHOUT_RECORDING,
  REACHOUT_RECORDING_NOTE,
  REACHOUT_REPLIES,
  type ReachoutScript,
} from '@/lib/reachout-guide';

const card = 'bg-white border border-[#D1DEE5] rounded-lg shadow-[0_1px_2px_rgba(17,24,39,0.04)] overflow-hidden';

function ScriptCard({ script }: { script: ReachoutScript }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(script.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard tidak tersedia (mis. bukan https); operator bisa menyalin manual
    }
  };
  return (
    <div className="border border-[#E8EFF3] rounded-lg p-3.5 space-y-2">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-[13px] font-bold text-[#0F232E]">{script.title}</div>
          {script.when && <div className="text-[11.5px] text-[#5C7685]">{script.when}</div>}
        </div>
        <button
          type="button"
          onClick={copy}
          className="h-7 px-2.5 border border-[#B0C4CF] rounded-md text-[11.5px] font-semibold inline-flex items-center gap-1 hover:bg-[#F4F8FA] shrink-0"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-[#16A34A]" /> : <Copy className="w-3.5 h-3.5" />}
          {copied ? 'Tersalin' : 'Salin'}
        </button>
      </div>
      <blockquote className="p-3 rounded-md bg-[#F5F3FF] border-l-[3px] border-[#8B5CF6] text-[12.5px] text-[#0F232E] whitespace-pre-wrap leading-relaxed">
        {script.text}
      </blockquote>
      {script.note && (
        <p className="text-[11.5px] text-[#435A68] flex items-start gap-1.5">
          <Info className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[#809AA8]" />
          {script.note}
        </p>
      )}
    </div>
  );
}

export default function ReachoutGuidePage() {
  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-y-auto bg-[#F4F8FA]">
      <header className="bg-white border-b border-[#D1DEE5] px-4 md:px-7 py-4 shrink-0">
        <h1 className="text-[17px] font-bold text-[#0F232E] tracking-tight">Panduan Reachout Aman</h1>
        <p className="text-[12.5px] text-[#5C7685] mt-0.5 max-w-[760px]">{REACHOUT_INTRO}</p>
      </header>

      <div className="p-4 md:p-7 max-w-[1080px] w-full mx-auto space-y-5">
        <section className={card}>
          <div className="px-4 py-3 border-b border-[#E8EFF3] flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#16A34A]" />
            <h2 className="text-[13.5px] font-bold text-[#0F232E]">Prinsip Pemakaian</h2>
          </div>
          <ol className="p-4 space-y-1.5 list-decimal list-inside text-[12.5px] text-[#0F232E] leading-relaxed">
            {REACHOUT_PRINCIPLES.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ol>
        </section>

        <section className={card}>
          <div className="px-4 py-3 border-b border-[#E8EFF3]">
            <h2 className="text-[13.5px] font-bold text-[#0F232E]">Pesan Pembuka</h2>
            <p className="text-[11.5px] text-[#5C7685]">
              Ganti semua isian dalam kurung siku sebelum mengirim. Simpan versi favorit sebagai{' '}
              <Link href="/templates" className="text-[#00688E] font-semibold hover:underline">
                Template Pesan
              </Link>{' '}
              agar bisa dipanggil dengan / di Inbox.
            </p>
          </div>
          <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-3">
            {REACHOUT_OPENERS.map((s) => (
              <ScriptCard key={s.id} script={s} />
            ))}
          </div>
        </section>

        <section className={card}>
          <div className="px-4 py-3 border-b border-[#E8EFF3]">
            <h2 className="text-[13.5px] font-bold text-[#0F232E]">Menanggapi Balasan</h2>
          </div>
          <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-3">
            {REACHOUT_REPLIES.map((s) => (
              <ScriptCard key={s.id} script={s} />
            ))}
          </div>
        </section>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <section className={card}>
            <div className="px-4 py-3 border-b border-[#E8EFF3] flex items-center gap-2">
              <XCircle className="w-4 h-4 text-[#DC2626]" />
              <h2 className="text-[13.5px] font-bold text-[#0F232E]">Yang Harus Dihindari</h2>
            </div>
            <ul className="p-4 space-y-1.5 text-[12.5px] text-[#0F232E] leading-relaxed list-disc list-inside">
              {REACHOUT_AVOID.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          </section>

          <section className={card}>
            <div className="px-4 py-3 border-b border-[#E8EFF3] flex items-center gap-2">
              <ClipboardList className="w-4 h-4 text-[#00688E]" />
              <h2 className="text-[13.5px] font-bold text-[#0F232E]">Catatan Pencatatan</h2>
            </div>
            <div className="p-4 space-y-2.5">
              <p className="text-[12px] text-[#5C7685]">Untuk setiap reachout, catat:</p>
              <ul className="space-y-1.5 text-[12.5px] text-[#0F232E] leading-relaxed list-disc list-inside">
                {REACHOUT_RECORDING.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
              <p className="text-[12px] text-[#435A68] pt-1 border-t border-[#E8EFF3]">{REACHOUT_RECORDING_NOTE}</p>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
