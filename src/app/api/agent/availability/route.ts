import { NextResponse } from 'next/server';
import { getWorkspaceSettings } from '@/lib/settings';
import { evaluateBotGate } from '@/lib/agent/security-guard';
import { hasGeminiApiKey } from '@/lib/agent/embeddings';
import { getGeminiAdmissionStats } from '@/lib/agent/gemini-limiter';
import { getOutboundStats } from '@/lib/outbound-pacer';

export const dynamic = 'force-dynamic';

export async function GET() {
  const [settings, hasKey] = await Promise.all([getWorkspaceSettings(), hasGeminiApiKey()]);
  const gate = evaluateBotGate({ fromMe: false, chatId: 'availability', agentMode: 'AI_ACTIVE', settings });
  const outbound = getOutboundStats();
  let reason: string | null = null;
  if (!gate.shouldProcess) {
    reason = gate.reason === 'master_switch_off' ? 'AGENT_OFF' : 'AGENT_OUTSIDE_SCHEDULE';
  } else if (!hasKey) reason = 'AGENT_UNAVAILABLE';
  else if (outbound.circuitUntil) reason = 'OUTBOUND_CIRCUIT';
  else if (outbound.automaticLastHour >= settings.guardrail.outboundMaxPerHour) reason = 'OUTBOUND_LIMIT';
  else if (getGeminiAdmissionStats().cooldownUntil) reason = 'MODEL_BUDGET';
  return NextResponse.json({ available: !reason, reason });
}
