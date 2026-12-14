import fs from 'fs/promises';
import path from 'path';
import { ThinkingLevel, type Content, type Part } from '@google/genai';
import { prisma } from '@/lib/prisma';
import { waha } from '@/lib/waha';
import { createLog } from '@/lib/logger';
import { markMessageProcessed } from '@/lib/msg-cache';
import { getWorkspaceSettings, type AgentConfigSettings } from '@/lib/settings';
import { getGeminiClient } from './embeddings';
import { resolveCallerVerification, sanitizeKnowledgeText } from './knowledge-sanitizer';
import { canBeVerifiedOwner, effectiveContactType } from '@/lib/contact-type';
import {
  checkAndIncrementDailyAiTurn,
  classifyInboundSafety,
  evaluateBotGate,
  hasUserInitiatedReligiousGreeting,
  validateAgentOutput,
  wrapUntrustedUserInput,
} from './security-guard';
import { buildDynamicTurnContext, buildStaticSystemInstruction } from './persona-prompt';
import { AGENT_TOOL_DECLARATIONS, executeAgentToolCall, type ToolExecutionContext } from './tools';
import type { FlushedChatTurn } from './turn-payload';
import {
  measureAgentDelivery,
  measureAgentTurn,
  measureGeminiCall,
  outsideTurnMetrics,
  recordModelFallback,
  recordTurnError,
} from './turn-metrics';

import { turnControl, type DeliveryJournal, type TurnResult } from './turn-control';
import { GeminiAdmissionError } from './gemini-limiter';
import { getOutboundStats, OutboundBlocked, paceOutbound, type OutboundKind } from '@/lib/outbound-pacer';
import { chatJid } from '@/lib/chat-key';

