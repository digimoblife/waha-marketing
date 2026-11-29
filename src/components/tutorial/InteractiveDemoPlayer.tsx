'use client';

import React, { useState, useEffect } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Monitor,
  Pause,
  Play,
  RotateCcw,
} from 'lucide-react';
import type { TutorialItem } from '@/lib/tutorials-data';
import WahaMockupCanvas from './WahaMockupCanvas';

const AUTOPLAY_INTERVAL_MS = 2000;
const COMPLETED_STORAGE_KEY = 'waha_completed_tutorials_v1';

function markTutorialCompleted(slug: string) {
  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(COMPLETED_STORAGE_KEY);
    const parsed: string[] = raw ? JSON.parse(raw) : [];
    if (!parsed.includes(slug)) {
      window.localStorage.setItem(COMPLETED_STORAGE_KEY, JSON.stringify([...parsed, slug]));
    }
  } catch {
    // ignore storage errors
  }
}

export default function InteractiveDemoPlayer({ tutorial }: { tutorial: TutorialItem }) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  const [completed, setCompleted] = useState(false);

  // Respect prefers-reduced-motion: default to paused when user prefers reduced motion
  useEffect(() => {
    if (
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      setIsPlaying(false);
    }
  }, []);

  // Reset step & load completion status when switching tutorial
  useEffect(() => {
    setActiveIndex(0);
    if (typeof window !== 'undefined') {
      try {
        const raw = window.localStorage.getItem(COMPLETED_STORAGE_KEY);
        const parsed: string[] = raw ? JSON.parse(raw) : [];
        setCompleted(parsed.includes(tutorial.slug));
      } catch {
        setCompleted(false);
      }
    }
  }, [tutorial.slug]);

  // Mark tutorial completed once user reaches the final step
  useEffect(() => {
    if (activeIndex === tutorial.steps.length - 1) {
      markTutorialCompleted(tutorial.slug);
      setCompleted(true);
    }
  }, [activeIndex, tutorial.slug, tutorial.steps.length]);

  // Autoplay loop
  useEffect(() => {
    if (!isPlaying) return;
    if (activeIndex >= tutorial.steps.length - 1) {
      setIsPlaying(false);
      return;
    }
    const timer = setTimeout(() => {
      setActiveIndex((prev) => Math.min(tutorial.steps.length - 1, prev + 1));
    }, AUTOPLAY_INTERVAL_MS);
    return () => clearTimeout(timer);
  }, [isPlaying, activeIndex, tutorial.steps.length]);

  const currentStep = tutorial.steps[activeIndex] || tutorial.steps[0];
  if (!currentStep) return null;

  const progressPct = Math.round(((activeIndex + 1) / tutorial.steps.length) * 100);

  const handleSelectStep = (idx: number) => {
    setActiveIndex(idx);
    setIsPlaying(false);
  };

  const handleRestart = () => {
    setActiveIndex(0);
    setIsPlaying(true);
  };

  const handleTogglePlay = () => {
    if (!isPlaying && activeIndex >= tutorial.steps.length - 1) {
      setActiveIndex(0);
      setIsPlaying(true);
    } else {
      setIsPlaying((prev) => !prev);
    }
  };

  return (
    <section
      aria-label="Studio demo interaktif WAHA"
      className="grid grid-cols-1 lg:grid-cols-[340px_1fr] gap-5 items-start"
    >
      {/* Left Panel: WAHA Vertical Step Rail & Active Instruction (no need to scroll up/down) */}
      <div className="rounded-2xl bg-white border border-[#D1DEE5] shadow-[0_1px_3px_rgba(15,35,46,0.05)] overflow-hidden">
        <div className="px-4 py-3.5 bg-[#F8FBFD] border-b border-[#E2ECF1] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-bold text-[#0F232E]">
              Langkah Praktik ({activeIndex + 1}/{tutorial.steps.length})
            </span>
            {completed ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#E7F8F1] border border-[#A7E7CB] text-[#0D6945] text-[10.5px] font-bold">
                <CheckCircle2 className="w-3 h-3" />
                Selesai
              </span>
            ) : (
              <span className="font-mono text-[11px] font-semibold text-[#00688E] tabular-nums">
                {progressPct}%
              </span>
            )}
          </div>
          <div className="h-1.5 w-full rounded-full bg-[#E2ECF1] overflow-hidden">
            <div
              className="h-full bg-[#00688E] rounded-full transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        <ol className="divide-y divide-[#EDF3F6]">
          {tutorial.steps.map((step, idx) => {
            const isCurrent = idx === activeIndex;
            const isPassed = idx < activeIndex;
            return (
              <li key={step.id}>
                <button
                  type="button"
                  onClick={() => handleSelectStep(idx)}
                  className={`w-full text-left px-4 py-3 transition cursor-pointer flex items-start gap-3 ${
                    isCurrent
                      ? 'bg-[#ECF6FA] border-l-[3px] border-[#00688E]'
                      : 'bg-white hover:bg-[#F8FBFD] border-l-[3px] border-transparent'
                  }`}
                >
                  <span
                    className={`w-6 h-6 rounded-full text-[11px] font-bold inline-flex items-center justify-center shrink-0 mt-0.5 ${
                      isCurrent
                        ? 'bg-[#00688E] text-white'
                        : isPassed
                        ? 'bg-[#E7F8F1] text-[#0D6945] border border-[#A7E7CB]'
                        : 'bg-[#E8EFF3] text-[#5C7685]'
                    }`}
                  >
                    {isPassed ? <Check className="w-3 h-3" strokeWidth={2.5} /> : idx + 1}
                  </span>
                  <div className="min-w-0 space-y-1">
                    <div
                      className={`text-[12.5px] leading-snug ${
                        isCurrent
                          ? 'font-bold text-[#0F232E]'
                          : 'font-semibold text-[#435A68]'
                      }`}
                    >
                      {step.title}
                    </div>
                    {isCurrent ? (
                      <p className="text-[12px] leading-relaxed text-[#2D4452]">{step.detail}</p>
                    ) : (
                      <p className="text-[11px] text-[#809AA8] line-clamp-1">{step.caption}</p>
                    )}
                  </div>
                </button>
              </li>
            );
          })}
        </ol>
      </div>

      {/* Right Panel: Light Architectural WAHA Simulation Stage */}
      <div className="rounded-2xl bg-white border border-[#C6DCE6] shadow-[0_6px_24px_rgba(0,104,142,0.08)] overflow-hidden">
        {/* Studio Top Toolbar */}
        <div className="px-4 py-2.5 bg-[#F4F8FA] border-b border-[#D1DEE5] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-6 h-6 rounded-md bg-[#ECF6FA] border border-[#A7D6E7] text-[#00688E] inline-flex items-center justify-center shrink-0">
              <Monitor className="w-3.5 h-3.5" />
            </span>
            <span className="font-mono text-[11px] text-[#435A68] truncate">
              {currentStep.urlPath}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={activeIndex === 0}
              onClick={() => handleSelectStep(Math.max(0, activeIndex - 1))}
              aria-label="Langkah sebelumnya"
              className="h-7 w-7 rounded-md border border-[#C6DCE6] bg-white hover:bg-[#ECF6FA] disabled:opacity-40 disabled:cursor-not-allowed text-[#0F232E] inline-flex items-center justify-center cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={activeIndex >= tutorial.steps.length - 1}
              onClick={() =>
                handleSelectStep(Math.min(tutorial.steps.length - 1, activeIndex + 1))
              }
              aria-label="Langkah berikutnya"
              className="h-7 w-7 rounded-md border border-[#C6DCE6] bg-white hover:bg-[#ECF6FA] disabled:opacity-40 disabled:cursor-not-allowed text-[#0F232E] inline-flex items-center justify-center cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleTogglePlay}
              className="h-7 px-2.5 rounded-md bg-[#00688E] hover:bg-[#005575] text-white text-[11px] font-semibold inline-flex items-center gap-1 transition cursor-pointer"
            >
              {isPlaying ? (
                <>
                  <Pause className="w-3 h-3" />
                  <span>Jeda</span>
                </>
              ) : (
                <>
                  <Play className="w-3 h-3" />
                  <span>Putar</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleRestart}
              title="Ulangi dari langkah 1"
              className="h-7 px-2.5 rounded-md border border-[#C6DCE6] bg-white hover:bg-[#ECF6FA] text-[#435A68] text-[11px] font-semibold inline-flex items-center gap-1 transition cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Ulangi</span>
            </button>
          </div>
        </div>

        {/* Interactive Mockup Canvas */}
        <div className="p-3 sm:p-4 bg-[#EAF1F5]/70">
          <div className="rounded-xl overflow-hidden border border-[#C6DCE6] shadow-sm bg-white">
            <WahaMockupCanvas
              step={currentStep}
              canAdvance={activeIndex < tutorial.steps.length - 1}
              onAdvanceStep={() => {
                setActiveIndex((prev) => Math.min(tutorial.steps.length - 1, prev + 1));
                setIsPlaying(false);
              }}
            />
          </div>
        </div>

        {/* Bottom Caption Strip */}
        <div className="px-4 py-3 bg-white border-t border-[#E2ECF1] flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
          <p className="text-[#2D4452] leading-snug">
            <strong className="text-[#00688E]">Langkah {activeIndex + 1}:</strong>{' '}
            {currentStep.caption}
          </p>
          {activeIndex < tutorial.steps.length - 1 ? (
            <button
              type="button"
              onClick={() => handleSelectStep(activeIndex + 1)}
              className="text-xs font-bold text-[#00688E] hover:underline inline-flex items-center gap-0.5 shrink-0 cursor-pointer"
            >
              <span>Lanjut</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          ) : (
            <span className="text-xs font-bold text-[#0D6945] shrink-0">
              ✓ Tutorial selesai
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
