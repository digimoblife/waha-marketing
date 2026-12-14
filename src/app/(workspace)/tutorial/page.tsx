'use client';

import React, { useState, useEffect, useRef, useMemo } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Clock,
  Layers,
  LifeBuoy,
  MessageSquare,
  PlayCircle,
  Rocket,
  Search,
  Send,
  Settings,
  X,
} from 'lucide-react';
import {
  POPULAR_SEARCH_CHIPS,
  categoriesForWorkspace,
  tutorialsForWorkspace,
  type TutorialCategoryId,
  type TutorialMode,
} from '@/lib/tutorials-data';
import { useWorkspace } from '@/components/WorkspaceContext';

const MODE_META: Record<TutorialMode, { label: string; cls: string }> = {
  manual: {
    label: 'Manual Operator',
    cls: 'bg-[#F4F8FA] text-[#435A68] border-[#D1DEE5]',
  },
  ai: {
    label: 'Agentic AI',
    cls: 'bg-[#ECF6FA] text-[#00688E] border-[#A7D6E7]',
  },
  both: {
    label: 'Manual & AI',
    cls: 'bg-[#E7F8F1] text-[#0D6945] border-[#A7E7CB]',
  },
};

const COMPLETED_STORAGE_KEY = 'waha_completed_tutorials_v1';

const CATEGORY_ICONS: Record<TutorialCategoryId, React.ComponentType<{ className?: string }>> = {
  'mulai-cepat': Rocket,
  'inbox-chat': MessageSquare,
  'tiket-memori': LifeBuoy,
  'merchant-broadcast': Send,
  'admin-pengaturan': Settings,
};

