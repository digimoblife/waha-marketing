'use client';

import React, { useLayoutEffect, useRef, useState } from 'react';
import {
  Bot,
  Check,
  CheckCheck,
  KeyRound,
  LifeBuoy,
  MessageSquare,
  Paperclip,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  Send,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Store,
  Ticket,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { TutorialStep } from '@/lib/tutorials-data';

interface WahaMockupCanvasProps {
  step: TutorialStep;
  onAdvanceStep: () => void;
  canAdvance: boolean;
}

export default function WahaMockupCanvas({
  step,
  onAdvanceStep,
  canAdvance,
}: WahaMockupCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [cursorPx, setCursorPx] = useState<{ x: number; y: number } | null>(null);
  const s = step.sceneState;

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const measure = () => {
      const target = container.querySelector<HTMLElement>(
        `[data-demo-target="${CSS.escape(step.highlightId)}"]`
      );
      if (!target) {
        return;
      }
      const rootRect = container.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      // Place the pointer tip directly on the highlighted element (slightly right of center so label stays legible)
      const tipX = targetRect.left - rootRect.left + Math.min(targetRect.width * 0.62, targetRect.width - 10);
      const tipY = targetRect.top - rootRect.top + targetRect.height * 0.58;
      setCursorPx({ x: Math.round(tipX), y: Math.round(tipY) });
    };

    measure();
    const raf = requestAnimationFrame(measure);
    const ro = new ResizeObserver(measure);
    ro.observe(container);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [step.id, step.highlightId, step.scene]);

  const hi = (id: string) =>
    step.highlightId === id
      ? 'tutorial-spotlight ring-2 ring-[#00688E] ring-offset-2 ring-offset-white shadow-[0_0_0_4px_rgba(0,104,142,0.16)] cursor-pointer relative z-10'
      : '';

  const hitProps = (id: string) =>
    step.highlightId === id
      ? {
          'data-demo-target': id,
          onClick: () => {
            if (canAdvance) onAdvanceStep();
          },
          role: 'button' as const,
          tabIndex: 0,
          onKeyDown: (e: React.KeyboardEvent) => {
            if ((e.key === 'Enter' || e.key === ' ') && canAdvance) {
              e.preventDefault();
              onAdvanceStep();
            }
          },
          'aria-label': `Lanjut langkah: ${step.title}`,
        }
      : { 'data-demo-target': id };

  return (
    <div
      ref={containerRef}
      className="relative w-full min-h-[370px] sm:min-h-[410px] bg-[#F4F8FA] text-[#0F232E] select-none overflow-hidden text-[11px]"
    >
      {/* SCENE 1: SIDEBAR & QR / BOT SWITCH */}
      {step.scene === 'sidebar-qr' && (
        <div className="grid grid-cols-[150px_1fr] min-h-[370px] sm:min-h-[410px]">
          <div className="bg-[#F4F8FA] border-r border-[#D1DEE5] p-2.5 flex flex-col justify-between">
            <div className="space-y-1">
              <div className="h-7 px-2 flex items-center font-bold text-[#00688E] text-[12px]">
                LAPAQ WAHA
              </div>
              {['Inbox & Chat', 'Tiket Eskalasi', 'Database Merchant', 'Broadcast', 'Pengaturan'].map(
                (item, idx) => (
                  <div
                    key={item}
                    className={`h-7 px-2 rounded-md flex items-center gap-1.5 text-[10.5px] ${
                      idx === 0
                        ? 'bg-white border border-[#D1DEE5] text-[#00688E] font-semibold'
                        : 'text-[#5C7685]'
                    }`}
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-current opacity-60" />
                    <span className="truncate">{item}</span>
                  </div>
                )
              )}
            </div>

            <div className="space-y-1.5 pt-2 border-t border-[#E2ECF1]">
              <div
                {...hitProps('bot-switch-btn')}
                className={`h-7 px-2 rounded-md border flex items-center gap-1.5 font-semibold text-[10px] ${
                  s.botSwitch === 'ON_ALWAYS'
                    ? 'bg-[#E7F8F1] border-[#A7E7CB] text-[#0D6945]'
                    : 'bg-white border-[#D1DEE5] text-[#5C7685]'
                } ${hi('bot-switch-btn')}`}
              >
                <Bot className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">
                  AI Rani: {s.botSwitch === 'ON_ALWAYS' ? 'ON' : 'OFF'}
                </span>
              </div>

              <div
                {...hitProps('waha-status-btn')}
                className={`h-7 px-2 rounded-md bg-white border border-[#D1DEE5] flex items-center gap-1.5 font-semibold text-[10px] ${hi(
                  'waha-status-btn'
                )}`}
              >
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    s.sessionStatus === 'WORKING'
                      ? 'bg-[#16A34A]'
                      : s.sessionStatus === 'SCAN_QR_CODE'
                      ? 'bg-[#D97706]'
                      : 'bg-[#DC2626]'
                  }`}
                />
                <span className="truncate">
                  {s.sessionStatus === 'WORKING' ? '+62 812-2713-0966' : 'WAHA: Disconnected'}
                </span>
              </div>
            </div>
          </div>

          <div className="p-5 flex items-center justify-center bg-[#EAF1F5]/70 relative">
            {s.botPopover ? (
              <div className="w-full max-w-[300px] rounded-xl bg-white border border-[#B0C4CF] shadow-lg p-3.5 space-y-2">
                <div className="text-[12px] font-bold text-[#0F232E] flex items-center gap-1.5">
                  <Bot className="w-4 h-4 text-[#00688E]" />
                  <span>Saklar Utama Agentic CS</span>
                </div>
                <div className="space-y-1.5">
                  <div className="p-2 rounded-lg border border-[#D1DEE5] text-[10.5px] text-[#5C7685]">
                    <strong>OFF</strong> — Manual penuh oleh operator
                  </div>
                  <div
                    {...hitProps('bot-on-always')}
                    className={`p-2 rounded-lg border text-[10.5px] ${
                      s.botSwitch === 'ON_ALWAYS'
                        ? 'bg-[#E7F8F1] border-[#0D6945] text-[#0D6945]'
                        : 'bg-[#F4F8FA] border-[#B0C4CF] text-[#0F232E]'
                    } ${hi('bot-on-always')}`}
                  >
                    <strong>ON Penuh (24 Jam)</strong> — Aktif menjawab chat bertanda AI ON
                  </div>
                  <div className="p-2 rounded-lg border border-[#D1DEE5] text-[10.5px] text-[#5C7685]">
                    <strong>ON di Luar Jam Kerja WIB</strong> — Otomatis sesuai jadwal SLA
                  </div>
                </div>
              </div>
            ) : s.qrOpen ? (
              <div className="w-full max-w-[300px] rounded-xl bg-white border border-[#B0C4CF] shadow-lg p-4 text-center space-y-3">
                <div className="text-[12.5px] font-bold text-[#0F232E]">
                  Koneksi WhatsApp (WAHA)
                </div>

                {s.sessionStatus === 'STOPPED' && (
                  <>
                    <div className="py-5 rounded-lg bg-[#F4F8FA] border border-dashed border-[#B0C4CF] text-[#5C7685]">
                      Status: <strong className="text-[#9E1F23]">STOPPED</strong>
                    </div>
                    <div
                      {...hitProps('qr-start-btn')}
                      className={`h-8 rounded-md bg-[#00688E] text-white font-semibold flex items-center justify-center ${hi(
                        'qr-start-btn'
                      )}`}
                    >
                      Mulai Sesi WAHA
                    </div>
                  </>
                )}

                {s.sessionStatus === 'SCAN_QR_CODE' && (
                  <>
                    <div
                      {...hitProps('qr-code-box')}
                      className={`mx-auto w-32 h-32 rounded-lg bg-white border-2 border-[#0F232E] p-3 flex flex-col items-center justify-center gap-1 ${hi(
                        'qr-code-box'
                      )}`}
                    >
                      <QrCode className="w-20 h-20 text-[#0F232E]" />
                    </div>
                    <div className="text-[10.5px] text-[#5C7685]">
                      Pindai dari WhatsApp HP &rarr; Perangkat Tertaut
                    </div>
                  </>
                )}

                {s.sessionStatus === 'WORKING' && (
                  <div
                    {...hitProps('waha-connected-badge')}
                    className={`p-3.5 rounded-lg bg-[#E7F8F1] border border-[#A7E7CB] text-[#0D6945] space-y-1 ${hi(
                      'waha-connected-badge'
                    )}`}
                  >
                    <div className="font-bold text-[12px]">Terhubung (WORKING)</div>
                    <div className="font-mono text-[11px]">CS Lapaq · +62 812-2713-0966</div>
                  </div>
                )}
              </div>
            ) : (
              <div className="text-center text-[#5C7685] space-y-1">
                <MessageSquare className="w-7 h-7 mx-auto text-[#809AA8]" />
                <div className="font-semibold text-[#0F232E]">Workspace WAHA Marketing</div>
                <div className="text-[10.5px]">Klik status WAHA atau Saklar AI di sidebar kiri bawah</div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SCENE 2: PENGATURAN SISTEM (/settings) */}
      {step.scene === 'settings' && (
        <div className="flex flex-col min-h-[370px] sm:min-h-[410px]">
          <div className="bg-white border-b border-[#D1DEE5] px-4 py-2.5 flex items-center justify-between">
            <div className="font-bold text-[12.5px] text-[#0F232E] flex items-center gap-1.5">
              <Settings className="w-3.5 h-3.5 text-[#00688E]" />
              <span>Pengaturan Sistem</span>
            </div>
            <div
              {...hitProps('settings-save-all')}
              className={`h-7 px-3 rounded-md bg-[#00688E] text-white font-semibold flex items-center ${hi(
                'settings-save-all'
              )}`}
            >
              Simpan Pengaturan
            </div>
          </div>

          <div className="flex-1 grid grid-cols-[140px_1fr] gap-3 p-3.5">
            <div className="bg-white border border-[#D1DEE5] rounded-lg p-1.5 space-y-1 h-fit">
              {[
                { id: 'agent', label: 'Agentic CS & KB', hid: 'settings-tab-agent' },
                { id: 'guardrail', label: 'Guardrail Anti-Ban', hid: 'settings-tab-guardrail' },
                { id: 'sla', label: 'SLA & Jam Kerja', hid: 'settings-tab-sla' },
                { id: 'waha', label: 'WAHA & Webhook', hid: 'settings-tab-waha' },
              ].map((t) => (
                <div
                  key={t.id}
                  {...hitProps(t.hid)}
                  className={`px-2.5 py-1.5 rounded text-[10.5px] font-semibold ${
                    (s.tab || 'agent') === t.id
                      ? 'bg-[#D3EBF3] text-[#00688E]'
                      : 'text-[#5C7685]'
                  } ${hi(t.hid)}`}
                >
                  {t.label}
                </div>
              ))}
            </div>

            <div className="space-y-3 min-w-0">
              {s.tab === 'guardrail' ? (
                <div className="bg-white border border-[#D1DEE5] rounded-lg p-3.5 space-y-2.5">
                  <div className="font-bold text-[12px]">Guardrail Anti-Ban WhatsApp</div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="p-2 rounded bg-[#F4F8FA] border border-[#D1DEE5]">
                      <div className="text-[10px] text-[#5C7685]">Maks Pesan Harian</div>
                      <div className="font-mono font-bold text-[13px]">500</div>
                    </div>
                    <div className="p-2 rounded bg-[#F4F8FA] border border-[#D1DEE5]">
                      <div className="text-[10px] text-[#5C7685]">Jeda Min Antar Pesan</div>
                      <div className="font-mono font-bold text-[13px]">10 detik</div>
                    </div>
                  </div>
                </div>
              ) : s.tab === 'sla' ? (
                <div className="bg-white border border-[#D1DEE5] rounded-lg p-3.5 space-y-2.5">
                  <div className="font-bold text-[12px]">SLA &amp; Jam Operasional (WIB)</div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="p-2 rounded bg-[#F4F8FA] border border-[#D1DEE5]">
                      <div className="text-[10px] text-[#5C7685]">Jam Kerja</div>
                      <div className="font-mono font-bold text-[12px]">08:00 – 17:00 WIB</div>
                    </div>
                    <div className="p-2 rounded bg-[#F4F8FA] border border-[#D1DEE5]">
                      <div className="text-[10px] text-[#5C7685]">Auto-Assign</div>
                      <div className="font-semibold text-[12px]">Manual / Round-Robin</div>
                    </div>
                  </div>
                </div>
              ) : s.section === 'kb' ? (
                <div className="bg-white border border-[#D1DEE5] rounded-lg p-3.5 space-y-3">
                  <div className="font-bold text-[12px]">Basis Pengetahuan Lapaq (3 Jalur)</div>
                  <div className="grid grid-cols-3 gap-2">
                    <div className="p-2 rounded bg-[#F4F8FA] border border-[#D1DEE5]">
                      <div className="text-[9.5px] text-[#5C7685]">Dokumen Aktif</div>
                      <div className="font-bold text-[15px]">95</div>
                    </div>
                    <div
                      {...hitProps('kb-stat-card')}
                      className={`p-2 rounded border ${
                        Number(s.embedded) === 95
                          ? 'bg-[#E7F8F1] border-[#A7E7CB]'
                          : 'bg-[#FEF5E4] border-[#F7D488]'
                      } ${hi('kb-stat-card')}`}
                    >
                      <div className="text-[9.5px] text-[#5C7685]">Embedding pgvector</div>
                      <div className="font-bold text-[15px] text-[#00688E]">
                        {Number(s.embedded) || 0} / 95
                      </div>
                    </div>
                    <div className="p-2 rounded bg-[#F4F8FA] border border-[#D1DEE5]">
                      <div className="text-[9.5px] text-[#5C7685]">Bundle Kode</div>
                      <div className="font-bold text-[13px]">58 chunk</div>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <div
                      {...hitProps('sync-kb-btn')}
                      className={`h-7 px-3 rounded bg-[#00688E] text-white font-semibold inline-flex items-center gap-1.5 ${hi(
                        'sync-kb-btn'
                      )}`}
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Sync Tutorial cs.lapaq.id</span>
                    </div>
                    <div className="h-7 px-2.5 rounded border border-[#B0C4CF] bg-white text-[#435A68] font-semibold inline-flex items-center">
                      Upload Bundle JSON
                    </div>
                  </div>

                  <div className="pt-2 border-t border-[#E8EFF3] flex items-center justify-between gap-2">
                    <div className="text-[10.5px] text-[#435A68]">
                      {s.noteAdded
                        ? '✓ Catatan Cepat "Promo Bulan Ini" tersimpan!'
                        : 'Catatan Pengetahuan Cepat (Promo / Maintenance)'}
                    </div>
                    <div
                      {...hitProps('quick-note-btn')}
                      className={`h-7 px-2.5 rounded bg-[#ECF6FA] border border-[#A7D6E7] text-[#00688E] font-semibold flex items-center ${hi(
                        'quick-note-btn'
                      )}`}
                    >
                      + Simpan Catatan
                    </div>
                  </div>
                </div>
              ) : s.section === 'persona' || s.section === 'bridge' ? (
                <div className="bg-white border border-[#D1DEE5] rounded-lg p-3.5 space-y-3">
                  <div className="font-bold text-[12px]">Persona, Mode Chat &amp; Zero-Secret Bridge</div>
                  <div className="flex items-center justify-between gap-2 p-2.5 rounded bg-[#F4F8FA] border border-[#D1DEE5]">
                    <div>
                      <div className="font-semibold">Mode Bawaan Chat Masuk Baru</div>
                      <div className="text-[10px] text-[#5C7685]">Otomatis Pakai AI atau Default Tanpa AI</div>
                    </div>
                    <div
                      {...hitProps('default-chat-mode')}
                      className={`px-2.5 py-1 rounded bg-white border border-[#00688E] text-[#00688E] font-semibold ${hi(
                        'default-chat-mode'
                      )}`}
                    >
                      Otomatis Pakai AI
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 p-2.5 rounded bg-[#F4F8FA] border border-[#D1DEE5]">
                    <div>
                      <div className="font-semibold">Jembatan Diagnostik Lapaq</div>
                      <div className="text-[10px] text-[#5C7685]">Zero-Secret Read-Only Bridge</div>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-[#ECF6FA] border border-[#A7D6E7] text-[#00688E] font-mono font-bold">
                      STANDALONE
                    </span>
                  </div>
                </div>
              ) : (
                <div className="bg-white border border-[#D1DEE5] rounded-lg p-3.5 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="font-bold text-[12px] flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5 text-[#00688E]" />
                      <span>Kunci API Google Gemini (AES-256-GCM)</span>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                        s.keySaved
                          ? 'bg-[#E7F8F1] text-[#0D6945] border-[#A7E7CB]'
                          : 'bg-[#FEF5E4] text-[#8F5A05] border-[#F7D488]'
                      }`}
                    >
                      {s.keySaved ? 'Tersimpan (DB)' : 'Belum Diatur'}
                    </span>
                  </div>

                  <div
                    {...hitProps('gemini-key-input')}
                    className={`h-8 px-2.5 rounded border border-[#B0C4CF] bg-[#F9FCFD] flex items-center font-mono text-[11px] text-[#0F232E] ${hi(
                      'gemini-key-input'
                    )}`}
                  >
                    {s.keyInput ? String(s.keyInput) : 'Tempel GEMINI_API_KEY di sini...'}
                  </div>

                  <div className="flex items-center gap-2">
                    <div
                      {...hitProps('save-key-btn')}
                      className={`h-7 px-3 rounded bg-[#00688E] text-white font-semibold flex items-center ${hi(
                        'save-key-btn'
                      )}`}
                    >
                      Simpan Kunci
                    </div>
                    <div
                      {...hitProps('test-key-btn')}
                      className={`h-7 px-3 rounded border border-[#00688E] bg-[#ECF6FA] text-[#00688E] font-semibold flex items-center ${hi(
                        'test-key-btn'
                      )}`}
                    >
                      Tes Koneksi Gemini
                    </div>
                  </div>

                  {s.tested && (
                    <div className="px-3 py-2 rounded bg-[#E7F8F1] border border-[#A7E7CB] text-[#0D6945] font-semibold text-[10.5px]">
                      ✓ Koneksi Google Gemini API berhasil diverifikasi (Embedding 768d aktif)!
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SCENE 3: INBOX & CHAT (/inbox) */}
      {step.scene === 'inbox' && (
        <div className="grid grid-cols-[175px_1fr] min-h-[370px] sm:min-h-[410px] relative">
          {/* Inbox List */}
          <div className="bg-white border-r border-[#D1DEE5] flex flex-col">
            <div className="h-10 px-2.5 border-b border-[#D1DEE5] flex items-center justify-between">
              <span className="font-bold text-[12px]">Inbox (10)</span>
              <div
                {...hitProps('inbox-new-chat-btn')}
                className={`h-6 px-2 rounded bg-[#00688E] text-white font-semibold inline-flex items-center gap-1 text-[10px] ${hi(
                  'inbox-new-chat-btn'
                )}`}
              >
                <Plus className="w-3 h-3" />
                <span>Chat Baru</span>
              </div>
            </div>

            <div className="p-2 border-b border-[#E8EFF3] space-y-1.5">
              <div className="flex items-center gap-1">
                <div className="flex-1 h-6 px-2 rounded border border-[#D1DEE5] bg-[#F9FCFD] text-[10px] text-[#809AA8] flex items-center gap-1">
                  <Search className="w-2.5 h-2.5" />
                  <span>Cari...</span>
                </div>
                <div
                  {...hitProps('inbox-filter-btn')}
                  className={`h-6 px-1.5 rounded border text-[10px] font-semibold flex items-center gap-1 ${
                    s.filtersOpen
                      ? 'bg-[#ECF6FA] border-[#00688E] text-[#00688E]'
                      : 'border-[#D1DEE5] text-[#435A68]'
                  } ${hi('inbox-filter-btn')}`}
                >
                  <SlidersHorizontal className="w-2.5 h-2.5" />
                  <span>Filter</span>
                </div>
              </div>

              <div
                {...hitProps('inbox-quick-tabs')}
                className={`flex items-center gap-1 text-[9.5px] font-semibold ${hi('inbox-quick-tabs')}`}
              >
                <span className="px-1.5 py-0.5 rounded bg-[#0F232E] text-white">Semua</span>
                <span className="px-1.5 py-0.5 rounded text-[#5C7685]">Belum Dibaca</span>
                <span className="px-1.5 py-0.5 rounded bg-[#FEF5E4] text-[#8F5A05]">Bantuan (1)</span>
              </div>

              {s.typeRow && (
                <div
                  {...hitProps('inbox-type-filter')}
                  className={`flex items-center gap-1 text-[9.5px] font-semibold ${hi('inbox-type-filter')}`}
                >
                  <span className="text-[#809AA8] font-normal">Tipe:</span>
                  {['Semua', 'Merchant', 'Outreach'].map((t) => (
                    <span
                      key={t}
                      className={`px-1.5 py-0.5 rounded ${
                        (s.typeFilter || 'Semua') === t ? 'bg-[#0F232E] text-white' : 'text-[#5C7685]'
                      }`}
                    >
                      {t}
                    </span>
                  ))}
                </div>
              )}

              {s.filtersOpen && (
                <div
                  {...hitProps('inbox-bulk-ai')}
                  className={`pt-1.5 border-t border-[#E8EFF3] space-y-1 ${hi('inbox-bulk-ai')}`}
                >
                  <div className="flex flex-wrap gap-1 text-[9px]">
                    <span className="px-1.5 py-0.5 rounded bg-[#F4F8FA]">AI: ON</span>
                    <span className="px-1.5 py-0.5 rounded bg-[#F4F8FA]">AI: OFF</span>
                    <span className="px-1.5 py-0.5 rounded bg-[#F4F8FA]">Eskalasi</span>
                  </div>
                  <div className="flex gap-1 text-[9px] font-bold">
                    <span className="px-1.5 py-0.5 rounded bg-[#E7F8F1] text-[#0D6945] border border-[#A7E7CB]">
                      Semua AI ON
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-[#F4F8FA] text-[#435A68] border border-[#D1DEE5]">
                      Semua AI OFF
                    </span>
                  </div>
                </div>
              )}
            </div>

            <div className="divide-y divide-[#E8EFF3]">
              {s.leadChat && (
                <div
                  {...hitProps('inbox-lead-item')}
                  className={`p-2 bg-[#ECF6FA] border-l-2 border-[#00688E] ${hi('inbox-lead-item')}`}
                >
                  <div className="font-bold text-[11px] flex items-center justify-between">
                    <span>Bu Sari</span>
                    <span className="text-[9px] text-[#5C7685]">10:05</span>
                  </div>
                  <div className="text-[9.5px] text-[#5C7685] truncate flex items-center gap-1">
                    <span className="px-1 rounded bg-[#ECF6FA] border border-[#A7D6E7] text-[#00688E] text-[8.5px] font-bold">
                      Outreach
                    </span>
                    <span>Kuliner</span>
                  </div>
                </div>
              )}
              {s.typeFilter !== 'Outreach' && (
              <>
              <div
                {...hitProps('inbox-chat-item')}
                className={`p-2 ${s.leadChat ? '' : 'bg-[#ECF6FA] border-l-2 border-[#00688E]'} ${hi('inbox-chat-item')}`}
              >
                <div className="font-bold text-[11px] flex items-center justify-between">
                  <span>Kopi Nusantara</span>
                  <span className="text-[9px] text-[#5C7685]">09:12</span>
                </div>
                <div className="text-[9.5px] text-[#5C7685] truncate">
                  Halo kak, saya belum bisa login
                </div>
              </div>
              <div className="p-2">
                <div className="font-semibold text-[11px]">Butik Melati</div>
                <div className="text-[9.5px] text-[#809AA8] truncate">Sudah bisa kak makasih</div>
              </div>
              </>
              )}
            </div>
          </div>

          {/* Chat Canvas + optional Inspector */}
          <div className={`grid ${s.inspectorOpen ? 'grid-cols-[1fr_150px]' : 'grid-cols-1'}`}>
            <div className="flex flex-col bg-[#F4F8FA]">
              {/* Chat Header */}
              <div className="h-10 px-3 bg-white border-b border-[#D1DEE5] flex items-center justify-between gap-1.5">
                <div className="min-w-0">
                  <div className="font-bold text-[11.5px] truncate">{s.leadChat ? 'Bu Sari' : 'Kopi Nusantara'}</div>
                  {s.leadChat && (
                    <div className="text-[9px] text-[#5C7685] truncate">
                      Outreach · {s.leadStatus === 'INTERESTED' ? 'Tertarik' : 'Sudah Dihubungi'} · Kuliner
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <div
                    {...hitProps('header-ticket-btn')}
                    className={`h-6 px-2 rounded border border-[#D1DEE5] bg-white text-[#435A68] font-semibold inline-flex items-center gap-1 text-[10px] ${hi(
                      'header-ticket-btn'
                    )}`}
                  >
                    <Ticket className="w-3 h-3 text-[#00688E]" />
                    <span>Tiket</span>
                  </div>
                  <div
                    {...hitProps('header-ai-toggle')}
                    className={`h-6 px-2 rounded border font-semibold inline-flex items-center gap-1 text-[10px] ${
                      s.aiOn === false
                        ? 'bg-[#FEF5E4] border-[#F7D488] text-[#8F5A05]'
                        : 'bg-[#E7F8F1] border-[#A7E7CB] text-[#0D6945]'
                    } ${hi('header-ai-toggle')}`}
                  >
                    <Bot className="w-3 h-3" />
                    <span>{s.aiOn === false ? 'AI: OFF' : 'AI: ON'}</span>
                  </div>
                  <div
                    {...hitProps('header-status-select')}
                    className={`h-6 px-2 rounded border border-[#D1DEE5] bg-white text-[10px] font-semibold flex items-center ${hi(
                      'header-status-select'
                    )}`}
                  >
                    {s.status === 'FOLLOW_UP' ? 'Follow Up' : 'Open'}
                  </div>
                  <div
                    {...hitProps('header-info-btn')}
                    className={`h-6 px-2 rounded border border-[#D1DEE5] bg-white text-[10px] font-semibold flex items-center ${hi(
                      'header-info-btn'
                    )}`}
                  >
                    Info
                  </div>
                </div>
              </div>

              {/* Chat Messages */}
              <div className="flex-1 p-3 space-y-2">
                <div className="max-w-[78%] rounded-xl rounded-tl-sm bg-white border border-[#D1DEE5] px-3 py-2">
                  {s.leadChat
                    ? 'Kak, kalau mau buka toko online di Lapaq daftarnya gimana ya?'
                    : 'Halo kak, saya belum bisa login ke dashboard toko'}
                </div>
                {(s.sentManual || s.replyQuoted) && (
                  <div
                    {...hitProps('inbox-bubble-reply')}
                    className={`ml-auto max-w-[78%] rounded-xl rounded-tr-sm bg-[#004E6B] text-white px-3 py-2 space-y-1 ${hi(
                      'inbox-bubble-reply'
                    )}`}
                  >
                    {s.replyQuoted && (
                      <div className="text-[9.5px] bg-white/15 rounded px-2 py-0.5 border-l-2 border-[#7DD3FC]">
                        Membalas: Halo kak, saya belum bisa login...
                      </div>
                    )}
                    <div>Halo Kak, bisa dibantu infokan pesan error di layar?</div>
                    <div className="flex justify-end items-center gap-1 text-[9px] text-[#7DD3FC]">
                      <span>09:13</span>
                      <CheckCheck className="w-3 h-3" />
                    </div>
                  </div>
                )}
              </div>

              {/* Composer */}
              <div className="p-2 bg-white border-t border-[#D1DEE5] relative">
                {s.templatePicker && (
                  <div className="absolute bottom-11 left-2 right-2 rounded-lg bg-white border border-[#00688E] shadow-lg p-2 space-y-1 text-[10px]">
                    <div className="font-bold text-[#00688E]">/salam — Sapaan Awal Merchant</div>
                    <div className="text-[#5C7685]">/onboarding — Panduan Setup Produk Pertama</div>
                  </div>
                )}
                <div
                  {...hitProps('inbox-composer')}
                  className={`flex items-center gap-1.5 rounded-lg border border-[#D1DEE5] px-2 h-8 bg-[#F9FCFD] ${hi(
                    'inbox-composer'
                  )}`}
                >
                  <div
                    {...hitProps('inbox-attach-btn')}
                    className={`p-1 rounded text-[#5C7685] ${hi('inbox-attach-btn')}`}
                  >
                    <Paperclip className="w-3.5 h-3.5" />
                  </div>
                  <span className="flex-1 text-[10.5px] text-[#5C7685] truncate">
                    {s.templatePicker
                      ? '/salam'
                      : s.attachmentReady
                      ? '📎 panduan-setup.docx siap dikirim'
                      : 'Tulis pesan... (ketik / untuk template)'}
                  </span>
                  <Send className="w-3.5 h-3.5 text-[#00688E]" />
                </div>
              </div>
            </div>

            {s.inspectorOpen && s.leadChat && (
              <div className="bg-white border-l border-[#D1DEE5] p-2.5 space-y-2.5">
                <div className="font-bold text-[11px]">Profil Outreach</div>
                <div
                  {...hitProps('inspector-lead-status')}
                  className={`p-2 rounded bg-[#F4F8FA] border border-[#D1DEE5] space-y-1 ${hi('inspector-lead-status')}`}
                >
                  <div className="font-semibold text-[10px]">Status Outreach</div>
                  <div className="h-6 px-1.5 rounded border border-[#B0C4CF] bg-white text-[9.5px] font-semibold flex items-center">
                    {s.leadStatus === 'INTERESTED' ? 'Tertarik' : 'Sudah Dihubungi'}
                  </div>
                  <div className="text-[9px] text-[#5C7685]">Sumber: Expo UMKM · Minat: Kuliner</div>
                </div>
                <div
                  {...hitProps('inspector-convert-btn')}
                  className={`h-6 px-1.5 rounded border border-[#00688E] text-[#00688E] bg-white text-[9.5px] font-bold flex items-center justify-center text-center ${hi(
                    'inspector-convert-btn'
                  )}`}
                >
                  Sudah Daftar → Jadikan Merchant
                </div>
              </div>
            )}

            {s.inspectorOpen && !s.leadChat && (
              <div className="bg-white border-l border-[#D1DEE5] p-2.5 space-y-2.5">
                <div className="font-bold text-[11px]">Info Merchant</div>
                <div className="flex flex-wrap gap-1">
                  <span className="px-1.5 py-0.5 rounded bg-[#ECF6FA] text-[#00688E] text-[9.5px] font-semibold">
                    Onboarding
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-[#E7F8F1] text-[#0D6945] text-[9.5px] font-semibold">
                    VIP
                  </span>
                </div>
                <div
                  {...hitProps('inspector-notes-area')}
                  className={`p-2 rounded bg-[#F4F8FA] border border-[#D1DEE5] space-y-1 ${hi(
                    'inspector-notes-area'
                  )}`}
                >
                  <div className="font-semibold text-[10px]">Catatan Internal</div>
                  <div className="text-[9.5px] text-[#5C7685]">
                    {s.noteSaved
                      ? '✓ Pengingat follow-up besok 10:00 WIB tersimpan'
                      : 'Tulis catatan tim & atur pengingat...'}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Overlays: New Chat / Escalation Ticket Modal */}
          {(s.modal === 'new-chat-type' || s.modal === 'new-chat-search') && (
            <div className="absolute inset-0 bg-black/30 flex items-center justify-center p-4">
              <div className="w-full max-w-[290px] rounded-xl bg-white border border-[#B0C4CF] shadow-xl overflow-hidden">
                <div className="px-3 py-2 border-b border-[#D1DEE5] flex items-center justify-between">
                  <span className="font-bold text-[12px]">
                    {s.modal === 'new-chat-type' ? 'Mulai Obrolan Baru' : `‹ Mulai Obrolan · ${s.pickType || 'Outreach'}`}
                  </span>
                  <X className="w-3.5 h-3.5 text-[#5C7685]" />
                </div>
                {s.modal === 'new-chat-type' ? (
                  <div className="p-3 space-y-2">
                    <div className="text-[10px] text-[#5C7685]">Pilih database kontak yang ingin dihubungi.</div>
                    <div className="grid grid-cols-2 gap-2">
                      {[
                        { id: 'new-chat-type-merchant', label: 'Merchant', Icon: Store, desc: 'Pemilik toko terdaftar' },
                        { id: 'new-chat-type-outreach', label: 'Outreach', Icon: UserPlus, desc: 'Calon seller, belum punya toko' },
                      ].map(({ id, label, Icon, desc }) => (
                        <div
                          key={id}
                          {...hitProps(id)}
                          className={`p-2 rounded-lg border border-[#D1DEE5] bg-white space-y-1 ${hi(id)}`}
                        >
                          <Icon className="w-4 h-4 text-[#00688E]" />
                          <div className="font-bold text-[11px]">{label}</div>
                          <div className="text-[9px] text-[#5C7685] leading-snug">{desc}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="p-3 space-y-2">
                    <div
                      {...hitProps('new-chat-search-input')}
                      className={`h-7 px-2 rounded border border-[#00688E] bg-[#F9FCFD] flex items-center gap-1 text-[10.5px] ${hi(
                        'new-chat-search-input'
                      )}`}
                    >
                      <Search className="w-3 h-3 text-[#809AA8]" />
                      <span>{s.query || <span className="text-[#809AA8]">Cari nama atau nomor...</span>}</span>
                    </div>
                    <div className="rounded border border-[#D1DEE5] divide-y divide-[#E8EFF3]">
                      {s.query ? (
                        <>
                          <div
                            {...hitProps('new-chat-result')}
                            className={`px-2 py-1.5 flex items-center justify-between gap-1 ${hi('new-chat-result')}`}
                          >
                            <div>
                              <div className="font-semibold text-[10.5px]">
                                Bu Sari <span className="font-normal text-[#5C7685]">· Kuliner</span>
                              </div>
                              <div className="font-mono text-[9.5px] text-[#5C7685]">+62 812-7788-1234</div>
                            </div>
                            <span className="px-1 py-0.5 rounded border bg-[#ECF6FA] border-[#A7D6E7] text-[#00688E] text-[8.5px] font-semibold">
                              Sudah Dihubungi
                            </span>
                          </div>
                          <div className="px-2 py-1.5">
                            <div className="font-semibold text-[10.5px]">
                              Sarah Wijaya <span className="font-normal text-[#5C7685]">· Fashion</span>
                            </div>
                            <div className="font-mono text-[9.5px] text-[#5C7685]">+62 857-1100-2233</div>
                          </div>
                        </>
                      ) : (
                        <div className="py-4 text-center text-[9.5px] text-[#809AA8]">
                          Ketik minimal 3 huruf atau angka untuk mencari.
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {s.modal === 'ticket' && (
            <div className="absolute inset-0 bg-black/30 flex items-center justify-center p-4">
              <div className="w-full max-w-[300px] rounded-xl bg-white border border-[#B0C4CF] shadow-xl p-3.5 space-y-2">
                <div className="font-bold text-[12px]">Buat Tiket Eskalasi Manual</div>
                <div
                  {...hitProps('ticket-modal-form')}
                  className={`space-y-1.5 p-2 rounded bg-[#F4F8FA] border border-[#D1DEE5] ${hi(
                    'ticket-modal-form'
                  )}`}
                >
                  <div className="text-[10px] font-semibold text-[#00688E]">
                    Kategori: Kendala Teknis
                  </div>
                  <div className="text-[10px] text-[#0F232E]">
                    Judul: Gagal simpan produk setelah upload foto
                  </div>
                  <div className="text-[9.5px] text-[#0D6945] font-semibold">
                    ☑ Lampirkan 3 screenshot terakhir seller (24 jam)
                  </div>
                </div>
                <div
                  {...hitProps('ticket-modal-submit')}
                  className={`h-7 rounded bg-[#00688E] text-white font-semibold flex items-center justify-center ${hi(
                    'ticket-modal-submit'
                  )}`}
                >
                  {s.ticketCreated ? '✓ Tiket ISS-0012 Dibuat!' : 'Buat Tiket'}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SCENE 4: TIKET ESKALASI & MEMORI KASUS (/issues) */}
      {step.scene === 'issues' && (
        <div className="p-4 space-y-3 min-h-[370px] sm:min-h-[410px] relative">
          <div className="font-bold text-[13px] flex items-center gap-1.5">
            <LifeBuoy className="w-4 h-4 text-[#00688E]" />
            <span>Tiket Eskalasi &amp; Memori Kasus</span>
          </div>

          <div
            {...hitProps('issues-kpi-cards')}
            className={`grid grid-cols-4 gap-2 ${hi('issues-kpi-cards')}`}
          >
            {[
              { label: 'Terbuka', val: '2', cls: 'text-[#9E1F23]' },
              { label: 'Diproses', val: '1', cls: 'text-[#8F5A05]' },
              { label: 'Selesai', val: '8', cls: 'text-[#0D6945]' },
              { label: 'CaseMemory', val: '6', cls: 'text-[#00688E]' },
            ].map((k) => (
              <div key={k.label} className="rounded-lg bg-white border border-[#D1DEE5] p-2.5">
                <div className="text-[9.5px] text-[#5C7685]">{k.label}</div>
                <div className={`text-[16px] font-bold ${k.cls}`}>{k.val}</div>
              </div>
            ))}
          </div>

          <div className="rounded-lg bg-white border border-[#D1DEE5] overflow-hidden">
            <div className="px-3 py-2 bg-[#F4F8FA] border-b border-[#D1DEE5] font-bold text-[10px] text-[#5C7685] grid grid-cols-[75px_1fr_80px_70px]">
              <span>Kode</span>
              <span>Kendala &amp; Merchant</span>
              <span>Status</span>
              <span>Aksi</span>
            </div>
            <div className="px-3 py-2.5 grid grid-cols-[75px_1fr_80px_70px] items-center">
              <span className="font-mono font-bold text-[#00688E]">ISS-0012</span>
              <div>
                <div className="font-semibold">Gagal upload foto produk HEIC</div>
                <div className="text-[9.5px] text-[#5C7685]">Butik Melati · +62 857-xxxx</div>
              </div>
              <span className="px-2 py-0.5 rounded bg-[#FDECEC] text-[#9E1F23] font-bold text-[9.5px] w-fit">
                OPEN
              </span>
              <div
                {...hitProps('issues-row-action')}
                className={`h-6 px-2 rounded bg-[#ECF6FA] border border-[#A7D6E7] text-[#00688E] font-semibold flex items-center justify-center ${hi(
                  'issues-row-action'
                )}`}
              >
                Kelola
              </div>
            </div>
          </div>

          {s.modalOpen && (
            <div className="absolute inset-0 bg-black/30 flex items-center justify-center p-4">
              <div className="w-full max-w-[330px] rounded-xl bg-white border border-[#B0C4CF] shadow-xl p-4 space-y-2.5">
                <div className="font-bold text-[12px]">Kelola Tiket ISS-0012</div>
                <div
                  {...hitProps('issues-modal-status')}
                  className={`px-2.5 py-1.5 rounded bg-[#F4F8FA] border border-[#D1DEE5] font-semibold text-[10.5px] ${hi(
                    'issues-modal-status'
                  )}`}
                >
                  Status: {String(s.status || 'OPEN')}
                </div>
                <div
                  {...hitProps('issues-solution-input')}
                  className={`p-2 rounded bg-[#F9FCFD] border border-[#B0C4CF] text-[10px] ${hi(
                    'issues-solution-input'
                  )}`}
                >
                  Solusi Publik: Ubah format foto iPhone dari HEIC ke JPG/PNG (maks 2 MB) lalu
                  unggah ulang.
                </div>
                <div
                  {...hitProps('issues-promote-checkbox')}
                  className={`p-2 rounded border text-[10px] font-semibold ${
                    s.promoteMemory
                      ? 'bg-[#E7F8F1] border-[#A7E7CB] text-[#0D6945]'
                      : 'bg-[#F4F8FA] border-[#D1DEE5] text-[#435A68]'
                  } ${hi('issues-promote-checkbox')}`}
                >
                  {s.promoteMemory ? '☑' : '☐'} Simpan sebagai Memori Kasus (CaseMemory pgvector)
                </div>
                <div
                  {...hitProps('issues-save-btn')}
                  className={`h-7 rounded bg-[#00688E] text-white font-semibold flex items-center justify-center ${hi(
                    'issues-save-btn'
                  )}`}
                >
                  {s.saved ? '✓ Tersimpan & Follow-Up WA Terkirim!' : 'Simpan & Selesaikan'}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SCENE 5: MERCHANTS, TEMPLATES & BROADCAST */}
      {step.scene === 'broadcast-merchants' && (
        <div className="p-4 space-y-3 min-h-[370px] sm:min-h-[410px] relative">
          {s.view === 'merchants' ? (
            <>
              <div className="flex items-center justify-between">
                <div className="font-bold text-[13px] flex items-center gap-1.5">
                  <Store className="w-4 h-4 text-[#00688E]" />
                  <span>Database Merchant</span>
                </div>
                <div
                  {...hitProps('merchants-import-btn')}
                  className={`h-7 px-3 rounded bg-[#00688E] text-white font-semibold flex items-center ${hi(
                    'merchants-import-btn'
                  )}`}
                >
                  Import Excel / CSV
                </div>
              </div>
              <div className="flex items-center gap-2">
                <div className="flex-1 h-7 px-2 rounded border border-[#D1DEE5] bg-white text-[10px] text-[#809AA8] flex items-center gap-1">
                  <Search className="w-3 h-3" />
                  <span>Cari nama toko, nomor...</span>
                </div>
                <div
                  {...hitProps('merchants-type-select')}
                  className={`h-7 px-2 rounded border border-[#B0C4CF] bg-white text-[10px] font-semibold flex items-center ${hi(
                    'merchants-type-select'
                  )}`}
                >
                  Tipe: {s.typeView === 'UNKNOWN' ? 'Belum dikenal' : 'Merchant'} ▾
                </div>
              </div>
              {s.typeView === 'UNKNOWN' ? (
                <div className="rounded-lg bg-white border border-[#D1DEE5] divide-y divide-[#E8EFF3]">
                  {[
                    { nama: 'Pak Budi', hp: '+62 813-5566-7788' },
                    { nama: 'Rina (dari Sync WA)', hp: '+62 878-9900-1122' },
                  ].map((r, i) => (
                    <div key={r.nama} className="px-3 py-2.5 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-bold">{r.nama}</div>
                        <div className="font-mono text-[10px] text-[#5C7685]">{r.hp}</div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <div
                          {...(i === 0 ? hitProps('merchants-make-outreach') : {})}
                          className={`h-6 px-2 rounded border border-[#D1DEE5] bg-white text-[#435A68] font-semibold flex items-center ${
                            i === 0 ? hi('merchants-make-outreach') : ''
                          }`}
                        >
                          {i === 0 && s.classified ? '✓ Pindah ke Outreach' : 'Jadikan Outreach'}
                        </div>
                        <div
                          {...(i === 0 ? hitProps('merchants-make-merchant') : {})}
                          className={`h-6 px-2 rounded bg-[#ECF6FA] text-[#00688E] font-semibold flex items-center ${
                            i === 0 ? hi('merchants-make-merchant') : ''
                          }`}
                        >
                          Jadikan Merchant
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
              <div
                {...hitProps('merchants-table')}
                className={`rounded-lg bg-white border border-[#D1DEE5] divide-y divide-[#E8EFF3] ${hi(
                  'merchants-table'
                )}`}
              >
                {[
                  { toko: 'Warung Kopi Mantap', hp: '+62 812-3456-7890', status: 'Aktif WA' },
                  { toko: 'Batik Cantik Solo', hp: '+62 857-2516-8871', status: 'Aktif WA' },
                ].map((r, i) => (
                  <div key={r.toko} className="px-3 py-2.5 flex items-center justify-between">
                    <div>
                      <div className="font-bold">{r.toko}</div>
                      <div className="font-mono text-[10px] text-[#5C7685]">{r.hp}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-[#E7F8F1] text-[#0D6945] text-[9.5px] font-bold">
                        {r.status}
                      </span>
                      <div
                        {...(i === 0 ? hitProps('merchants-chat-action') : {})}
                        className={`h-6 px-2 rounded bg-[#ECF6FA] text-[#00688E] font-semibold flex items-center ${
                          i === 0 ? hi('merchants-chat-action') : ''
                        }`}
                      >
                        Chat
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              )}
            </>
          ) : s.view === 'outreach' ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <div className="font-bold text-[13px] flex items-center gap-1.5">
                  <UserPlus className="w-4 h-4 text-[#00688E]" />
                  <span>Database Outreach</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <div className="h-7 px-2.5 rounded border border-[#B0C4CF] bg-white text-[#0F232E] font-semibold flex items-center">
                    + Tambah
                  </div>
                  <div
                    {...hitProps('outreach-import-btn')}
                    className={`h-7 px-3 rounded bg-[#00688E] text-white font-semibold flex items-center ${hi(
                      'outreach-import-btn'
                    )}`}
                  >
                    Import CSV / Excel
                  </div>
                </div>
              </div>
              <div
                {...hitProps('outreach-filters')}
                className={`flex items-center gap-1.5 text-[10px] ${hi('outreach-filters')}`}
              >
                <div className="flex-1 h-7 px-2 rounded border border-[#D1DEE5] bg-white text-[#809AA8] flex items-center gap-1">
                  <Search className="w-3 h-3" />
                  <span>Cari nama, nomor...</span>
                </div>
                <div className="h-7 px-2 rounded border border-[#B0C4CF] bg-white font-semibold flex items-center">
                  Status: {s.statusFilter || 'Semua'} ▾
                </div>
                <div className="h-7 px-2 rounded border border-[#B0C4CF] bg-white font-semibold flex items-center">
                  Sumber: {s.sourceFilter || 'Semua'} ▾
                </div>
              </div>
              {s.selected && (
                <div className="px-3 py-1.5 rounded-lg bg-[#ECF6FA] border border-[#A7D6E7] flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#00688E]">3 kontak outreach dipilih</span>
                  <div className="flex items-center gap-1.5">
                    <div
                      {...hitProps('outreach-bulk-status')}
                      className={`h-6 px-2 rounded border border-[#B0C4CF] bg-white font-semibold flex items-center ${hi(
                        'outreach-bulk-status'
                      )}`}
                    >
                      Ubah Status... ▾
                    </div>
                    <div
                      {...hitProps('outreach-broadcast-btn')}
                      className={`h-6 px-2 rounded bg-[#00688E] text-white font-semibold flex items-center ${hi(
                        'outreach-broadcast-btn'
                      )}`}
                    >
                      Broadcast ke Terpilih
                    </div>
                  </div>
                </div>
              )}
              <div
                {...hitProps('outreach-table')}
                className={`rounded-lg bg-white border border-[#D1DEE5] divide-y divide-[#E8EFF3] ${hi('outreach-table')}`}
              >
                {[
                  { nama: 'Bu Sari', minat: 'Kuliner', hp: '+62 812-7788-1234', status: 'Baru', cls: 'bg-[#F4F8FA] text-[#435A68] border-[#D1DEE5]', src: 'Expo UMKM' },
                  { nama: 'Sarah Wijaya', minat: 'Fashion', hp: '+62 857-1100-2233', status: 'Tertarik', cls: 'bg-[#E7F8F1] text-[#0D6945] border-[#A7E7CB]', src: 'Expo UMKM' },
                  { nama: 'Pak Dodi', minat: 'Kerajinan', hp: '+62 821-3344-5566', status: 'Sudah Dihubungi', cls: 'bg-[#ECF6FA] text-[#00688E] border-[#A7D6E7]', src: 'Referral' },
                ].map((r, i) => (
                  <div key={r.nama} className="px-3 py-2 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-[11px]">{s.selected ? '☑' : '☐'}</span>
                      <div className="min-w-0">
                        <div className="font-bold truncate">
                          {r.nama} <span className="font-normal text-[#5C7685]">· {r.minat}</span>
                        </div>
                        <div className="font-mono text-[10px] text-[#5C7685]">{r.hp}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className={`px-1.5 py-0.5 rounded border text-[9.5px] font-semibold ${r.cls}`}>{r.status}</span>
                      <span className="text-[9.5px] text-[#5C7685] hidden sm:inline">{r.src}</span>
                      <div
                        {...(i === 1 ? hitProps('outreach-convert-btn') : {})}
                        className={`h-6 px-2 rounded bg-[#ECF6FA] text-[#00688E] font-semibold flex items-center ${
                          i === 1 ? hi('outreach-convert-btn') : ''
                        }`}
                      >
                        Jadikan Merchant
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              {s.convertOpen && (
                <div className="absolute inset-0 bg-black/30 flex items-center justify-center p-4">
                  <div className="w-full max-w-[270px] rounded-xl bg-white border border-[#B0C4CF] shadow-xl p-3.5 space-y-2">
                    <div className="font-bold text-[12px]">Jadikan Merchant</div>
                    <div className="text-[10px] text-[#5C7685]">Sarah Wijaya sudah daftar di Lapaq.</div>
                    <div className="h-7 px-2 rounded border border-[#00688E] bg-[#F9FCFD] flex items-center text-[10.5px]">
                      Nama Toko: Sarah Butik
                    </div>
                    <div
                      {...hitProps('convert-save-btn')}
                      className={`h-7 rounded bg-[#00688E] text-white font-semibold flex items-center justify-center ${hi(
                        'convert-save-btn'
                      )}`}
                    >
                      Simpan sebagai Merchant
                    </div>
                  </div>
                </div>
              )}
              {s.importOpen && (
                <div className="absolute inset-0 bg-black/30 flex items-center justify-center p-4">
                  <div className="w-full max-w-[290px] rounded-xl bg-white border border-[#B0C4CF] shadow-xl p-3.5 space-y-2">
                    <div className="font-bold text-[12px]">Import Database Outreach (CSV / Excel)</div>
                    <div className="p-2 rounded bg-[#F4F8FA] border border-[#D1DEE5] text-[9.5px] font-mono">
                      Nama, Nomor HP, Minat, Sumber, Tag, Catatan
                    </div>
                    <div className="h-7 px-2 rounded border border-[#00688E] bg-[#F9FCFD] flex items-center text-[10.5px]">
                      Sumber Outreach: Expo UMKM Des 2026
                    </div>
                    <div
                      {...hitProps('outreach-import-submit')}
                      className={`h-7 rounded bg-[#00688E] text-white font-semibold flex items-center justify-center ${hi(
                        'outreach-import-submit'
                      )}`}
                    >
                      Import Kontak
                    </div>
                  </div>
                </div>
              )}
            </>
          ) : s.view === 'templates' ? (
            <>
              <div className="flex items-center justify-between">
                <div className="font-bold text-[13px]">Template Pesan</div>
                <div
                  {...hitProps('templates-add-btn')}
                  className={`h-7 px-3 rounded bg-[#00688E] text-white font-semibold flex items-center ${hi(
                    'templates-add-btn'
                  )}`}
                >
                  + Buat Template
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="p-3 rounded-lg bg-white border border-[#D1DEE5]">
                  <span className="font-mono font-bold text-[#00688E]">/salam</span>
                  <div className="font-semibold mt-1">Sapaan Awal Merchant</div>
                </div>
                <div className="p-3 rounded-lg bg-white border border-[#D1DEE5]">
                  <span className="font-mono font-bold text-[#00688E]">/onboarding</span>
                  <div className="font-semibold mt-1">Bantuan Setup Produk</div>
                </div>
              </div>
              {s.modalOpen && (
                <div className="absolute inset-0 bg-black/30 flex items-center justify-center p-4">
                  <div className="w-full max-w-[310px] rounded-xl bg-white border border-[#B0C4CF] shadow-xl p-4 space-y-2.5">
                    <div className="font-bold text-[12px]">Buat Template Pesan</div>
                    <div
                      {...hitProps('templates-vars-bar')}
                      className={`flex gap-1.5 text-[10px] font-mono ${hi('templates-vars-bar')}`}
                    >
                      <span className="px-2 py-0.5 rounded bg-[#ECF6FA] text-[#00688E]">{'{nama}'}</span>
                      <span className="px-2 py-0.5 rounded bg-[#ECF6FA] text-[#00688E]">
                        {'{nama_toko}'}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-[#ECF6FA] text-[#00688E]">
                        {'{kategori}'}
                      </span>
                    </div>
                    <div className="p-2 rounded bg-[#F9FCFD] border border-[#D1DEE5] text-[10px]">
                      Halo Kak {'{nama}'}, apakah ada kendala setup toko {'{nama_toko}'}?
                    </div>
                    <div
                      {...hitProps('templates-save-btn')}
                      className={`h-7 rounded bg-[#00688E] text-white font-semibold flex items-center justify-center ${hi(
                        'templates-save-btn'
                      )}`}
                    >
                      {s.saved ? '✓ Template Tersimpan!' : 'Simpan Template'}
                    </div>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="grid grid-cols-[1.25fr_1fr] gap-3">
              <div className="bg-white border border-[#D1DEE5] rounded-lg p-3 space-y-2">
                <div className="font-bold text-[12px]">Buat Campaign Baru</div>
                {s.view === 'broadcast-manual' ? (
                  <>
                    <div
                      {...hitProps('broadcast-audience-tabs')}
                      className={`flex gap-1 p-0.5 bg-[#F4F8FA] border border-[#E8EFF3] rounded text-[10px] font-semibold ${hi(
                        'broadcast-audience-tabs'
                      )}`}
                    >
                      {['Merchant', 'Outreach'].map((t) => {
                        const active = (s.audience === 'LEAD' ? 'Outreach' : 'Merchant') === t;
                        return (
                          <span
                            key={t}
                            className={`flex-1 h-6 rounded flex items-center justify-center ${
                              active ? 'bg-white text-[#0F232E] shadow-sm border border-[#D1DEE5]' : 'text-[#5C7685]'
                            }`}
                          >
                            {t}
                          </span>
                        );
                      })}
                    </div>
                    <div
                      {...hitProps('broadcast-name-input')}
                      className={`h-7 px-2.5 rounded border border-[#B0C4CF] bg-[#F9FCFD] flex items-center text-[10px] font-semibold text-[#0F232E] ${hi(
                        'broadcast-name-input'
                      )}`}
                    >
                      {s.nameFilled
                        ? s.audience === 'LEAD'
                          ? 'Ajakan Buka Toko Online'
                          : 'Promo Merchant Kuliner Nov'
                        : 'Nama Campaign...'}
                    </div>

                    <div
                      {...hitProps('broadcast-category-filter')}
                      className={`grid grid-cols-2 gap-1.5 text-[9.5px] ${hi(
                        'broadcast-category-filter'
                      )}`}
                    >
                      {s.audience === 'LEAD' ? (
                        <>
                          <div className="px-2 py-1 rounded border border-[#D1DEE5] bg-[#F4F8FA] font-semibold">
                            Status: {s.filtered ? 'Baru' : 'Kecuali Tidak Lanjut'}
                          </div>
                          <div className="px-2 py-1 rounded border border-[#D1DEE5] bg-[#F4F8FA] font-semibold">
                            Sumber: {s.filtered ? 'Expo UMKM' : 'Semua'}
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="px-2 py-1 rounded border border-[#D1DEE5] bg-[#F4F8FA] font-semibold">
                            Kategori: {s.filtered ? 'Kuliner' : 'Semua'}
                          </div>
                          <div className="px-2 py-1 rounded border border-[#D1DEE5] bg-[#F4F8FA] font-semibold">
                            WA: Hanya Aktif WA
                          </div>
                        </>
                      )}
                    </div>

                    <div
                      {...hitProps('broadcast-recipients')}
                      className={`p-2 rounded border border-[#D1DEE5] bg-[#FAFDFE] text-[10px] ${hi(
                        'broadcast-recipients'
                      )}`}
                    >
                      {s.picked
                        ? s.audience === 'LEAD'
                          ? '☑ 3 kontak outreach terpilih (dari Database Outreach)'
                          : '☑ 8 seller terpilih (+ 1 nomor manual 0812xxx)'
                        : s.audience === 'LEAD'
                        ? 'Pilih kontak outreach...'
                        : 'Pilih seller / tambah nomor manual...'}
                    </div>

                    <div
                      {...hitProps('broadcast-message-box')}
                      className={`p-2 rounded border border-[#D1DEE5] bg-[#F9FCFD] text-[9.5px] text-[#2D4452] ${hi(
                        'broadcast-message-box'
                      )}`}
                    >
                      {s.drafted
                        ? s.audience === 'LEAD'
                          ? 'Halo Kak {nama}, usaha {minat}-nya bisa punya toko online gratis di Lapaq!'
                          : 'Halo Kak {nama} dari {nama_toko}, ada promo fitur baru di Lapaq!'
                        : 'Pilih Template atau tulis pesan manual...'}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="p-2 rounded-lg bg-[#ECF6FA] border border-[#A7D6E7] flex items-center justify-between gap-2">
                      <div className="text-[10px] font-semibold text-[#0F232E] flex items-center gap-1">
                        <Sparkles className="w-3 h-3 text-[#00688E]" />
                        <span>Merchant Pasif (0 Produk)</span>
                      </div>
                      <div
                        {...hitProps('broadcast-pull-passive')}
                        className={`px-2 py-1 rounded bg-white border border-[#00688E] text-[#00688E] font-bold text-[9.5px] shrink-0 ${hi(
                          'broadcast-pull-passive'
                        )}`}
                      >
                        Tarik Merchant Pasif
                      </div>
                    </div>

                    <div
                      {...hitProps('broadcast-recipients')}
                      className={`p-2 rounded border border-[#D1DEE5] bg-[#FAFDFE] text-[10px] ${hi(
                        'broadcast-recipients'
                      )}`}
                    >
                      {s.passivePulled
                        ? '☑ 12 merchant pasif dipilih otomatis'
                        : '0 penerima dipilih — klik Tarik Merchant Pasif'}
                    </div>

                    <div
                      {...hitProps('broadcast-ai-followup')}
                      className={`p-2 rounded border text-[10px] ${
                        s.aiFollowup
                          ? 'bg-[#E7F8F1] border-[#A7E7CB] text-[#0D6945]'
                          : 'bg-[#F4F8FA] border-[#D1DEE5] text-[#435A68]'
                      } ${hi('broadcast-ai-followup')}`}
                    >
                      <div className="font-bold">
                        {s.aiFollowup ? '☑' : '☐'} Aktifkan AI Follow-Up (Rani)
                      </div>
                      {s.aiFollowup && (
                        <div className="text-[9.5px] mt-0.5">
                          Goal: Bantu seller setup produk pertama &amp; kurir toko
                        </div>
                      )}
                    </div>
                  </>
                )}

                <div
                  {...hitProps('broadcast-start-btn')}
                  className={`h-7 rounded bg-[#00688E] text-white font-semibold flex items-center justify-center ${hi(
                    'broadcast-start-btn'
                  )}`}
                >
                  Mulai Broadcast (Jeda Aman 10–20d)
                </div>
              </div>

              <div className="bg-white border border-[#D1DEE5] rounded-lg p-3 space-y-2.5">
                <div className="font-bold text-[12px]">Antrean Pengiriman</div>
                <div
                  {...hitProps('broadcast-queue-card')}
                  className={`grid grid-cols-3 gap-1.5 text-center ${hi('broadcast-queue-card')}`}
                >
                  <div className="p-1.5 rounded bg-[#E7F8F1] text-[#0D6945]">
                    <div className="font-bold text-[13px]">{s.running ? '7' : '0'}</div>
                    <div className="text-[9px]">Terkirim</div>
                  </div>
                  <div className="p-1.5 rounded bg-[#FEF5E4] text-[#8F5A05]">
                    <div className="font-bold text-[13px]">{s.running ? '5' : '0'}</div>
                    <div className="text-[9px]">Antre</div>
                  </div>
                  <div className="p-1.5 rounded bg-[#FDECEC] text-[#9E1F23]">
                    <div className="font-bold text-[13px]">0</div>
                    <div className="text-[9px]">Gagal</div>
                  </div>
                </div>

                <div className="flex gap-1.5">
                  <div
                    {...hitProps('broadcast-pause-btn')}
                    className={`flex-1 h-7 rounded border border-[#B0C4CF] bg-[#F4F8FA] font-semibold flex items-center justify-center ${hi(
                      'broadcast-pause-btn'
                    )}`}
                  >
                    {s.paused ? 'Lanjutkan' : 'Jeda'}
                  </div>
                  <div
                    {...hitProps('broadcast-export-btn')}
                    className={`flex-1 h-7 rounded bg-[#ECF6FA] border border-[#A7D6E7] text-[#00688E] font-semibold flex items-center justify-center ${hi(
                      'broadcast-export-btn'
                    )}`}
                  >
                    {s.exported ? '✓ CSV' : 'Export CSV'}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SCENE 6: OVERVIEW, USERS & LOGS */}
      {step.scene === 'admin-overview' && (
        <div className="p-4 space-y-3 min-h-[370px] sm:min-h-[410px]">
          {s.view === 'users' ? (
            <>
              <div className="flex items-center justify-between">
                <div className="font-bold text-[13px] flex items-center gap-1.5">
                  <Users className="w-4 h-4 text-[#00688E]" />
                  <span>Manajemen Tim</span>
                </div>
                <div
                  {...hitProps('users-add-btn')}
                  className={`h-7 px-3 rounded bg-[#00688E] text-white font-semibold flex items-center ${hi(
                    'users-add-btn'
                  )}`}
                >
                  + Tambah Anggota
                </div>
              </div>
              <div className="rounded-lg bg-white border border-[#D1DEE5] divide-y divide-[#E8EFF3]">
                <div className="px-3 py-2.5 flex items-center justify-between">
                  <div>
                    <div className="font-bold">Dina Maharani</div>
                    <div className="text-[10px] text-[#5C7685]">@dina.cs · OPERATOR</div>
                  </div>
                  <div
                    {...hitProps('users-toggle-btn')}
                    className={`px-2.5 py-1 rounded border text-[10px] font-semibold ${
                      s.toggled
                        ? 'bg-[#E7F8F1] border-[#A7E7CB] text-[#0D6945]'
                        : 'bg-[#F4F8FA] border-[#D1DEE5] text-[#435A68]'
                    } ${hi('users-toggle-btn')}`}
                  >
                    {s.toggled ? 'Aktif Kembali' : 'Nonaktifkan'}
                  </div>
                </div>
              </div>
            </>
          ) : s.view === 'logs' ? (
            <>
              <div className="font-bold text-[13px]">Log Aktivitas &amp; Audit Keamanan</div>
              <div
                {...hitProps('logs-list')}
                className={`rounded-lg bg-white border border-[#D1DEE5] divide-y divide-[#E8EFF3] ${hi(
                  'logs-list'
                )}`}
              >
                <div className="px-3 py-2 flex items-center justify-between">
                  <span className="font-semibold text-[#0D6945]">AGENT · Auto-fallback selesai</span>
                  <span className="font-mono text-[9.5px] text-[#809AA8]">09:14 WIB</span>
                </div>
                <div className="px-3 py-2 flex items-center justify-between">
                  <span className="font-semibold text-[#8F5A05]">
                    SECURITY_WARNING · Prompt injection diblokir
                  </span>
                  <span className="font-mono text-[9.5px] text-[#809AA8]">09:08 WIB</span>
                </div>
              </div>
            </>
          ) : (
            <div className="rounded-xl bg-white border border-[#D1DEE5] overflow-hidden">
              <div className="px-4 py-2.5 border-b border-[#D1DEE5] flex items-center justify-between">
                <span className="font-bold text-[12.5px]">Kapasitas Agent</span>
                <span className="text-[10px] text-[#5C7685]">Pembaruan otomatis 5 dtk</span>
              </div>
              <div
                {...hitProps('capacity-slots')}
                className={`grid grid-cols-4 gap-px bg-[#D1DEE5] ${hi('capacity-slots')}`}
              >
                <div className="bg-white p-3">
                  <div className="text-[9.5px] text-[#5C7685]">Slot AI terpakai</div>
                  <div className="text-[16px] font-bold">0 / 3</div>
                </div>
                <div className="bg-white p-3">
                  <div className="text-[9.5px] text-[#5C7685]">Sedang antre</div>
                  <div className="text-[16px] font-bold">0</div>
                </div>
                <div className="bg-white p-3">
                  <div className="text-[9.5px] text-[#5C7685]">Waktu tunggu</div>
                  <div className="text-[14px] font-bold">0,4 / 1,2 dtk</div>
                </div>
                <div className="bg-white p-3">
                  <div className="text-[9.5px] text-[#5C7685]">Durasi proses</div>
                  <div className="text-[14px] font-bold">1,6 / 3,1 dtk</div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3 p-3.5 border-t border-[#D1DEE5]">
                <div
                  {...hitProps('capacity-gemini')}
                  className={`p-2.5 rounded-lg bg-[#F4F8FA] border border-[#D1DEE5] space-y-1 ${hi(
                    'capacity-gemini'
                  )}`}
                >
                  <div className="font-bold text-[11px]">Gemini · 24 jam terakhir</div>
                  <div className="text-[10px] text-[#5C7685]">
                    0 kena batas (429) · 1 percobaan model cadangan
                  </div>
                </div>
                <div
                  {...hitProps('capacity-handoffs')}
                  className={`p-2.5 rounded-lg bg-[#FEF9EC] border border-[#F5D996] space-y-1 ${hi(
                    'capacity-handoffs'
                  )}`}
                >
                  <div className="font-bold text-[11px] text-[#7A4D04]">Perlu Bantuan Admin</div>
                  <div className="text-[10px] text-[#8F5A05]">
                    Kopi Nusantara &rarr; Buka di Inbox
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Synthetic Animated Pointer Cursor anchored directly to measured target bounding box (kept mounted so transform always glides smoothly) */}
      <div
        aria-hidden="true"
        className="tutorial-cursor pointer-events-none absolute top-0 left-0 z-20"
        style={{
          opacity: cursorPx ? 1 : 0,
          transform: cursorPx
            ? `translate3d(${cursorPx.x - 5}px, ${cursorPx.y - 3}px, 0)`
            : 'translate3d(0px, 0px, 0)',
        }}
      >
        <div className="relative">
          <span className="tutorial-cursor-ring absolute -top-2 -left-2 w-7 h-7 rounded-full border-2 border-[#00688E]/75" />
          <svg
            width="22"
            height="22"
            viewBox="0 0 24 24"
            fill="#0F232E"
            stroke="#FFFFFF"
            strokeWidth="1.8"
            className="drop-shadow-md"
          >
            <path d="M5 3l14 9-6.5 1.8L9.8 20 5 3z" />
          </svg>
        </div>
      </div>

      {/* Subtle interactive hint */}
      {canAdvance && (
        <div className="absolute bottom-2 right-2.5 z-10 px-2 py-0.5 rounded bg-[#0F232E]/80 text-white text-[10px] font-medium">
          <Check className="w-3 h-3 inline mr-1 text-[#4ADE80]" />
          Klik area yang disorot untuk lanjut
        </div>
      )}
    </div>
  );
}
