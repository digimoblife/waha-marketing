'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Info,
  Lightbulb,
  AlertTriangle,
  Sparkles,
} from 'lucide-react';
import type {
  CalloutBox,
  ChatSimulation,
  GuideAccordionItem,
  GuideFlowNode,
  GuideStepItem,
} from '@/lib/docs-content';

/**
 * Interactive step-by-step walkthrough modeled after bantuan.lapaq.id tutorials.
 */
export function InteractiveStepper({ steps }: { steps: GuideStepItem[] }) {
  const [activeIndex, setActiveIndex] = useState(0);
  const current = steps[activeIndex] || steps[0];
  if (!current) return null;

  const progressPct = Math.round(((activeIndex + 1) / steps.length) * 100);

  return (
    <div className="rounded-xl border border-[#C6DCE6] bg-[#FAFDFE] overflow-hidden">
      {/* Progress & Step Pills */}
      <div className="px-4 py-3 bg-[#ECF6FA] border-b border-[#D1DEE5] space-y-2.5">
        <div className="flex items-center justify-between gap-2 text-[11.5px]">
          <span className="font-bold text-[#00688E] inline-flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5" />
            <span>
              Panduan Interaktif — Langkah {activeIndex + 1} dari {steps.length}
            </span>
          </span>
          <span className="font-mono text-[11px] text-[#435A68] tabular-nums">
            {progressPct}%
          </span>
        </div>

        <div className="h-1.5 w-full rounded-full bg-[#D1DEE5] overflow-hidden">
          <div
            className="h-full bg-[#00688E] rounded-full transition-all duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {steps.map((step, idx) => {
            const isCurrent = idx === activeIndex;
            const isDone = idx < activeIndex;
            return (
              <button
                key={step.title}
                type="button"
                onClick={() => setActiveIndex(idx)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap transition cursor-pointer inline-flex items-center gap-1 border ${
                  isCurrent
                    ? 'bg-[#00688E] text-white border-[#00688E]'
                    : isDone
                    ? 'bg-[#E7F8F1] text-[#0D6945] border-[#A7E7CB] hover:bg-[#D5F3E6]'
                    : 'bg-white text-[#435A68] border-[#D1DEE5] hover:bg-[#F4F8FA]'
                }`}
              >
                {isDone ? (
                  <CheckCircle2 className="w-3 h-3 shrink-0" />
                ) : (
                  <span className="font-mono">{idx + 1}.</span>
                )}
                <span className="max-w-[180px] truncate">{step.title.replace(/^\d+\.\s*/, '')}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Active Step Body */}
      <div className="p-4 sm:p-5 space-y-3 bg-white">
        <div>
          <div className="text-[14px] font-bold text-[#0F232E]">{current.title}</div>
          <p className="text-[12.5px] font-medium text-[#00688E] mt-0.5">{current.summary}</p>
        </div>

        <p className="text-[13px] leading-relaxed text-[#2D4452]">{current.detail}</p>

        {current.tip && (
          <div className="rounded-lg bg-[#FEF9EC] border border-[#F5D996] px-3.5 py-2.5 text-[12px] text-[#7A4D04] flex items-start gap-2">
            <Lightbulb className="w-4 h-4 shrink-0 mt-0.5 text-[#B4730A]" />
            <span>
              <strong>Tips:</strong> {current.tip}
            </span>
          </div>
        )}

        <div className="pt-2 border-t border-[#E8EFF3] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={activeIndex === 0}
              onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
              className="h-8 px-3 rounded-md border border-[#B0C4CF] bg-white hover:bg-[#F4F8FA] disabled:opacity-40 disabled:cursor-not-allowed text-xs font-semibold text-[#0F232E] inline-flex items-center gap-1 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Sebelumnya</span>
            </button>
            <button
              type="button"
              disabled={activeIndex === steps.length - 1}
              onClick={() => setActiveIndex((i) => Math.min(steps.length - 1, i + 1))}
              className="h-8 px-3 rounded-md bg-[#00688E] hover:bg-[#005575] disabled:opacity-40 disabled:cursor-not-allowed text-xs font-semibold text-white inline-flex items-center gap-1 cursor-pointer"
            >
              <span>Langkah Berikutnya</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {current.actionHref && current.actionLabel && (
            <Link
              href={current.actionHref}
              className="h-8 px-3 rounded-md bg-[#ECF6FA] hover:bg-[#D9EEF6] border border-[#A7D6E7] text-[#00688E] text-xs font-semibold inline-flex items-center gap-1.5 transition"
            >
              <span>{current.actionLabel}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Visual WhatsApp conversation simulator showing real Seller / Rani AI / Admin interactions.
 */
export function WhatsAppSimulationCard({ sim }: { sim: ChatSimulation }) {
  return (
    <div className="rounded-xl border border-[#D1DEE5] overflow-hidden bg-white shadow-[0_1px_2px_rgba(17,24,39,0.04)]">
      <div className="px-4 py-3 bg-[#0F232E] text-white flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[13px] font-bold">{sim.title}</div>
          <div className="text-[11.5px] text-[#B9CED9]">{sim.subtitle}</div>
        </div>
        <span className="px-2 py-0.5 rounded bg-[#00688E] text-[10.5px] font-semibold text-white">
          {sim.scenarioTag}
        </span>
      </div>

      <div className="p-4 bg-[#EEF4F7] space-y-2.5">
        {sim.messages.map((msg, idx) => {
          if (msg.sender === 'system') {
            return (
              <div
                key={idx}
                className="mx-auto max-w-[92%] rounded-lg bg-[#FFFBEB] border border-[#F5D996] px-3 py-2 text-[11.5px] text-[#7A4D04] flex items-start gap-2"
              >
                <Cpu className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#B4730A]" />
                <div>
                  <span className="font-bold">{msg.label}: </span>
                  <span>{msg.text}</span>
                </div>
              </div>
            );
          }

          const isOutgoing = msg.sender === 'ai' || msg.sender === 'admin';
          return (
            <div
              key={idx}
              className={`flex flex-col ${isOutgoing ? 'items-end' : 'items-start'}`}
            >
              <div className="text-[10.5px] font-semibold text-[#5C7685] mb-0.5 px-1 inline-flex items-center gap-1">
                {msg.sender === 'ai' && <Bot className="w-3 h-3 text-[#00688E]" />}
                <span>{msg.label}</span>
                {msg.badge && (
                  <span className="px-1.5 py-0.2 rounded bg-[#D3EBF3] text-[#00688E] text-[9.5px] font-bold">
                    {msg.badge}
                  </span>
                )}
              </div>
              <div
                className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-[12.5px] leading-relaxed shadow-[0_1px_1px_rgba(15,35,46,0.06)] ${
                  isOutgoing
                    ? 'bg-[#004E6B] text-white rounded-tr-sm'
                    : 'bg-white text-[#0F232E] border border-[#D1DEE5] rounded-tl-sm'
                }`}
              >
                <p>{msg.text}</p>
                <div
                  className={`text-[10px] mt-1 text-right tabular-nums ${
                    isOutgoing ? 'text-[#B2DAE8]' : 'text-[#809AA8]'
                  }`}
                >
                  {msg.time}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="px-4 py-2.5 bg-[#F4F8FA] border-t border-[#D1DEE5] text-[12px] text-[#35505F]">
        <strong className="text-[#0F232E]">Intinya:</strong> {sim.takeaway}
      </div>
    </div>
  );
}

/**
 * Responsive visual flow pipeline strip.
 */
export function FlowDiagramStrip({ nodes }: { nodes: GuideFlowNode[] }) {
  return (
    <div className="rounded-xl border border-[#D1DEE5] bg-[#F4F8FA] p-3.5">
      <div className="text-[11px] font-bold uppercase tracking-wider text-[#5C7685] mb-2.5">
        Alur Kerja di Balik Layar
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
        {nodes.map((node, idx) => (
          <div
            key={node.step}
            className="relative rounded-lg bg-white border border-[#D1DEE5] p-3 flex flex-col gap-1"
          >
            <div className="flex items-center justify-between gap-1">
              <span className="w-5 h-5 rounded-full bg-[#00688E] text-white text-[11px] font-bold inline-flex items-center justify-center shrink-0">
                {node.step}
              </span>
              {idx < nodes.length - 1 && (
                <ArrowRight className="w-3.5 h-3.5 text-[#809AA8] hidden lg:block" />
              )}
            </div>
            <div className="text-[12px] font-bold text-[#0F232E] mt-0.5">{node.title}</div>
            <div className="text-[11px] leading-snug text-[#5C7685]">{node.caption}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Native <details> non-exclusive accordion compliant with modern-web-guidance (no headings inside <summary>).
 */
export function GuideAccordionList({ items }: { items: GuideAccordionItem[] }) {
  return (
    <div className="guide-accordion space-y-2">
      {items.map((item, idx) => (
        <details
          key={item.question}
          open={idx === 0}
          className="rounded-lg border border-[#D1DEE5] bg-white overflow-hidden"
        >
          <summary className="px-4 py-3 text-[13px] font-semibold text-[#0F232E] hover:bg-[#F4F8FA] transition select-none">
            <ChevronDown className="guide-chevron w-4 h-4 text-[#00688E]" aria-hidden="true" />
            <span>{item.question}</span>
          </summary>
          <div className="px-4 pb-3.5 pt-1 border-t border-[#E8EFF3] space-y-2 text-[12.5px] leading-relaxed text-[#2D4452]">
            <p>{item.answer}</p>
            {item.example && (
              <div className="rounded-md bg-[#ECF6FA] border border-[#C6DCE6] px-3 py-2 text-[12px] text-[#0F232E]">
                {item.example}
              </div>
            )}
          </div>
        </details>
      ))}
    </div>
  );
}

/**
 * Visual callout card (Tip / Info / Warning).
 */
export function GuideCallout({ callout }: { callout: CalloutBox }) {
  const styles =
    callout.tone === 'warning'
      ? {
          wrap: 'bg-[#FEF5E4] border-[#F7D488] text-[#7A4D04]',
          icon: AlertTriangle,
          iconColor: 'text-[#B4730A]',
        }
      : callout.tone === 'tip'
      ? {
          wrap: 'bg-[#E7F8F1] border-[#A7E7CB] text-[#0B5A3B]',
          icon: Lightbulb,
          iconColor: 'text-[#0D6945]',
        }
      : {
          wrap: 'bg-[#ECF6FA] border-[#A7D6E7] text-[#0F3B4D]',
          icon: Info,
          iconColor: 'text-[#00688E]',
        };

  const Icon = styles.icon;
  return (
    <div className={`rounded-xl border px-4 py-3.5 flex items-start gap-3 ${styles.wrap}`}>
      <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${styles.iconColor}`} />
      <div className="space-y-1 text-[12.5px] leading-relaxed">
        <div className="font-bold">{callout.title}</div>
        <p>{callout.body}</p>
      </div>
    </div>
  );
}