export const SUPPORTED_GEMINI_MODELS = {
  primary: [
    { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash (Direkomendasikan — Cepat, Stabil & Multimodal)' },
    { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash (Ultra Cepat <1 Detik & Kuota Longgar)' },
    { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash (Terbaru — Otomatis Fallback Saat Sibuk)' },
    { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen (Efisien untuk Agentic Workflow)' },
  ],
  fallbackReasoning: [
    { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash (Aman untuk Free & Paid Tier)' },
    { id: 'gemini-4-argon', label: 'Gemini 4 Argon (Penalaran Dalam — Paid Tier)' },
    { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon (Frontier Deep Reasoning — Paid Tier)' },
  ],
  lite: [
    { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (Ringkasan Memori Hemat)' },
    { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash' },
  ],
  embedding: [
    { id: 'gemini-embedding-2', label: 'Gemini Embedding 2 (Multimodal 768d MRL)' },
  ],
} as const;

export interface ModelTurnRequest {
  model: string;
  thinkingLevel?: ThinkingLevel;
  systemInstruction: string;
  cachedContentName?: string;
  contents: Content[];
  toolContext: ToolExecutionContext;
}

export type CustomModelRunner = (req: ModelTurnRequest) => Promise<string>;

let customRunnerForTest: CustomModelRunner | null = null;

export function setOrchestratorModelRunnerForTest(runner: CustomModelRunner | null) {
  customRunnerForTest = runner;
}

interface CachedPromptHandle {
  cacheKey: string;
  name: string;
  expiresAtMs: number;
}

let activePromptCache: CachedPromptHandle | null = null;
let cacheAttemptedUnsupportedKeys = new Set<string>();

/**
 * Attempts to register/reuse Gemini Context Cache for the static persona & policy prompt.
 * Falls back gracefully to inline systemInstruction if prompt size is under minimum cache threshold.
 */
async function getOrCreatePersonaCache(
  model: string,
  staticInstruction: string
): Promise<string | undefined> {
  const ai = await getGeminiClient();
  if (!ai) return undefined;

  const cacheKey = `${model}:${staticInstruction.length}`;
  if (activePromptCache && activePromptCache.cacheKey === cacheKey) {
    if (activePromptCache.expiresAtMs > Date.now() + 60_000) {
      return activePromptCache.name;
    }
    activePromptCache = null;
  }

  if (cacheAttemptedUnsupportedKeys.has(cacheKey)) {
    return undefined;
  }

  try {
    const created = await measureGeminiCall(model, 'cache', (abortSignal) =>
      ai.caches.create({
        model,
        config: {
          systemInstruction: staticInstruction,
          ttl: '3600s',
          abortSignal,
        },
      })
    );
    if (created?.name) {
      activePromptCache = {
        cacheKey,
        name: created.name,
        expiresAtMs: Date.now() + 55 * 60 * 1000,
      };
      return created.name;
    }
  } catch {
    // Most Flash/Pro tiers require >= 2048-4096 tokens to create an explicit cache;
    // remember key so we fall back cleanly to inline systemInstruction without repeated HTTP calls.
    cacheAttemptedUnsupportedKeys.add(cacheKey);
  }
  return undefined;
}

function guessMimeFromPath(filePath: string, mediaType: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.ogg' || ext === '.opus') return 'audio/ogg';
  if (ext === '.mp3') return 'audio/mp3';
  if (ext === '.m4a') return 'audio/mp4';
  if (ext === '.wav') return 'audio/wav';
  return mediaType === 'audio' ? 'audio/ogg' : 'image/jpeg';
}

async function loadLocalMediaPart(
  mediaUrl: string,
  mediaType: string
): Promise<Part | null> {
  if (!mediaUrl.startsWith('/uploads/')) return null;
  const absPath = path.join(process.cwd(), 'public', mediaUrl.replace(/^\//, ''));
  try {
    const stat = await fs.stat(absPath);
    // Cap inline multimodal payload at 8 MB to avoid memory/API spikes
    if (stat.size > 8 * 1024 * 1024) return null;
    const buf = await fs.readFile(absPath);
    return {
      inlineData: {
        mimeType: guessMimeFromPath(absPath, mediaType),
        data: buf.toString('base64'),
      },
    };
  } catch {
    return null;
  }
}

function shouldRouteToProDiagnosticModel(
  combinedText: string,
  hasScreenshot: boolean,
  agentMode: string
): boolean {
  const lower = combinedText.toLowerCase();
  const persistentFailure =
    /(sudah\s+(saya\s+)?coba\s+tapi\s+(tetap|masih)|tetap\s+(tidak|ga|gak)\s+bisa|masih\s+(error|gagal)|kenapa\s+masih\s+tidak\s+bisa)/i.test(
      lower
    );
  if (persistentFailure) return true;
  if (hasScreenshot && (agentMode === 'STEP_BY_STEP' || /(sebelah\s+mana|kok\s+tidak\s+ada|bingung)/i.test(lower))) {
    return false; // Flash handles standard UI screenshots rapidly; escalate to Pro only if persistent failure
  }
  return false;
}

const MODEL_CALL_TIMEOUT_MS = 12_000;

const RELIABLE_FALLBACK_MODELS = [
  'gemini-3.6-flash',
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
] as const;

function buildModelFallbackChain(requestedModel: string): string[] {
  const chain: string[] = [];
  for (const m of [requestedModel, ...RELIABLE_FALLBACK_MODELS]) {
    const clean = (m || '').trim();
    if (clean && !chain.includes(clean)) {
      chain.push(clean);
    }
  }
  return chain;
}

function buildModelThinkingConfig(
  model: string,
  requestedLevel?: ThinkingLevel
): { thinkingLevel?: ThinkingLevel; thinkingBudget?: number } | undefined {
  if (model.includes('flash-lite')) {
    return undefined;
  }
  if (model.startsWith('gemini-3.5')) {
    return { thinkingBudget: 0 };
  }
  const safeLevel =
    requestedLevel === ThinkingLevel.MINIMAL ? ThinkingLevel.LOW : requestedLevel || ThinkingLevel.LOW;
  return { thinkingLevel: safeLevel };
}

async function withHardTimeout<T>(
  work: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  const control = turnControl.getStore();
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (control?.signal.aborted) throw new GeminiAdmissionError('AGENT_CANCELLED');
  control?.signal.addEventListener('abort', abort, { once: true });
  if (control) timeoutMs = Math.max(1, Math.min(timeoutMs, control.modelDeadline - Date.now()));
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`Timeout ${timeoutMs}ms terlampaui pada ${label}`));
    }, timeoutMs);
  });

  try {
    return await Promise.race([work(controller.signal), timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
    control?.signal.removeEventListener('abort', abort);
  }
}

async function runSingleModelWithTools(
  ai: NonNullable<Awaited<ReturnType<typeof getGeminiClient>>>,
  candidateModel: string,
  req: ModelTurnRequest,
  allowCachedContent: boolean
): Promise<string> {
  const workingContents: Content[] = [...req.contents];
  const maxToolRounds = 4;
  const thinkingConfig = buildModelThinkingConfig(candidateModel, req.thinkingLevel);

  for (let round = 0; round <= maxToolRounds; round++) {
    const res = await measureGeminiCall(candidateModel, 'generate', () =>
      withHardTimeout(
        (signal) =>
          ai.models.generateContent({
            model: candidateModel,
            contents: workingContents,
            config: {
              ...(allowCachedContent && req.cachedContentName
                ? { cachedContent: req.cachedContentName }
                : { systemInstruction: req.systemInstruction }),
              tools: [{ functionDeclarations: AGENT_TOOL_DECLARATIONS }],
              ...(thinkingConfig ? { thinkingConfig } : {}),
              maxOutputTokens: 1500,
              abortSignal: signal,
            },
          }),
        MODEL_CALL_TIMEOUT_MS,
        `${candidateModel} (round ${round})`
      )
    );

    const candidateContent = res.candidates?.[0]?.content;
    const functionCalls = res.functionCalls;

    if (!functionCalls || functionCalls.length === 0) {
      const text = (res.text || '').trim();
      if (!text && round === 0) {
        throw new Error(`Model ${candidateModel} mengembalikan teks kosong`);
      }
      return text;
    }

    if (candidateContent) {
      workingContents.push(candidateContent);
    }

    const control = turnControl.getStore();
    if (control?.signal.aborted) throw new GeminiAdmissionError('AGENT_CANCELLED');
    if (control) control.usedTools = true;
    const responseParts: Part[] = [];
    for (const fc of functionCalls) {
      if (control?.signal.aborted) throw new GeminiAdmissionError('AGENT_CANCELLED');
      await control?.beforeTool?.();
      const fnName = fc.name || 'unknown';
      const fnArgs = (fc.args as Record<string, unknown>) || {};
      const output = await executeAgentToolCall(fnName, fnArgs, req.toolContext);
      responseParts.push({
        functionResponse: {
          id: fc.id,
          name: fnName,
          response: output,
        },
      });
    }

    workingContents.push({
      role: 'user',
      parts: responseParts,
    });
  }

  return '';
}

async function runGeminiWithTools(req: ModelTurnRequest): Promise<string> {
  if (customRunnerForTest) {
    return await customRunnerForTest(req);
  }

  const ai = await getGeminiClient();
  if (!ai) {
    throw new Error('GEMINI_API_KEY belum dikonfigurasi pada environment server.');
  }

  const fallbackChain = buildModelFallbackChain(req.model);
  let lastError: unknown = null;

  for (let idx = 0; idx < fallbackChain.length; idx++) {
    const candidateModel = fallbackChain[idx];
    if (idx > 0) recordModelFallback();
    const allowCachedContent = idx === 0 && candidateModel === req.model;
    try {
      const reply = await runSingleModelWithTools(
        ai,
        candidateModel,
        req,
        allowCachedContent
      );
      if (idx > 0) {
        await createLog(
          'AGENT',
          'WARNING',
          `Auto-fallback model berhasil memakai ${candidateModel} (model awal ${req.model} sedang sibuk/limit)`,
          { requestedModel: req.model, usedModel: candidateModel }
        ).catch(() => null);
      }
      return reply;
    } catch (err: any) {
      if (err instanceof GeminiAdmissionError || turnControl.getStore()?.signal.aborted) throw err;
      lastError = err;
      const nextModel = fallbackChain[idx + 1];
      console.warn(
        `[AgentOrchestrator] Model ${candidateModel} gagal (${typeof err?.status === 'number' ? err.status : 'error'})` +
          (nextModel ? ` -> auto-fallback ke ${nextModel}` : ' -> tidak ada fallback tersisa')
      );
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('Seluruh model Gemini dalam rantai fallback sedang tidak tersedia.');
}

function isWahaSendFailure(res: any): boolean {
  return (
    !res ||
    Boolean(res.error) ||
    res.ok === false ||
    res.status >= 400 ||
    (typeof res.statusCode === 'number' && res.statusCode >= 400)
  );
}

function describeWahaFailure(res: any): string {
  return (
    res?.error?.message ||
    (typeof res?.error === 'string' ? res.error : '') ||
    res?.message ||
    'WAHA menolak pengiriman pesan'
  );
}

/**
 * Re-reads the master switch and the chat's agentMode. A turn can run for many seconds
 * (model call + typing delay), during which an operator may take over or an Admin may
 * switch the bot OFF; the reply must not go out in either case.
 */
async function isAgentStillAllowedToReply(chatId: string): Promise<{ allowed: boolean; reason: string }> {
  const [settings, chat] = await Promise.all([
    getWorkspaceSettings(),
    prisma.chat.findUnique({ where: { id: chatId }, select: { agentMode: true } }),
  ]);
  if (!chat) return { allowed: false, reason: 'chat_not_found' };
  const gate = evaluateBotGate({ fromMe: false, chatId, agentMode: chat.agentMode, settings });
  return { allowed: gate.shouldProcess, reason: gate.reason };
}

type AgentDeliveryResult =
  | { status: 'sent'; msgId: string }
  | { status: 'skipped'; reason: string }
  | { status: 'failed'; error: string; reason: string };

interface AgentDeliveryParams {
  chatId: string;
  contactId: string | null;
  replyText: string;
  replyToMsgId?: string;
  /** Autonomous replies re-check the bot gate right before sending. Admin-triggered sends do not. */
  respectBotGate?: boolean;
  kind?: OutboundKind;
  signal?: AbortSignal;
  beforeSend?: () => Promise<boolean>;
  journal?: DeliveryJournal;
}

async function deliverAndRecordAgentMessage(params: AgentDeliveryParams) {
  await turnControl.getStore()?.beginDelivery();
  return measureAgentDelivery(() => deliverAgentMessage(params));
}

async function deliverAgentMessage(params: AgentDeliveryParams): Promise<AgentDeliveryResult> {
  // Only quote replyToMsgId when its embedded JID matches params.chatId (avoids Baileys @lid vs @c.us quote mismatch)
  const safeReplyTo =
    params.replyToMsgId &&
    !params.replyToMsgId.startsWith('out_') &&
    params.replyToMsgId.includes(chatJid(params.chatId))
      ? params.replyToMsgId
      : undefined;

  const control = turnControl.getStore();
  const signal = params.signal ?? control?.signal;
  const kind = params.kind ?? 'AI_REPLY';
  let gateReason = '';
  const gateStillOpen = async () => {
    if (signal?.aborted || (control && Date.now() >= control.deadline)) {
      gateReason = 'turn_cancelled';
      return false;
    }
    if (params.beforeSend && !(await params.beforeSend())) {
      gateReason = 'holding_obsolete';
      return false;
    }
    if (!params.respectBotGate) return true;
    const check = await isAgentStillAllowedToReply(params.chatId);
    gateReason = check.reason;
    return check.allowed && !signal?.aborted && (!control || Date.now() < control.deadline);
  };

  if (!(await gateStillOpen())) {
    return logSkippedDelivery(params.chatId, gateReason);
  }

  const send = async (quote?: string) => {
    if (!(await gateStillOpen())) return { skipped: true };
    const journal = params.journal ?? control?.journal;
    const token = journal ? await journal.begin() : null;
    if (journal && !token) return { skipped: true };
    if (signal?.aborted) {
      if (token) await journal?.finish(token, 'FAILED');
      return { skipped: true };
    }
    control?.markOutboundInFlight(true);
    let response;
    try {
      response = await waha.sendText(params.chatId, params.replyText, quote);
    } catch (error) {
      if (token) await journal?.finish(token, 'UNKNOWN');
      throw error;
    } finally {
      control?.markOutboundInFlight(false);
    }
    if (token) {
      const rawId = response?.key?.id ?? response?.id ?? response?._data?.id;
      const code = Number(response?.statusCode ?? response?.status);
      const status = !isWahaSendFailure(response) ? 'SENT' : code >= 400 && code < 500 ? 'FAILED' : 'UNKNOWN';
      await journal?.finish(token, status, typeof rawId === 'string' ? rawId : undefined);
    }
    return response;
  };

  let wahaRes: any;
  let failureReason = 'WAHA_FAILED';
  try {
    wahaRes = await paceOutbound(kind, async (waitAfterManual) => {
      if (!(await gateStillOpen())) return { skipped: true };
      if (kind === 'HOLDING') {
        await waitAfterManual();
        return send();
      }
      return waha.deliverHumanLikeReply(params.chatId, params.replyText, {
        replyTo: safeReplyTo,
        beforeSend: async () => {
          await waitAfterManual();
          return gateStillOpen();
        },
        send: () => send(safeReplyTo),
      });
    }, signal);
    control?.markOutboundInFlight(false);
    if (wahaRes?.skipped) return logSkippedDelivery(params.chatId, gateReason);
    // Only retry a definitively rejected quote, never an ambiguous network failure.
    if (safeReplyTo && isWahaSendFailure(wahaRes)
      && /quot(?:e|ed)|stanza/i.test(describeWahaFailure(wahaRes))
      && [400, 404, 422].includes(Number(wahaRes?.statusCode ?? wahaRes?.status))) {
      wahaRes = await paceOutbound(kind, async (waitAfterManual) => {
        await waitAfterManual();
        return send();
      }, signal);
      control?.markOutboundInFlight(false);
      if (wahaRes?.skipped) return logSkippedDelivery(params.chatId, gateReason);
    }
  } catch (error) {
    control?.markOutboundInFlight(false);
    if (error instanceof OutboundBlocked && error.reason === 'CANCELLED') {
      return logSkippedDelivery(params.chatId, 'turn_cancelled');
    }
    failureReason = error instanceof OutboundBlocked ? error.reason : 'SEND_UNKNOWN';
    wahaRes = { error: failureReason };
  }

  if (isWahaSendFailure(wahaRes)) {
    if (Number(wahaRes?.statusCode ?? wahaRes?.status) >= 500) failureReason = 'SEND_UNKNOWN';
    const error = describeWahaFailure(wahaRes);
    await createLog(
      'ERROR',
      'ERROR',
      `Balasan Agent gagal dikirim ke ${params.chatId}: ${error}`,
      { chatId: params.chatId },
      error
    );
    return { status: 'failed', error, reason: failureReason };
  }

  const timestamp = new Date();
  const rawStanza = wahaRes?.key?.id || wahaRes?.id || wahaRes?._data?.id;
  const stanzaId =
    typeof rawStanza === 'string'
      ? rawStanza.split('_').pop() || rawStanza
      : '';
  let msgId =
    typeof rawStanza === 'string' && rawStanza
      ? rawStanza.startsWith('true_')
        ? rawStanza
        : `true_${chatJid(params.chatId)}_${rawStanza}`
      : `ai_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  if (typeof rawStanza === 'string' && rawStanza) {
    markMessageProcessed(rawStanza);
  }
  if (stanzaId) {
    markMessageProcessed(stanzaId);
  }
  markMessageProcessed(msgId);

  // Guard against fast WAHA message.any webhook race (e.g. true_<lid>_<stanza> arriving before sendText HTTP resolves)
  const existingOutgoing = await prisma.message
    .findFirst({
      where: {
        chatId: params.chatId,
        fromMe: true,
        OR: [
          { id: msgId },
          ...(stanzaId && stanzaId.length >= 8 ? [{ id: { endsWith: stanzaId } }] : []),
          {
            body: params.replyText,
            timestamp: { gte: new Date(Date.now() - 20_000) },
          },
        ],
      },
    })
    .catch(() => null);

  if (existingOutgoing) {
    msgId = existingOutgoing.id;
    await prisma.message
      .update({
        where: { id: existingOutgoing.id },
        data: {
          isAiGenerated: true,
          outboundKind: kind,
          ackStatus: Math.max(existingOutgoing.ackStatus || 0, 1),
        },
      })
      .catch(() => null);
  } else {
    await prisma.message
      .upsert({
        where: { id: msgId },
        create: {
          id: msgId,
          chatId: params.chatId,
          contactId: params.contactId,
          fromMe: true,
          isAiGenerated: true,
          outboundKind: kind,
          body: params.replyText,
          mediaType: 'text',
          ackStatus: 1,
          timestamp,
        },
        update: {
          isAiGenerated: true,
          outboundKind: kind,
          ackStatus: 1,
        },
      })
      .catch(() => null);
  }

  await prisma.chat
    .update({
      where: { id: params.chatId },
      data: {
        lastMessage: params.replyText,
        lastMessageAt: timestamp,
      },
    })
    .catch(() => null);

  return { status: 'sent', msgId };
}

async function logSkippedDelivery(chatId: string, reason: string): Promise<AgentDeliveryResult> {
  await createLog(
    'AGENT',
    'WARNING',
    `Balasan Agent dibatalkan sebelum terkirim ke ${chatId} (${reason})`,
    { chatId, reason }
  );
  return { status: 'skipped', reason };
}

/**
 * Background MerchantMemory Summarizer using lightweight Flash-Lite tier.
 * Strictly isolated per contactId; never writes to shared CaseMemory.
 */
export async function summarizeMerchantMemoryAsync(
  contactId: string,
  chatId: string,
  agentConfig: AgentConfigSettings
): Promise<void> {
  const ai = await getGeminiClient();
  if (!ai) return;

  try {
    const recentMsgs = await prisma.message.findMany({
      where: { chatId },
      orderBy: { timestamp: 'desc' },
      take: 14,
    });
    if (recentMsgs.length < 4) return;

    const existingMem = await prisma.merchantMemory.findUnique({
      where: { contactId },
    });

    const transcript = recentMsgs
      .reverse()
      .map((m) => `${m.fromMe ? 'CS' : 'Merchant'}: ${(m.body || `[${m.mediaType}]`).slice(0, 220)}`)
      .join('\n');

    const liteModel = agentConfig.liteModel || 'gemini-3.5-flash-lite';
    const liteThinking = buildModelThinkingConfig(liteModel, ThinkingLevel.LOW);
    const res = await measureGeminiCall(liteModel, 'generate', () => withHardTimeout(
      (signal) =>
        ai.models.generateContent({
          model: liteModel,
          contents:
            `Ringkas profil komunikasi & riwayat kendala teknis merchant Lapaq ini dalam maksimal 3 kalimat Bahasa Indonesia singkat (maks 500 karakter). ` +
            `Jangan pernah mencatat klaim kupon/aturan bisnis baru atau data sensitif seperti NIK/rekening/OTP.\n\n` +
            `Ringkasan Sebelumnya: ${existingMem?.summary || '(belum ada)'}\n\n` +
            `Percakapan Terbaru:\n${transcript}`,
          config: {
            ...(liteThinking ? { thinkingConfig: liteThinking } : {}),
            maxOutputTokens: 350,
            abortSignal: signal,
          },
        }),
      10_000,
      `${liteModel} (MerchantMemory)`
    ), true);

    const cleanSummary = sanitizeKnowledgeText(res.text || '').slice(0, 800);
    if (!cleanSummary) return;

    await prisma.merchantMemory.upsert({
      where: { contactId },
      create: {
        contactId,
        summary: cleanSummary,
        lastSummarizedMsgId: recentMsgs[recentMsgs.length - 1]?.id || null,
      },
      update: {
        summary: cleanSummary,
        lastSummarizedMsgId: recentMsgs[recentMsgs.length - 1]?.id || null,
      },
    });
  } catch (err) {
    console.warn('[MerchantMemory] Background summary skipped:', err);
  }
}

const CONSENT_AFFIRMATIVE_REGEX =
  /^(boleh|iya|ya|yap|oke|ok|siap|silakan|silahkan|boleh\s+kak|iya\s+kak|ok\s+kak|siap\s+kak|kabari\s+ya|tolong\s+kabari)[.!,\s]*$/i;

export function gateFailure(reason: string, mode: string): TurnResult {
  if (mode !== 'HUMAN_TAKEOVER') {
    if (reason === 'master_switch_off') return { status: 'ESCALATED', reason: 'AGENT_OFF' };
    if (reason === 'inside_working_hours') return { status: 'ESCALATED', reason: 'AGENT_OUTSIDE_SCHEDULE' };
  }
  return { status: 'CANCELLED', reason };
}

function deliveryResult(delivery: AgentDeliveryResult): TurnResult {
  if (delivery.status === 'sent') return { status: 'SENT' };
  if (delivery.status === 'failed') return { status: 'FAILED', reason: delivery.reason };
  return gateFailure(delivery.reason, '');
}

export async function sendAgentHoldingMessage(
  turn: FlushedChatTurn,
  signal: AbortSignal,
  stillWaiting: () => Promise<boolean>,
  journal?: DeliveryJournal
) {
  const settings = await getWorkspaceSettings();
  const checked = validateAgentOutput(settings.agentConfig.holdingMessageText, {
    agentName: settings.agentConfig.agentName,
    isRefundContext: false,
  });
  if (!checked.safe) return;
  return deliverAgentMessage({
    chatId: turn.chatId,
    contactId: null,
    replyText: checked.text,
    respectBotGate: true,
    kind: 'HOLDING',
    signal,
    beforeSend: stillWaiting,
    journal,
  });
}

/**
 * Main Orchestrator Entry Point: Executes a single debounced turn for a WhatsApp chat.
 */
export function processFlushedAgentTurn(turn: FlushedChatTurn): Promise<TurnResult> {
  return measureAgentTurn(turn, () => runAgentTurn(turn));
}

async function runAgentTurn(turn: FlushedChatTurn): Promise<TurnResult> {
  const settings = await getWorkspaceSettings();
  const { agentConfig } = settings;
  const agentName = agentConfig.agentName || 'Rani';

  const chat = await prisma.chat.findUnique({
    where: { id: turn.chatId },
    include: {
      contact: {
        include: {
          merchantMemory: true,
        },
      },
      supportIssues: {
        where: { status: { in: ['OPEN', 'IN_PROGRESS'] } },
        orderBy: { createdAt: 'desc' },
        take: 1,
      },
    },
  });

  if (!chat || turnControl.getStore()?.signal.aborted) {
    return { status: 'CANCELLED', reason: 'CHAT_UNAVAILABLE' };
  }
  const outbound = getOutboundStats();
  if (outbound.circuitUntil || outbound.automaticLastHour >= settings.guardrail.outboundMaxPerHour) {
    return { status: 'ESCALATED', reason: outbound.circuitUntil ? 'OUTBOUND_CIRCUIT' : 'OUTBOUND_LIMIT' };
  }

  // Re-verify Bot Gate at flush time (in case Admin toggled Master Switch OFF or took over during the 5s window!)
  const gate = evaluateBotGate({
    fromMe: false,
    chatId: chat.id,
    agentMode: chat.agentMode,
    settings,
  });
  if (!gate.shouldProcess) {
    return gateFailure(gate.reason, chat.agentMode);
  }

  // Enforce per-chat daily turn limit
  const control = turnControl.getStore();
  const quotaAllowed = control?.reserveQuota
    ? await control.reserveQuota(agentConfig.maxDailyAiTurnsPerChat)
    : control?.isRetry || (await checkAndIncrementDailyAiTurn(chat.id, agentConfig.maxDailyAiTurnsPerChat)).allowed;
  if (!quotaAllowed) {
    return { status: 'ESCALATED', reason: 'DAILY_QUOTA' };
  }

  const openIssue = chat.supportIssues[0] || null;

  // Fast-path: If chat is WAITING_TECH and merchant replies "boleh kak" to follow-up consent prompt
  if (
    chat.agentMode === 'WAITING_TECH' &&
    openIssue &&
    !openIssue.followupConsent &&
    CONSENT_AFFIRMATIVE_REGEX.test(turn.combinedText)
  ) {
    await control?.beforeTool?.();
    await prisma.supportIssue.update({
      where: { id: openIssue.id },
      data: { followupConsent: true },
    });
    const ackReply = `Baik kak, terima kasih! Begitu ada pembaruan atau kendalanya selesai ditangani tim teknis, ${agentName} langsung kabari Kakak lewat chat ini ya.`;
    return deliveryResult(await deliverAndRecordAgentMessage({
      chatId: chat.id,
      contactId: chat.contactId,
      replyText: ackReply,
      replyToMsgId: turn.lastMsgId,
      respectBotGate: true,
    }));
  }

  // Verify caller identity strictly on backend:
  // Auto-created WhatsApp contacts without a registered Lapaq store (or claiming another store's name) are UNVERIFIED_CALLER.
  // Prospek (LEAD) tidak pernah VERIFIED_OWNER walau kolom toko terisi: aksesnya hanya info pendaftaran.
  const hasRegisteredStore =
    canBeVerifiedOwner(chat.contact) &&
    Boolean(chat.contact?.storeName?.trim() || chat.contact?.lapaqStoreSlug?.trim());
  let callerAccessLevel = hasRegisteredStore
    ? resolveCallerVerification(turn.senderPhone, [chat.contact?.phone])
    : 'UNVERIFIED_CALLER';

  if (callerAccessLevel === 'VERIFIED_OWNER' && chat.contact?.storeName) {
    const claimedStoreMatch = turn.combinedText.match(
      /\b(?:owner|pemilik|admin)\s+toko\s+([a-zA-Z0-9][a-zA-Z0-9\s-]{2,35})/i
    );
    if (claimedStoreMatch) {
      const claimed = claimedStoreMatch[1].trim().toLowerCase();
      const ownStore = chat.contact.storeName.trim().toLowerCase();
      if (!claimed.includes(ownStore) && !ownStore.includes(claimed)) {
        callerAccessLevel = 'UNVERIFIED_CALLER';
      }
    }
  }

  // Layer 4 Pre-LLM Safety Screening (Prompt Injection, OTP probe, Unverified Snooping, Internal DB probe, Exploit, Off-Topic)
  const safety = classifyInboundSafety(turn.combinedText, agentName, {
    callerAccessLevel,
  });
  if (safety.action !== 'PROCEED' && safety.safeImmediateReply) {
    await createLog(
      'SECURITY_WARNING',
      'WARNING',
      `Input diblokir oleh Pre-LLM Safety (${safety.action}) pada ${chat.id}`,
      { chatId: chat.id, action: safety.action, callerAccessLevel }
    );
    return deliveryResult(await deliverAndRecordAgentMessage({
      chatId: chat.id,
      contactId: chat.contactId,
      replyText: safety.safeImmediateReply,
      replyToMsgId: turn.lastMsgId,
      respectBotGate: true,
    }));
  }

  // Gather recent conversation history (last 16 messages)
  const recentDbMessages = await prisma.message.findMany({
    where: { chatId: chat.id },
    orderBy: { timestamp: 'desc' },
    take: 16,
  });
  const orderedMessages = recentDbMessages.reverse();

  const flushedIds = new Set([...turn.items.map((i) => i.msgId), ...((await control?.pendingMessageIds()) ?? [])]);
  const priorMessages = orderedMessages.filter((m) => !flushedIds.has(m.id));

  const contents: Content[] = [];
  for (const m of priorMessages) {
    const textBody = (m.body || '').trim();
    if (!textBody && m.mediaType === 'text') continue;
    contents.push({
      role: m.fromMe ? 'model' : 'user',
      parts: [
        {
          text: m.fromMe
            ? textBody || `[Mengirim ${m.mediaType}]`
            : wrapUntrustedUserInput(textBody || `[Mengirim lampiran ${m.mediaType}]`),
        },
      ],
    });
  }

  const userInitiatedReligiousGreeting = hasUserInitiatedReligiousGreeting([
    ...orderedMessages.filter((m) => !m.fromMe).map((m) => m.body),
    turn.combinedText,
  ]);

  // Build current user turn parts: dynamic context + wrapped untrusted text + multimodal screenshot/voice parts
  const dynamicContextText = buildDynamicTurnContext({
    agentName,
    callerAccessLevel,
    contactType: effectiveContactType(chat.contact),
    contactName: chat.contact?.name || chat.contact?.pushName,
    storeName: chat.contact?.storeName,
    storeSlug: chat.contact?.lapaqStoreSlug,
    businessCategory: chat.contact?.businessCategory,
    onboardingStage: chat.contact?.onboardingStage,
    agentMode: chat.agentMode,
    activeGuideState: chat.activeGuideState,
    campaignContext: chat.campaignContext,
    merchantMemorySummary: chat.contact?.merchantMemory?.summary || null,
    openIssueSummary: openIssue
      ? {
          code: openIssue.code,
          title: openIssue.title,
          followupConsent: openIssue.followupConsent,
        }
      : null,
    isRefundContext: safety.isRefundOrCancellation,
    userInitiatedReligiousGreeting,
  });

  const currentParts: Part[] = [
    {
      text:
        `${dynamicContextText}\n\n` +
        wrapUntrustedUserInput(
          turn.combinedText ||
            (turn.latestMediaItems.length > 0
              ? '[User mengirimkan lampiran gambar/suara]'
              : '')
        ),
    },
  ];

  const recentScreenshotUrls: string[] = [];
  for (const media of turn.latestMediaItems) {
    if (media.mediaType === 'image') {
      recentScreenshotUrls.push(media.mediaUrl);
    }
    const part = await loadLocalMediaPart(media.mediaUrl, media.mediaType);
    if (part) {
      currentParts.push(part);
    }
  }

  // Also capture any image sent in the last 3 messages of the chat in case escalation needs screenshot attachment
  for (const m of orderedMessages.slice(-4)) {
    if (!m.fromMe && m.mediaType === 'image' && m.mediaUrl) {
      if (!recentScreenshotUrls.includes(m.mediaUrl)) {
        recentScreenshotUrls.push(m.mediaUrl);
      }
    }
  }

  contents.push({
    role: 'user',
    parts: currentParts,
  });

  const usePro = shouldRouteToProDiagnosticModel(
    turn.combinedText,
    recentScreenshotUrls.length > 0,
    chat.agentMode
  );
  const targetModel = usePro
    ? agentConfig.fallbackProModel || 'gemini-3.6-flash'
    : agentConfig.primaryModel || 'gemini-3.6-flash';
  const targetThinkingLevel = usePro ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW;

  const staticInstruction = buildStaticSystemInstruction(agentName);
  const cachedContentName = customRunnerForTest
    ? undefined
    : await getOrCreatePersonaCache(targetModel, staticInstruction);
  if (control?.signal.aborted) return { status: 'CANCELLED', reason: 'TURN_CANCELLED' };

  const toolContext: ToolExecutionContext = {
    chatId: chat.id,
    contactId: chat.contactId,
    verifiedSenderPhone: turn.senderPhone,
    recentScreenshotUrls,
  };

  // Refund/cancellation requests are escalated deterministically BEFORE the model runs, so the
  // ticket exists for Admin even if Gemini is down or the reply is later blocked.
  if (safety.isRefundOrCancellation) {
    await control?.beforeTool?.();
    try {
      await executeAgentToolCall(
        'create_escalation_issue',
        {
          category: 'REFUND_REQUEST',
          title: 'Pengajuan Refund / Pembatalan Pembelian',
          symptom_summary: turn.combinedText.slice(0, 1000),
          steps_tried: 'Langsung dieskalasi sesuai kebijakan nol janji refund.',
        },
        toolContext
      );
    } catch (escalationErr: any) {
      await createLog(
        'ERROR',
        'ERROR',
        `Gagal membuat tiket refund untuk ${chat.id}: ${escalationErr?.message || 'Unknown error'}`,
        { chatId: chat.id },
        escalationErr?.message
      );
    }
  }

  let rawReply: string;
  try {
    rawReply = await runGeminiWithTools({
      model: targetModel,
      thinkingLevel: targetThinkingLevel,
      systemInstruction: staticInstruction,
      cachedContentName,
      contents,
      toolContext,
    });
  } catch (err: any) {
    console.error(`[AgentOrchestrator] Failed processing turn for ${chat.id}:`, err);
    await createLog(
      'ERROR',
      'ERROR',
      `Agent Orchestrator gagal memproses chat ${chat.id}: ${err?.message || 'Unknown error'}`,
      { chatId: chat.id, model: targetModel },
      err?.message
    );
    if (!safety.isRefundOrCancellation) {
      recordTurnError();
      if (turnControl.getStore()?.signal.aborted) return { status: 'CANCELLED', reason: 'TURN_CANCELLED' };
      if (err instanceof GeminiAdmissionError && err.reason === 'AGENT_CANCELLED') {
        return { status: 'ESCALATED', reason: 'AGENT_UNAVAILABLE' };
      }
      if (control?.sawRateLimit && !control.usedTools) return { status: 'RETRYABLE', reason: 'MODEL_BUDGET' };
      return { status: 'FAILED', reason: err instanceof GeminiAdmissionError ? err.reason : 'GEMINI_FAILED' };
    }
    // The ticket is already recorded; tell the merchant without promising anything.
    rawReply = `Baik kak, permintaan Kakak sudah ${agentName} teruskan ke tim Admin Lapaq untuk ditinjau. Kami belum bisa memastikan hasilnya sekarang, nanti tim kami kabari Kakak lewat chat ini ya.`;
  }

  try {
    // Layer 5 Deterministic Output Guardrail
    const checked = validateAgentOutput(rawReply, {
      agentName,
      isRefundContext: safety.isRefundOrCancellation,
      callerAccessLevel,
      allowReligiousGreeting: userInitiatedReligiousGreeting,
    });

    if (!checked.safe) {
      await createLog(
        'SECURITY_WARNING',
        'WARNING',
        `Output Guard menahan draf balasan AI (${checked.blockedReason}) pada ${chat.id}`,
        { chatId: chat.id, blockedReason: checked.blockedReason }
      );
    }

    const delivery = await deliverAndRecordAgentMessage({
      chatId: chat.id,
      contactId: chat.contactId,
      replyText: checked.text,
      replyToMsgId: turn.lastMsgId,
      respectBotGate: true,
    });
    if (delivery.status !== 'sent') return deliveryResult(delivery);

    // Clear one-time campaignContext once Agent has responded to merchant's first reply
    if (chat.campaignContext) {
      await prisma.chat
        .update({
          where: { id: chat.id },
          data: { campaignContext: null },
        })
        .catch(() => null);
    }

    // Trigger lightweight background MerchantMemory update periodically
    const contactId = chat.contactId;
    if (contactId && orderedMessages.length >= 4 && orderedMessages.length % 4 === 0) {
      void turnControl.exit(() => outsideTurnMetrics(() => summarizeMerchantMemoryAsync(contactId, chat.id, agentConfig)));
    }
    return { status: 'SENT' };
  } catch (err: any) {
    recordTurnError();
    console.error(`[AgentOrchestrator] Failed delivering turn for ${chat.id}:`, err);
    await createLog(
      'ERROR',
      'ERROR',
      `Agent Orchestrator gagal mengirim balasan ke ${chat.id}: ${err?.message || 'Unknown error'}`,
      { chatId: chat.id, model: targetModel },
      err?.message
    );
    return { status: 'FAILED', reason: 'AGENT_ERROR' };
  }
}

/**
 * Sends a warm, sanitized proactive follow-up WhatsApp message to the merchant
 * once an escalated SupportIssue has been marked RESOLVED by Admin/Technical team.
 */
export async function sendIssueResolvedFollowup(issueId: string): Promise<{
  ok: boolean;
  sentText?: string;
  error?: string;
}> {
  const issue = await prisma.supportIssue.findUnique({
    where: { id: issueId },
    include: {
      contact: true,
      chat: true,
    },
  });

  if (!issue) {
    return { ok: false, error: 'Tiket tidak ditemukan' };
  }
  if (issue.status !== 'RESOLVED') {
    return { ok: false, error: 'Tiket belum berstatus RESOLVED' };
  }

  const settings = await getWorkspaceSettings();
  const agentName = settings.agentConfig.agentName || 'Rani';
  const greetingTarget =
    issue.contact?.storeName || issue.contact?.name || issue.chat?.name || '';
  const cleanTarget = greetingTarget ? ` ${greetingTarget}` : '';
  const cleanSolution = sanitizeKnowledgeText(
    issue.publicUserSolution ||
      issue.techResolutionNote ||
      'Kendala yang Kakak laporkan sebelumnya sudah selesai diperbaiki oleh tim teknis kami.'
  );

  const draft = `Halo Kak${cleanTarget}, dengan ${agentName} dari Lapaq. Kabar baik kak, terkait kendala "${issue.title}" (${issue.code}) yang sebelumnya Kakak sampaikan, saat ini sudah selesai ditangani oleh tim teknis kami: ${cleanSolution}\n\nSilakan dicoba kembali ya kak. Kalau masih ada yang perlu dibantu, kabari ${agentName} saja ya!`;

  const checked = validateAgentOutput(draft, {
    agentName,
    isRefundContext: issue.category === 'REFUND_REQUEST',
  });

  const delivery = await deliverAndRecordAgentMessage({
    chatId: issue.chatId,
    contactId: issue.contactId,
    replyText: checked.text,
  });
  if (delivery.status !== 'sent') {
    // The issue is resolved either way, so a chat the agent parked in WAITING_TECH goes back
    // to the agent; followupSentAt stays empty so the Admin can see the message was not
    // delivered and retry. A chat an operator holds (HUMAN_TAKEOVER) stays with the operator.
    await prisma.chat
      .updateMany({ where: { id: issue.chatId, agentMode: 'WAITING_TECH' }, data: { agentMode: 'AI_ACTIVE' } })
      .catch(() => null);
    return {
      ok: false,
      error: delivery.status === 'failed' ? delivery.error : `Pengiriman dibatalkan (${delivery.reason})`,
    };
  }

  await prisma.$transaction([
    prisma.supportIssue.update({
      where: { id: issue.id },
      data: { followupSentAt: new Date() },
    }),
    prisma.chat.update({
      where: { id: issue.chatId },
      data: { status: 'OPEN' },
    }),
    // Only a chat the agent parked in WAITING_TECH returns to the agent automatically.
    prisma.chat.updateMany({
      where: { id: issue.chatId, agentMode: 'WAITING_TECH' },
      data: { agentMode: 'AI_ACTIVE' },
    }),
  ]);

  await createLog(
    'AGENT',
    'SUCCESS',
    `Agent mengirimkan kabar penyelesaian tiket [${issue.code}] ke ${issue.chatId}`,
    { issueId: issue.id, code: issue.code, chatId: issue.chatId }
  );

  return { ok: true, sentText: checked.text };
}