export default function TutorialCatalogPage() {
  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<'all' | TutorialCategoryId>('all');
  const [selectedMode, setSelectedMode] = useState<'all' | 'manual' | 'ai'>('all');
  const [completedSlugs, setCompletedSlugs] = useState<string[]>([]);
  const searchInputRef = useRef<HTMLInputElement>(null);
  // Hanya tutorial workspace yang sedang dibuka (operator Outreach tidak melihat alur Support).
  const { activeWorkspace, currentUser } = useWorkspace();
  const isAdmin = currentUser?.role === 'ADMIN';
  const TUTORIALS = useMemo(() => tutorialsForWorkspace(activeWorkspace, isAdmin), [activeWorkspace, isAdmin]);
  const visibleCategories = useMemo(
    () => categoriesForWorkspace(activeWorkspace, isAdmin),
    [activeWorkspace, isAdmin]
  );
  const searchChips = useMemo(
    () =>
      POPULAR_SEARCH_CHIPS.filter((chip) =>
        TUTORIALS.some((t) =>
          [t.title, t.summary, t.slug, ...t.steps.flatMap((st) => [st.title, st.caption, st.detail])]
            .join(' ')
            .toLowerCase()
            .includes(chip.query)
        )
      ),
    [TUTORIALS]
  );

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(COMPLETED_STORAGE_KEY);
      if (raw) setCompletedSlugs(JSON.parse(raw));
    } catch {
      // ignore
    }
  }, []);

  // Keyboard shortcut "/" focuses tutorial search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key === '/' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA'
      ) {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const normalized = query.trim().toLowerCase();

  const filteredTutorials = useMemo(() => {
    return TUTORIALS.filter((t) => {
      if (selectedCategory !== 'all' && t.categoryId !== selectedCategory) return false;
      if (selectedMode === 'manual' && t.mode === 'ai') return false;
      if (selectedMode === 'ai' && t.mode === 'manual') return false;
      if (!normalized) return true;
      const hay = [
        t.title,
        t.summary,
        t.slug,
        MODE_META[t.mode].label,
        ...t.steps.flatMap((s) => [s.title, s.caption, s.detail]),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(normalized);
    });
  }, [TUTORIALS, normalized, selectedCategory, selectedMode]);

  const quickStartItems = TUTORIALS.filter((t) => t.categoryId === 'mulai-cepat');
  const showQuickStartTrack =
    quickStartItems.length > 0 && selectedCategory === 'all' && selectedMode === 'all' && !normalized;
  const otherCategories = visibleCategories.filter((c) => {
    if (showQuickStartTrack && c.id === 'mulai-cepat') return false;
    return selectedCategory === 'all' || c.id === selectedCategory;
  });

  const completedCount = completedSlugs.filter((slug) => TUTORIALS.some((t) => t.slug === slug)).length;
  const progressPct = TUTORIALS.length ? Math.round((completedCount / TUTORIALS.length) * 100) : 0;

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-y-auto bg-[#F4F8FA]">
      {/* Architectural Light Workspace Header (Distinctive WAHA Identity) */}
      <header className="bg-white border-b border-[#D1DEE5] px-4 md:px-7 py-5 shrink-0">
        <div className="max-w-[1180px] mx-auto flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-[#ECF6FA] border border-[#A7D6E7] text-[#00688E] text-[11px] font-bold">
                <PlayCircle className="w-3.5 h-3.5" />
                <span>WAHA Interactive Studio</span>
              </span>
              <span className="text-[11px] font-mono text-[#5C7685]">
                {TUTORIALS.length} demo · {visibleCategories.length} topik
              </span>
            </div>
            <h1 className="text-[20px] font-bold text-[#0F232E] tracking-tight">
              Tutorial Penggunaan Website WAHA Marketing
            </h1>
            <p className="text-[12.5px] text-[#5C7685]">
              Simulasi layar interaktif untuk mempelajari cara memakai setiap menu, tombol, dan alur kerja WAHA.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
            <div className="relative w-full sm:w-[300px]">
              <Search className="w-4 h-4 text-[#809AA8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Cari tutorial (tekan /)..."
                aria-label="Cari tutorial interaktif"
                className="w-full h-9 pl-9 pr-8 rounded-lg border border-[#B0C4CF] bg-[#F9FCFD] text-[12.5px] text-[#0F232E] placeholder-[#809AA8] focus:outline-none focus:bg-white focus:border-[#00688E]"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Hapus pencarian"
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-5 h-5 rounded hover:bg-[#E8EFF3] inline-flex items-center justify-center text-[#5C7685] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <Link
              href="/panduan"
              className="h-9 px-3 rounded-lg border border-[#D1DEE5] bg-white hover:bg-[#F4F8FA] text-[#435A68] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition"
            >
              <BookOpen className="w-3.5 h-3.5 text-[#00688E]" />
              <span>Buku Panduan</span>
            </Link>
          </div>
        </div>
      </header>

      {/* Main 2-Column Studio Body */}
      <div className="p-4 md:p-7 max-w-[1180px] w-full mx-auto grid grid-cols-1 lg:grid-cols-[248px_1fr] gap-6 items-start">
        {/* Left Sticky Category & Learning Progress Rail */}
        <aside className="space-y-4 lg:sticky lg:top-5">
          {/* Progress Card */}
          <div className="rounded-xl bg-white border border-[#D1DEE5] p-4 space-y-2.5 shadow-[0_1px_2px_rgba(17,24,39,0.04)]">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-[#0F232E]">Progres Belajar</span>
              <span className="font-mono font-bold text-[#00688E] tabular-nums">
                {completedCount}/{TUTORIALS.length}
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-[#E8EFF3] overflow-hidden">
              <div
                className="h-full bg-[#00688E] rounded-full transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <p className="text-[11px] text-[#5C7685] leading-snug">
              Selesaikan tiap demo interaktif untuk menandai penguasaan fitur WAHA.
            </p>
          </div>

          {/* Category List */}
          <nav
            aria-label="Kategori tutorial"
            className="rounded-xl bg-white border border-[#D1DEE5] p-2 space-y-1 shadow-[0_1px_2px_rgba(17,24,39,0.04)]"
          >
            <button
              type="button"
              onClick={() => setSelectedCategory('all')}
              className={`w-full px-3 py-2 rounded-lg text-left text-[12.5px] flex items-center justify-between transition cursor-pointer ${
                selectedCategory === 'all'
                  ? 'bg-[#ECF6FA] text-[#00688E] font-bold'
                  : 'text-[#435A68] hover:bg-[#F4F8FA] font-medium'
              }`}
            >
              <span>Semua Tutorial</span>
              <span className="font-mono text-[11px] opacity-75">{TUTORIALS.length}</span>
            </button>

            {visibleCategories.map((cat) => {
              const Icon = CATEGORY_ICONS[cat.id];
              const count = TUTORIALS.filter((t) => t.categoryId === cat.id).length;
              const active = selectedCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSelectedCategory(cat.id)}
                  className={`w-full px-3 py-2 rounded-lg text-left text-[12.5px] flex items-center justify-between gap-2 transition cursor-pointer ${
                    active
                      ? 'bg-[#ECF6FA] text-[#00688E] font-bold'
                      : 'text-[#435A68] hover:bg-[#F4F8FA] font-medium'
                  }`}
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{cat.title}</span>
                  </span>
                  <span className="font-mono text-[11px] opacity-75 shrink-0">{count}</span>
                </button>
              );
            })}
          </nav>

          {/* Mode Filter (Manual Operator vs Agentic AI); disembunyikan bila tak ada tutorial AI */}
          {TUTORIALS.some((t) => t.mode !== 'manual') && (
          <div className="rounded-xl bg-white border border-[#D1DEE5] p-3.5 space-y-2 shadow-[0_1px_2px_rgba(17,24,39,0.04)]">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#5C7685]">
              Filter Mode Kerja
            </div>
            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  { id: 'all', label: 'Semua' },
                  { id: 'manual', label: 'Manual' },
                  { id: 'ai', label: 'AI' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setSelectedMode(m.id)}
                  className={`h-7 rounded-md text-[11px] font-semibold border transition cursor-pointer ${
                    selectedMode === m.id
                      ? 'bg-[#00688E] text-white border-[#00688E]'
                      : 'bg-[#F4F8FA] text-[#435A68] border-[#D1DEE5] hover:bg-[#ECF6FA]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
          )}

          {/* Quick Search Chips */}
          <div className="rounded-xl bg-white border border-[#D1DEE5] p-3.5 space-y-2 shadow-[0_1px_2px_rgba(17,24,39,0.04)]">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#5C7685]">
              Pencarian Cepat
            </div>
            <div className="flex flex-wrap gap-1.5">
              {searchChips.map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  onClick={() => {
                    setSelectedCategory('all');
                    setQuery(chip.query);
                  }}
                  className="px-2.5 py-1 rounded-md bg-[#F4F8FA] hover:bg-[#ECF6FA] border border-[#D1DEE5] hover:border-[#A7D6E7] text-[11px] font-semibold text-[#435A68] hover:text-[#00688E] transition cursor-pointer"
                >
                  {chip.label}
                </button>
              ))}
            </div>
          </div>
        </aside>

        {/* Right Main Studio Content */}
        <div className="space-y-6 min-w-0">
          {/* Featured Horizontal Connected Milestone Track for Mulai Cepat */}
          {showQuickStartTrack && (
            <section
              aria-labelledby="quickstart-track-heading"
              className="rounded-2xl bg-white border border-[#C6DCE6] p-5 shadow-[0_2px_8px_rgba(0,104,142,0.06)] space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#00688E]">
                    Jalur Wajib Pengguna Baru
                  </span>
                  <h2
                    id="quickstart-track-heading"
                    className="text-[16px] font-bold text-[#0F232E]"
                  >
                    Mulai Cepat dalam 4 Langkah
                  </h2>
                </div>
                <span className="text-[11.5px] text-[#5C7685]">
                  Total &plusmn;9 menit · Urutan direkomendasikan
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                {quickStartItems.map((item) => {
                  const isDone = completedSlugs.includes(item.slug);
                  return (
                    <Link
                      key={item.slug}
                      href={`/tutorial/${item.slug}`}
                      className="group rounded-xl border border-[#D1DEE5] hover:border-[#00688E] bg-[#FAFDFE] hover:bg-[#ECF6FA]/60 p-3.5 transition flex flex-col justify-between gap-3"
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <span
                            className={`w-6 h-6 rounded-md text-[11.5px] font-bold inline-flex items-center justify-center ${
                              isDone
                                ? 'bg-[#E7F8F1] text-[#0D6945] border border-[#A7E7CB]'
                                : 'bg-[#00688E] text-white'
                            }`}
                          >
                            {isDone ? (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            ) : (
                              item.orderInCategory
                            )}
                          </span>
                          <span className="text-[10.5px] font-mono text-[#5C7685]">
                            {item.steps.length} langkah
                          </span>
                        </div>
                        <div className="text-[13px] font-bold text-[#0F232E] group-hover:text-[#00688E] leading-snug">
                          {item.title}
                        </div>
                        <p className="text-[11.5px] text-[#5C7685] line-clamp-2 leading-relaxed">
                          {item.summary}
                        </p>
                      </div>
                      <span className="text-[11.5px] font-bold text-[#00688E] inline-flex items-center gap-1">
                        <span>Mulai Demo</span>
                        <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition" />
                      </span>
                    </Link>
                  );
                })}
              </div>
            </section>
          )}

          {/* Filtered Category Sections */}
          {filteredTutorials.length === 0 ? (
            <div className="rounded-xl border border-[#D1DEE5] bg-white p-10 text-center space-y-2">
              <PlayCircle className="w-8 h-8 mx-auto text-[#809AA8]" />
              <div className="text-sm font-bold text-[#0F232E]">
                Tidak ada tutorial untuk &ldquo;{query}&rdquo;
              </div>
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setSelectedCategory('all');
                }}
                className="mt-2 h-8 px-3.5 rounded-md bg-[#00688E] text-white text-xs font-semibold cursor-pointer"
              >
                Reset Pencarian
              </button>
            </div>
          ) : (
            <div className="space-y-6">
              {otherCategories.map((cat) => {
                const items = filteredTutorials.filter((t) => t.categoryId === cat.id);
                if (items.length === 0) return null;
                const Icon = CATEGORY_ICONS[cat.id];

                return (
                  <section key={cat.id} aria-labelledby={`cat-${cat.id}`} className="space-y-3">
                    <div className="flex items-center gap-2">
                      <span className="w-7 h-7 rounded-lg bg-[#ECF6FA] border border-[#A7D6E7] text-[#00688E] inline-flex items-center justify-center shrink-0">
                        <Icon className="w-4 h-4" />
                      </span>
                      <div>
                        <h2
                          id={`cat-${cat.id}`}
                          className="text-[15px] font-bold text-[#0F232E] leading-tight"
                        >
                          {cat.title}
                        </h2>
                        <p className="text-[12px] text-[#5C7685]">{cat.description}</p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {items.map((item) => {
                        const isDone = completedSlugs.includes(item.slug);
                        return (
                          <Link
                            key={item.slug}
                            href={`/tutorial/${item.slug}`}
                            className="group rounded-xl border border-[#D1DEE5] border-l-[3px] border-l-[#00688E] hover:border-[#00688E] bg-white p-4 shadow-[0_1px_2px_rgba(17,24,39,0.04)] hover:shadow-[0_4px_14px_rgba(0,104,142,0.09)] transition flex flex-col justify-between gap-3"
                          >
                            <div className="space-y-1.5">
                              <div className="flex items-start justify-between gap-2">
                                <h3 className="text-[13.5px] font-bold text-[#0F232E] group-hover:text-[#00688E] transition leading-snug">
                                  {item.title}
                                </h3>
                                <div className="flex items-center gap-1 shrink-0">
                                  <span
                                    className={`px-1.5 py-0.5 rounded border text-[9.5px] font-bold ${MODE_META[item.mode].cls}`}
                                  >
                                    {MODE_META[item.mode].label}
                                  </span>
                                  {isDone && (
                                    <span className="px-1.5 py-0.5 rounded bg-[#E7F8F1] text-[#0D6945] text-[10px] font-bold">
                                      ✓
                                    </span>
                                  )}
                                </div>
                              </div>
                              <p className="text-[12px] text-[#5C7685] line-clamp-2 leading-relaxed">
                                {item.summary}
                              </p>
                            </div>

                            <div className="pt-2 border-t border-[#EDF3F6] flex items-center justify-between gap-2 text-[11px] text-[#5C7685]">
                              <div className="inline-flex items-center gap-2.5">
                                <span className="inline-flex items-center gap-1 font-medium">
                                  <Layers className="w-3.5 h-3.5 text-[#00688E]" />
                                  {item.steps.length} langkah
                                </span>
                                <span className="inline-flex items-center gap-1">
                                  <Clock className="w-3.5 h-3.5 text-[#809AA8]" />
                                  &plusmn;{item.durationMin} mnt
                                </span>
                              </div>
                              <span className="font-bold text-[#00688E] inline-flex items-center gap-1">
                                <span>Mulai Demo</span>
                                <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition" />
                              </span>
                            </div>
                          </Link>
                        );
                      })}
                    </div>
                  </section>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
