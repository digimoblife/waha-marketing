'use client';

import React, { useState, useRef, useEffect, useMemo } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  BookOpen,
  Bot,
  Clock,
  Compass,
  Megaphone,
  Search,
  Sparkles,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { guideBooksFor, type DocTabId, type GuideSection } from '@/lib/docs-content';
import { useWorkspace } from '@/components/WorkspaceContext';
import {
  FlowDiagramStrip,
  GuideAccordionList,
  GuideCallout,
  InteractiveStepper,
  WhatsAppSimulationCard,
} from '@/components/docs/GuideInteractiveWidgets';

const TAB_ICONS: Record<DocTabId, React.ComponentType<{ className?: string }>> = {
  'agentic-overview': Bot,
  'agentic-tools': Wrench,
  'waha-user-guide': Compass,
  'outreach-guide': Megaphone,
};

function sectionMatchesQuery(section: GuideSection, q: string): boolean {
  if (!q) return true;
  const hay = [
    section.badge,
    section.title,
    section.lead,
    ...section.keywords,
    ...(section.highlights || []).flatMap((h) => [h.title, h.desc]),
    ...(section.steps || []).flatMap((s) => [s.title, s.summary, s.detail, s.tip || '']),
    ...(section.accordions || []).flatMap((a) => [a.question, a.answer, a.example || '']),
    section.callout?.title || '',
    section.callout?.body || '',
    section.simulation?.title || '',
    section.simulation?.takeaway || '',
  ]
    .join(' ')
    .toLowerCase();
  return hay.includes(q);
}

