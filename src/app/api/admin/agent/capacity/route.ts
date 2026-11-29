import { NextResponse } from 'next/server';
import { getStoredQueueStats } from '@/lib/agent/turn-worker';
import { getGeminiAdmissionStats } from '@/lib/agent/gemini-limiter';
import { getOutboundStats } from '@/lib/outbound-pacer';
import { getWorkspaceSettings } from '@/lib/settings';

export const dynamic = 'force-dynamic';

export async function GET() {
  const [settings, queue] = await Promise.all([getWorkspaceSettings(), getStoredQueueStats()]);
  return NextResponse.json({
    queue: { ...queue, limit: settings.agentConfig.maxConcurrentTurns },
    gemini: getGeminiAdmissionStats(),
    outbound: { ...getOutboundStats(), hourlyLimit: settings.guardrail.outboundMaxPerHour },
  });
}
