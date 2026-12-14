import React from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  ExternalLink,
  Layers,
  Lightbulb,
  Users,
} from 'lucide-react';
import {
  categoriesForWorkspace,
  getAdjacentTutorials,
  getTutorialBySlug,
  tutorialModeIn,
} from '@/lib/tutorials-data';
import InteractiveDemoPlayer from '@/components/tutorial/InteractiveDemoPlayer';
import { getViewerFromCookies } from '@/lib/workspace';
import { WORKSPACE_LABELS, isContentVisible } from '@/lib/workspace-shared';

// Isi dan tautan tutorial bergantung pada workspace yang sedang dibuka.
export const dynamic = 'force-dynamic';

export default async function TutorialDetailPage({ params }: { params: { slug: string } }) {
  const tutorial = getTutorialBySlug(params.slug);
  if (!tutorial) {
    notFound();
  }

  const viewer = await getViewerFromCookies();
  const workspace = viewer?.workspace || 'SUPPORT';
  const isAdmin = viewer?.role === 'ADMIN';
  if (!isAdmin && tutorial.audience === 'Admin') {
    notFound();
  }
  if (!isContentVisible(tutorial.workspace, workspace)) {
    return (
      <div className="flex-1 flex items-center justify-center p-6 bg-[#F4F8FA]">
        <div className="max-w-[420px] rounded-xl bg-white border border-[#D1DEE5] p-6 text-center space-y-3">
          <h1 className="text-[16px] font-bold text-[#0F232E]">Tutorial ini untuk workspace lain</h1>
          <p className="text-[12.5px] text-[#5C7685] leading-relaxed">
            &ldquo;{tutorial.title}&rdquo; hanya berlaku di workspace{' '}
            {tutorial.workspace === 'ALL' ? '' : WORKSPACE_LABELS[tutorial.workspace]}. Anda sedang di workspace{' '}
            {WORKSPACE_LABELS[workspace]}.
          </p>
          <Link
            href="/tutorial"
            className="inline-flex h-8 px-3 rounded-md bg-[#00688E] hover:bg-[#005575] text-white text-xs font-semibold items-center gap-1.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Lihat tutorial workspace ini
          </Link>
        </div>
      </div>
    );
  }

  const mode = tutorialModeIn(tutorial, workspace);
  const category = categoriesForWorkspace(workspace, isAdmin).find((c) => c.id === tutorial.categoryId);
  const { prev, next } = getAdjacentTutorials(tutorial.slug, workspace, isAdmin);
  const related = tutorial.relatedSlugs
    .map((slug) => getTutorialBySlug(slug))
    .filter((item): item is NonNullable<typeof item> => Boolean(item))
    .filter((item) => isContentVisible(item.workspace, workspace) && (isAdmin || item.audience !== 'Admin'));

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-y-auto bg-[#F4F8FA]">
      {/* Architectural WAHA Studio Header */}
      <header className="bg-white border-b border-[#D1DEE5] px-4 md:px-7 py-4 shrink-0">
        <div className="max-w-[1180px] mx-auto space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <nav aria-label="Breadcrumbs" className="tutorial-breadcrumb text-[12px]">
              <ol className="flex flex-wrap items-center gap-1.5 list-none p-0 m-0">
                <li>
                  <Link
                    href="/tutorial"
                    className="text-[#00688E] hover:underline focus-visible:outline-2 focus-visible:outline-[#00688E] rounded"
                  >
                    Tutorial
                  </Link>
                </li>
                {category && (
                  <li>
                    <Link
                      href="/tutorial"
                      className="text-[#5C7685] hover:text-[#00688E] hover:underline focus-visible:outline-2 focus-visible:outline-[#00688E] rounded"
                    >
                      {category.title}
                    </Link>
                  </li>
                )}
                <li>
                  <Link
                    href={`/tutorial/${tutorial.slug}`}
                    aria-current="page"
                    className="font-semibold text-[#0F232E] focus-visible:outline-2 focus-visible:outline-[#00688E] rounded"
                  >
                    {tutorial.title}
                  </Link>
                </li>
              </ol>
            </nav>

            <div className="flex items-center gap-2 shrink-0">
              <Link
                href="/tutorial"
                className="h-8 px-3 rounded-md border border-[#D1DEE5] bg-white hover:bg-[#F4F8FA] text-[#435A68] text-xs font-semibold inline-flex items-center gap-1.5 transition"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Semua Tutorial</span>
              </Link>
              <Link
                href={tutorial.targetHref}
                className="h-8 px-3 rounded-md bg-[#00688E] hover:bg-[#005575] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition"
              >
                <span>{tutorial.targetLabel}</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>

          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
            <div className="space-y-1 max-w-[780px]">
              <h1 className="text-[20px] sm:text-[22px] font-bold text-[#0F232E] tracking-tight leading-snug">
                {tutorial.title}
              </h1>
              <p className="text-[13px] text-[#5C7685] leading-relaxed">{tutorial.summary}</p>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#5C7685] shrink-0">
              <span
                className={`inline-flex items-center px-2.5 py-1 rounded-md border font-bold ${
                  mode === 'manual'
                    ? 'bg-[#F4F8FA] text-[#435A68] border-[#D1DEE5]'
                    : mode === 'ai'
                    ? 'bg-[#ECF6FA] text-[#00688E] border-[#A7D6E7]'
                    : 'bg-[#E7F8F1] text-[#0D6945] border-[#A7E7CB]'
                }`}
              >
                {mode === 'manual'
                  ? 'Mode: Manual Operator'
                  : mode === 'ai'
                  ? 'Mode: Agentic AI'
                  : 'Mode: Manual & AI'}
              </span>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#F4F8FA] border border-[#D1DEE5] font-semibold">
                <Layers className="w-3.5 h-3.5 text-[#00688E]" />
                {tutorial.steps.length} langkah
              </span>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#F4F8FA] border border-[#D1DEE5] font-medium">
                <Clock className="w-3.5 h-3.5 text-[#809AA8]" />
                &plusmn;{tutorial.durationMin} menit
              </span>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#F4F8FA] border border-[#D1DEE5] font-medium">
                <Users className="w-3.5 h-3.5 text-[#809AA8]" />
                {tutorial.audience}
              </span>
            </div>
          </div>
        </div>
      </header>

      {/* Main Split-Studio Detail Body */}
      <div className="p-4 md:p-7 max-w-[1180px] w-full mx-auto space-y-6">
        {/* Split-Studio Interactive Demo Player */}
        <InteractiveDemoPlayer tutorial={tutorial} />

        {/* Side-by-Side Prerequisites & Practical Tips */}
        {(tutorial.prerequisites?.length || tutorial.tips.length > 0) && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {tutorial.prerequisites && tutorial.prerequisites.length > 0 && (
              <section className="rounded-xl bg-white border border-[#C6DCE6] p-4 space-y-2">
                <div className="text-[12px] font-bold uppercase tracking-wider text-[#00688E]">
                  Sebelum mulai
                </div>
                <ul className="space-y-1.5">
                  {tutorial.prerequisites.map((req) => (
                    <li
                      key={req}
                      className="text-[12.5px] text-[#2D4452] flex items-start gap-2"
                    >
                      <CheckCircle2 className="w-4 h-4 text-[#0D6945] shrink-0 mt-0.5" />
                      <span>{req}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {tutorial.tips.length > 0 && (
              <section
                className={`rounded-xl bg-[#FEF9EC] border border-[#F5D996] p-4 space-y-2 ${
                  !tutorial.prerequisites?.length ? 'md:col-span-2' : ''
                }`}
              >
                <div className="text-[12.5px] font-bold text-[#7A4D04] flex items-center gap-1.5">
                  <Lightbulb className="w-4 h-4 text-[#B4730A]" />
                  <span>Tips Praktis</span>
                </div>
                <ul className="space-y-1.5 list-disc pl-5 text-[12.5px] leading-relaxed text-[#7A4D04]">
                  {tutorial.tips.map((tip) => (
                    <li key={tip}>{tip}</li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}

        {/* Prev / Next Tutorial Navigation */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[#D1DEE5]">
          {prev ? (
            <Link
              href={`/tutorial/${prev.slug}`}
              className="rounded-xl border border-[#D1DEE5] hover:border-[#00688E] bg-white p-4 transition group flex items-center gap-3"
            >
              <ArrowLeft className="w-4 h-4 text-[#809AA8] group-hover:text-[#00688E] shrink-0" />
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-[#809AA8]">Tutorial Sebelumnya</div>
                <div className="text-[13px] font-bold text-[#0F232E] group-hover:text-[#00688E] truncate">
                  {prev.title}
                </div>
              </div>
            </Link>
          ) : (
            <div />
          )}

          {next && (
            <Link
              href={`/tutorial/${next.slug}`}
              className="rounded-xl border border-[#D1DEE5] hover:border-[#00688E] bg-white p-4 transition group flex items-center justify-end gap-3 text-right"
            >
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-[#809AA8]">Tutorial Berikutnya</div>
                <div className="text-[13px] font-bold text-[#0F232E] group-hover:text-[#00688E] truncate">
                  {next.title}
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-[#809AA8] group-hover:text-[#00688E] shrink-0" />
            </Link>
          )}
        </div>

        {/* Related Tutorials */}
        {related.length > 0 && (
          <section className="space-y-3 pb-4">
            <h2 className="text-[14.5px] font-bold text-[#0F232E]">Lanjut pelajari fitur terkait</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {related.map((rel) => (
                <Link
                  key={rel.slug}
                  href={`/tutorial/${rel.slug}`}
                  className="rounded-xl border border-[#D1DEE5] border-l-[3px] border-l-[#00688E] hover:border-[#00688E] bg-white p-4 transition group flex items-start justify-between gap-2"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="text-[13px] font-bold text-[#0F232E] group-hover:text-[#00688E]">
                      {rel.title}
                    </div>
                    <div className="text-[11.5px] text-[#5C7685] line-clamp-2">{rel.summary}</div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-[#809AA8] group-hover:text-[#00688E] shrink-0 mt-0.5" />
                </Link>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