export default function PanduanPage() {
  // Hanya buku & bagian untuk workspace yang sedang dibuka; menu khusus Admin disembunyikan dari operator.
  const { activeWorkspace, currentUser } = useWorkspace();
  const isAdmin = currentUser?.role === 'ADMIN';
  const GUIDE_BOOKS = useMemo(() => guideBooksFor(activeWorkspace, isAdmin), [activeWorkspace, isAdmin]);
  const [activeBookId, setActiveBookId] = useState<DocTabId>(GUIDE_BOOKS[0]?.id || 'agentic-overview');
  useEffect(() => {
    if (GUIDE_BOOKS.length && !GUIDE_BOOKS.some((b) => b.id === activeBookId)) setActiveBookId(GUIDE_BOOKS[0].id);
  }, [GUIDE_BOOKS, activeBookId]);
  const [searchQuery, setSearchQuery] = useState('');
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const panelRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // Sync tab selection when browser native Find-in-Page matches inside hidden="until-found" panel
  useEffect(() => {
    const cleanups: Array<() => void> = [];
    for (const book of GUIDE_BOOKS) {
      const panel = panelRefs.current[book.id];
      if (!panel) continue;
      const onBeforeMatch = () => setActiveBookId(book.id);
      panel.addEventListener('beforematch', onBeforeMatch);
      cleanups.push(() => panel.removeEventListener('beforematch', onBeforeMatch));
    }
    return () => cleanups.forEach((fn) => fn());
  }, [GUIDE_BOOKS]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const searchHits = useMemo(() => {
    if (!normalizedQuery) return [];
    const results: Array<{ bookId: DocTabId; bookLabel: string; section: GuideSection }> = [];
    for (const book of GUIDE_BOOKS) {
      for (const section of book.sections) {
        if (sectionMatchesQuery(section, normalizedQuery)) {
          results.push({ bookId: book.id, bookLabel: book.shortLabel, section });
        }
      }
    }
    return results;
  }, [GUIDE_BOOKS, normalizedQuery]);

  const selectBook = (bookId: DocTabId, focusTab = false) => {
    setActiveBookId(bookId);
    const tabEl = tabRefs.current[bookId];
    if (tabEl) {
      tabEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      if (focusTab) tabEl.focus();
    }
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const ids = GUIDE_BOOKS.map((b) => b.id);
    const currentIdx = ids.indexOf(activeBookId);
    let nextIdx = -1;
    if (e.key === 'ArrowRight') nextIdx = (currentIdx + 1) % ids.length;
    else if (e.key === 'ArrowLeft') nextIdx = (currentIdx - 1 + ids.length) % ids.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = ids.length - 1;

    if (nextIdx !== -1) {
      e.preventDefault();
      selectBook(ids[nextIdx], true);
    }
  };

  const jumpToSection = (bookId: DocTabId, sectionId: string) => {
    setActiveBookId(bookId);
    setTimeout(() => {
      document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 40);
  };

  const activeBook = GUIDE_BOOKS.find((b) => b.id === activeBookId) || GUIDE_BOOKS[0];

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-y-auto bg-[#F4F8FA]">
      {/* Page Header */}
      <header className="bg-white border-b border-[#D1DEE5] px-4 md:px-7 pt-5 pb-0 shrink-0">
        <div className="max-w-[1160px] mx-auto space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#ECF6FA] border border-[#A7D6E7] text-[#00688E] text-[11px] font-bold mb-1.5">
                <BookOpen className="w-3 h-3" />
                <span>
                  {activeWorkspace === 'OUTREACH'
                    ? 'Pusat Panduan Workspace Outreach'
                    : 'Pusat Panduan Interaktif WAHA & Agentic CS'}
                </span>
              </div>
              <h1 className="text-[19px] font-bold text-[#0F232E] tracking-tight">
                Panduan &amp; Dokumentasi Pengguna
              </h1>
              <p className="text-[12.5px] text-[#5C7685] mt-0.5">
                {activeWorkspace === 'OUTREACH'
                  ? 'Alur kerja tim Outreach: Database Outreach, broadcast lewat nomor Outreach, membalas calon seller, dan Funnel.'
                  : 'Pelajari cara kerja Agentic CS Lapaq, 5 tools otomatisnya, serta panduan langkah demi langkah seluruh fitur dashboard.'}
              </p>
            </div>

            {/* Instant Search across all 3 books */}
            <div className="relative w-full lg:w-[340px] shrink-0">
              <Search className="w-4 h-4 text-[#809AA8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  activeWorkspace === 'OUTREACH'
                    ? 'Cari topik: broadcast, kuota, funnel, skrip...'
                    : 'Cari topik: pgvector, Zero-Secret, Tiket, Broadcast...'
                }
                aria-label="Cari di semua panduan"
                className="w-full h-9 pl-9 pr-8 rounded-lg border border-[#B0C4CF] bg-[#F9FCFD] text-[12.5px] text-[#0F232E] placeholder-[#809AA8] focus:outline-none focus:bg-white focus:border-[#00688E]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Hapus pencarian"
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-5 h-5 rounded hover:bg-[#E8EFF3] inline-flex items-center justify-center text-[#5C7685] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Accessible Single-Row Tablist for the 3 Documents */}
          <div
            role="tablist"
            aria-label="Pilih dokumen panduan"
            onKeyDown={handleTabKeyDown}
            className="guide-tablist gap-1 -mb-px"
          >
            {GUIDE_BOOKS.map((book) => {
              const Icon = TAB_ICONS[book.id];
              const isSelected = book.id === activeBookId;
              return (
                <button
                  key={book.id}
                  ref={(el) => {
                    tabRefs.current[book.id] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`tab-${book.id}`}
                  aria-selected={isSelected}
                  tabIndex={isSelected ? 0 : -1}
                  onClick={() => selectBook(book.id)}
                  className={`px-4 py-2.5 text-[13px] font-semibold inline-flex items-center gap-2 transition cursor-pointer ${
                    isSelected
                      ? 'text-[#00688E]'
                      : 'text-[#5C7685] hover:text-[#0F232E]'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{book.shortLabel}</span>
                </button>
              );
            })}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <div className="p-4 md:p-7 max-w-[1160px] w-full mx-auto space-y-5">
        {/* Cross-Book Instant Search Results Banner */}
        {normalizedQuery && (
          <section
            aria-label="Hasil pencarian panduan"
            className="rounded-xl border border-[#A7D6E7] bg-white p-4 shadow-[0_1px_2px_rgba(17,24,39,0.04)] space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-bold text-[#0F232E]">
                Ditemukan {searchHits.length} bagian cocok untuk &ldquo;{searchQuery.trim()}&rdquo;
              </span>
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="text-[#00688E] font-semibold hover:underline cursor-pointer"
              >
                Reset pencarian
              </button>
            </div>
            {searchHits.length === 0 ? (
              <p className="text-xs text-[#5C7685]">
                Belum ada bagian yang cocok. Coba kata kunci lain seperti{' '}
                <button
                  type="button"
                  onClick={() => setSearchQuery('pgvector')}
                  className="text-[#00688E] font-semibold hover:underline cursor-pointer"
                >
                  pgvector
                </button>
                ,{' '}
                <button
                  type="button"
                  onClick={() => setSearchQuery('Tiket')}
                  className="text-[#00688E] font-semibold hover:underline cursor-pointer"
                >
                  Tiket
                </button>
                , atau{' '}
                <button
                  type="button"
                  onClick={() => setSearchQuery('Broadcast')}
                  className="text-[#00688E] font-semibold hover:underline cursor-pointer"
                >
                  Broadcast
                </button>
                .
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {searchHits.map((hit) => (
                  <button
                    key={`${hit.bookId}-${hit.section.id}`}
                    type="button"
                    onClick={() => jumpToSection(hit.bookId, hit.section.id)}
                    className="text-left rounded-lg border border-[#D1DEE5] hover:border-[#00688E] hover:bg-[#ECF6FA]/50 p-2.5 transition cursor-pointer"
                  >
                    <div className="text-[10.5px] font-bold text-[#00688E]">
                      {hit.bookLabel} · {hit.section.badge}
                    </div>
                    <div className="text-[12.5px] font-semibold text-[#0F232E] mt-0.5">
                      {hit.section.title}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Tab Panels (hidden="until-found" keeps inactive panels searchable by Ctrl/Cmd+F without spacing leaks) */}
        <div className="grid">
          {GUIDE_BOOKS.map((book) => {
            const isSelected = book.id === activeBookId;
            return (
              <div
                key={book.id}
                ref={(el) => {
                  panelRefs.current[book.id] = el;
                }}
                role="tabpanel"
                aria-labelledby={`tab-${book.id}`}
                tabIndex={isSelected ? 0 : undefined}
                {...(!isSelected ? ({ hidden: 'until-found' } as any) : {})}
                className="col-start-1 row-start-1 min-w-0"
              >
                <div className="grid grid-cols-1 xl:grid-cols-[1fr_240px] gap-6 items-start">
                  {/* Left: Book Hero + Sections */}
                  <div className="space-y-5 min-w-0">
                    {/* Book Intro Banner */}
                    <div className="rounded-xl border border-[#C6DCE6] bg-gradient-to-br from-white to-[#ECF6FA] p-5 shadow-[0_1px_2px_rgba(17,24,39,0.04)]">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#435A68] mb-2">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-[#D1DEE5] font-semibold text-[#00688E]">
                          <Users className="w-3 h-3" />
                          {book.audience}
                        </span>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-[#D1DEE5] font-medium">
                          <Clock className="w-3 h-3" />
                          {book.readTime}
                        </span>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-[#D1DEE5] font-medium">
                          <Sparkles className="w-3 h-3 text-[#00688E]" />
                          {book.sections.length} topik interaktif
                        </span>
                      </div>
                      <h2 className="text-[17px] font-bold text-[#0F232E]">{book.title}</h2>
                      <p className="text-[13px] leading-relaxed text-[#35505F] mt-1">
                        {book.subtitle}
                      </p>
                    </div>

                    {/* Sections */}
                    {book.sections.map((section) => (
                      <article
                        key={section.id}
                        id={section.id}
                        className="scroll-mt-5 rounded-xl border border-[#D1DEE5] bg-white p-5 sm:p-6 shadow-[0_1px_2px_rgba(17,24,39,0.04)] space-y-4"
                      >
                        <div>
                          <span className="inline-block px-2 py-0.5 rounded bg-[#ECF6FA] border border-[#C6DCE6] text-[#00688E] text-[10.5px] font-bold mb-1.5">
                            {section.badge}
                          </span>
                          <h3 className="text-[15.5px] font-bold text-[#0F232E] tracking-tight">
                            {section.title}
                          </h3>
                          <p className="text-[13px] leading-relaxed text-[#435A68] mt-1">
                            {section.lead}
                          </p>
                        </div>

                        {section.highlights && section.highlights.length > 0 && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            {section.highlights.map((h) => (
                              <div
                                key={h.title}
                                className="rounded-lg border border-[#E2ECF1] bg-[#FAFDFE] p-3.5 space-y-1"
                              >
                                <div className="text-[12.5px] font-bold text-[#0F232E]">
                                  {h.title}
                                </div>
                                <p className="text-[12px] leading-relaxed text-[#435A68]">
                                  {h.desc}
                                </p>
                              </div>
                            ))}
                          </div>
                        )}

                        {section.flowNodes && section.flowNodes.length > 0 && (
                          <FlowDiagramStrip nodes={section.flowNodes} />
                        )}

                        {section.steps && section.steps.length > 0 && (
                          <InteractiveStepper steps={section.steps} />
                        )}

                        {section.comparison && (
                          <div className="overflow-x-auto rounded-lg border border-[#D1DEE5]">
                            <table className="w-full text-left border-collapse text-[12px]">
                              <thead>
                                <tr className="bg-[#F4F8FA] border-b border-[#D1DEE5] text-[#435A68]">
                                  {section.comparison.headers.map((head) => (
                                    <th key={head} className="px-3.5 py-2.5 font-bold">
                                      {head}
                                    </th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[#E8EFF3]">
                                {section.comparison.rows.map((row) => (
                                  <tr key={row.label} className="hover:bg-[#FAFDFE]">
                                    <td className="px-3.5 py-2.5 font-mono text-[11.5px] font-bold text-[#00688E] whitespace-nowrap align-top">
                                      {row.label}
                                    </td>
                                    <td className="px-3.5 py-2.5 text-[#0F232E] align-top">
                                      {row.colA}
                                    </td>
                                    <td className="px-3.5 py-2.5 text-[#435A68] leading-relaxed align-top">
                                      {row.colB}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}

                        {section.simulation && (
                          <WhatsAppSimulationCard sim={section.simulation} />
                        )}

                        {section.accordions && section.accordions.length > 0 && (
                          <GuideAccordionList items={section.accordions} />
                        )}

                        {section.callout && <GuideCallout callout={section.callout} />}

                        {section.quickLinks && section.quickLinks.length > 0 && (
                          <div className="pt-2 border-t border-[#E8EFF3] flex flex-wrap items-center gap-2">
                            {section.quickLinks.map((ql) => (
                              <Link
                                key={ql.href + ql.label}
                                href={ql.href}
                                className="h-8 px-3 rounded-md bg-[#F4F8FA] hover:bg-[#ECF6FA] border border-[#D1DEE5] hover:border-[#A7D6E7] text-[#00688E] text-xs font-semibold inline-flex items-center gap-1.5 transition"
                              >
                                <span>{ql.label}</span>
                                <ArrowRight className="w-3.5 h-3.5" />
                              </Link>
                            ))}
                          </div>
                        )}
                      </article>
                    ))}
                  </div>

                  {/* Right: Sticky On-Page Table of Contents */}
                  <aside className="hidden xl:block sticky top-5 space-y-3">
                    <div className="rounded-xl border border-[#D1DEE5] bg-white p-4 shadow-[0_1px_2px_rgba(17,24,39,0.04)]">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-[#5C7685] mb-2.5">
                        Daftar Isi — {activeBook.shortLabel}
                      </div>
                      <nav aria-label="Daftar isi bab" className="space-y-1">
                        {book.sections.map((sec, idx) => (
                          <a
                            key={sec.id}
                            href={`#${sec.id}`}
                            className="block px-2.5 py-1.5 rounded-md text-[12px] text-[#435A68] hover:bg-[#ECF6FA] hover:text-[#00688E] transition leading-snug"
                          >
                            <span className="font-mono text-[11px] text-[#809AA8] mr-1.5">
                              {idx + 1}.
                            </span>
                            <span>{sec.title}</span>
                          </a>
                        ))}
                      </nav>
                    </div>

                    <div className="rounded-xl border border-[#C6DCE6] bg-[#ECF6FA] p-4 space-y-2 text-[12px] text-[#0F3B4D]">
                      <div className="font-bold text-[#00688E]">Pintasan Cepat</div>
                      <p className="text-[11.5px] leading-relaxed text-[#35505F]">
                        Tekan <kbd className="px-1.5 py-0.5 rounded bg-white border border-[#B0C4CF] font-mono text-[10.5px]">⌘K</kbd> kapan saja untuk meloncat ke halaman mana pun atau mencari merchant.
                      </p>
                      <div className="flex flex-col gap-1.5 pt-1">
                        <Link
                          href="/inbox"
                          className="text-[12px] font-semibold text-[#00688E] hover:underline inline-flex items-center gap-1"
                        >
                          <span>Buka Inbox &amp; Chat</span>
                          <ArrowRight className="w-3 h-3" />
                        </Link>
                        <Link
                          href="/issues"
                          className="text-[12px] font-semibold text-[#00688E] hover:underline inline-flex items-center gap-1"
                        >
                          <span>Buka Tiket Eskalasi</span>
                          <ArrowRight className="w-3 h-3" />
                        </Link>
                        <Link
                          href="/settings"
                          className="text-[12px] font-semibold text-[#00688E] hover:underline inline-flex items-center gap-1"
                        >
                          <span>Buka Pengaturan Sistem</span>
                          <ArrowRight className="w-3 h-3" />
                        </Link>
                      </div>
                    </div>
                  </aside>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
