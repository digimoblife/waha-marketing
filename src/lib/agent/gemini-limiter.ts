import { setTimeout as sleep } from 'node:timers/promises';
import { getWorkspaceSettings, isOutsideWorkingHours } from '@/lib/settings';
import { createLog } from '@/lib/logger';
import { turnControl } from './turn-control';

export class GeminiAdmissionError extends Error {
  readonly reason: 'MODEL_BUDGET' | 'AGENT_CANCELLED';

  constructor(reason: 'MODEL_BUDGET' | 'AGENT_CANCELLED') {
    super(reason);
    this.reason = reason;
  }
}

export function isGeminiRateLimit(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { status, code, message } = error as Record<string, unknown>;
  return [status, code].some((value) => value === 429 || value === '429' || value === 'RESOURCE_EXHAUSTED')
    || (typeof message === 'string' && /RESOURCE_EXHAUSTED|\b429\b/i.test(message));
}

const shared = globalThis as typeof globalThis & {
  geminiAdmission?: { attempts: number[]; cooldownUntil: number; strikes: number };
};
const state = shared.geminiAdmission ??= { attempts: [], cooldownUntil: 0, strikes: 0 };

export async function withGeminiAdmission<T>(call: (signal: AbortSignal) => Promise<T>, background = false): Promise<T> {
  const control = turnControl.getStore();
  const deadline = control?.modelDeadline ?? Date.now() + 60_000;
  for (;;) {
    const { agentConfig, slaHours } = await getWorkspaceSettings();
    const now = Date.now();
    if (control?.signal.aborted || ((control || background) && (
      agentConfig.masterSwitch === 'OFF'
      || (agentConfig.masterSwitch === 'ON_OUTSIDE_HOURS'
        && !isOutsideWorkingHours(new Date(), slaHours.workStart, slaHours.workEnd))
    ))) throw new GeminiAdmissionError('AGENT_CANCELLED');
    if (now >= deadline) throw new GeminiAdmissionError('MODEL_BUDGET');
    state.attempts = state.attempts.filter((at) => at > now - 60_000);
    const limit = agentConfig.geminiRpmLimit;
    const effectiveLimit = background ? Math.max(1, Math.floor(limit / 2)) : limit;
    const nextToken = state.attempts.length >= effectiveLimit
      ? state.attempts[state.attempts.length - effectiveLimit] + 60_000 : now;
    const next = Math.max(state.cooldownUntil, nextToken);
    if (next <= now) {
      state.attempts.push(now);
      break;
    }
    await sleep(Math.min(next - now, deadline - now, 250), undefined, { signal: control?.signal });
  }
  try {
    const timeout = AbortSignal.timeout(Math.max(1, deadline - Date.now()));
    const signal = control ? AbortSignal.any([control.signal, timeout]) : timeout;
    const reply = await call(signal);
    if (Date.now() >= state.cooldownUntil) state.strikes = 0;
    return reply;
  } catch (error) {
    if (isGeminiRateLimit(error)) {
      if (control) control.sawRateLimit = true;
      const delay = Math.min(30_000, 10_000 * 2 ** Math.min(state.strikes++, 2) + Math.random() * 2000);
      const now = Date.now();
      const starting = state.cooldownUntil <= now;
      state.cooldownUntil = Math.max(state.cooldownUntil, now + delay);
      if (starting) {
        void createLog('AGENT', 'WARNING', 'Panggilan Gemini dijeda sementara', { cooldownMs: Math.round(delay) });
      }
    }
    throw error;
  }
}

export function getGeminiAdmissionStats() {
  return { cooldownUntil: state.cooldownUntil > Date.now() ? state.cooldownUntil : null };
}
