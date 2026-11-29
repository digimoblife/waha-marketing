import { NextResponse } from 'next/server';
import { getTurnQueueStats } from '@/lib/agent/debouncer';
import { getGeminiAdmissionStats } from '@/lib/agent/gemini-limiter';
import { getOutboundStats } from '@/lib/outbound-pacer';
import { getWorkspaceSettings } from '@/lib/settings';

export const dynamic = 'force-dynamic';

export async function GET() {
  const settings = await getWorkspaceSettings();
  return NextResponse.json({
    queue: { ...getTurnQueueStats(), limit: settings.agentConfig.maxConcurrentTurns },
    gemini: getGeminiAdmissionStats(),
    outbound: { ...getOutboundStats(), hourlyLimit: settings.guardrail.outboundMaxPerHour },
  });
}
