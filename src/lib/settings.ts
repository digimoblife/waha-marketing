import { prisma } from './prisma';

export interface GuardrailSettings {
  maxDailyMessages: number;
  minDelaySec: number;
  maxRecipientsPerCampaign: number;
  circuitBreakerErrors: number;
  outboundMinGapSec: number;
  outboundJitterSec: number;
  outboundMaxPerHour: number;
  /** Workspace Outreach: maksimal kontak yang dihubungi lewat broadcast per hari (semua nomor Outreach). */
  outreachDailyLimit: number;
}

export interface SlaHoursSettings {
  slaMinutes: number;
  assignMode: 'MANUAL' | 'ROUND_ROBIN';
  awayEnabled: boolean;
  workStart: string; // "08:00"
  workEnd: string;   // "17:00"
  awayMessage: string;
}

export type BotMasterSwitch = 'OFF' | 'ON_ALWAYS' | 'ON_OUTSIDE_HOURS';
export type LapaqConnectorMode = 'STANDALONE' | 'SANDBOX_API' | 'PRODUCTION_API';

export type DefaultChatAgentMode = 'AI_ACTIVE' | 'HUMAN_TAKEOVER';

export interface AgentConfigSettings {
  masterSwitch: BotMasterSwitch;
  defaultChatAgentMode: DefaultChatAgentMode;
  agentName: string;
  debounceMs: number;
  maxConcurrentTurns: number;
  geminiRpmLimit: number;
  maxQueueWaitSec: number;
  holdingMessageAfterSec: number;
  holdingMessageText: string;
  turnModelBudgetMs: number;
  maxDailyAiTurnsPerChat: number;
  primaryModel: string;
  fallbackProModel: string;
  liteModel: string;
  embeddingModel: string;
  lapaqConnectorMode: LapaqConnectorMode;
  lapaqInternalApiUrl: string;
  autoFollowupOnIssueResolved: boolean;
}

export interface WorkspaceSettings {
  guardrail: GuardrailSettings;
  slaHours: SlaHoursSettings;
  masterTags: string[];
  agentConfig: AgentConfigSettings;
}

export const DEFAULT_SETTINGS: WorkspaceSettings = {
  guardrail: {
    maxDailyMessages: 500,
    minDelaySec: 10,
    maxRecipientsPerCampaign: 150,
    circuitBreakerErrors: 5,
    outboundMinGapSec: 5,
    outboundJitterSec: 3,
    outboundMaxPerHour: 300,
    outreachDailyLimit: 25,
  },
  slaHours: {
    slaMinutes: 15,
    assignMode: 'MANUAL',
    awayEnabled: false,
    workStart: '08:00',
    workEnd: '17:00',
    awayMessage:
      'Halo Kak, terima kasih sudah menghubungi tim kami. Saat ini di luar jam operasional (08:00-17:00 WIB). Pesan Anda sudah kami catat dan akan segera kami balas di jam kerja berikutnya.',
  },
  masterTags: [
    'VIP',
    'Follow Up',
    'Aktif',
    'Onboarding',
    'Merchant Utama',
    'Perlu Verifikasi',
  ],
  agentConfig: {
    masterSwitch: 'OFF',
    defaultChatAgentMode: 'AI_ACTIVE',
    agentName: 'Rani',
    debounceMs: 5000,
    maxConcurrentTurns: 3,
    geminiRpmLimit: 60,
    maxQueueWaitSec: 300,
    holdingMessageAfterSec: 45,
    holdingMessageText: "Siap Kak, pesannya sudah kami terima. Mohon ditunggu sebentar ya, kami cek dulu 🙏",
    turnModelBudgetMs: 60000,
    maxDailyAiTurnsPerChat: 40,
    primaryModel: 'gemini-3.6-flash',
    fallbackProModel: 'gemini-3.6-flash',
    liteModel: 'gemini-3.5-flash-lite',
    embeddingModel: 'gemini-embedding-2',
    lapaqConnectorMode: 'STANDALONE',
    lapaqInternalApiUrl: '',
    autoFollowupOnIssueResolved: false,
  },
};

const DEPRECATED_MODEL_MIGRATIONS: Record<string, string> = {
  'gemini-2.5-flash': 'gemini-3.8-flash',
  'gemini-2.0-flash': 'gemini-3.8-flash',
  'gemini-2.5-pro': 'gemini-4-argon',
  'gemini-1.5-pro': 'gemini-4-argon',
  'gemini-2.5-flash-lite': 'gemini-3.5-flash-lite',
  'gemini-2.0-flash-lite': 'gemini-3.5-flash-lite',
};

function normalizeActiveModelId(modelId: unknown, fallback: string): string {
  const clean = String(modelId || '').trim();
  if (!clean) return fallback;
  return DEPRECATED_MODEL_MIGRATIONS[clean] || clean;
}

function bounded(value: unknown, fallback: number, min: number, max: number): number {
  const number = typeof value === 'number' || (typeof value === 'string' && value.trim())
    ? Number(value)
    : NaN;
  return Number.isFinite(number) ? Math.max(min, Math.min(max, Math.trunc(number))) : fallback;
}

function normalizeQueueSettings(raw: Partial<AgentConfigSettings>) {
  return {
    maxConcurrentTurns: bounded(raw.maxConcurrentTurns, 3, 1, 20),
    geminiRpmLimit: bounded(raw.geminiRpmLimit, 60, 5, 2000),
    maxQueueWaitSec: bounded(raw.maxQueueWaitSec, 300, 60, 1800),
    holdingMessageAfterSec: bounded(raw.holdingMessageAfterSec, 45, 0, 300),
    holdingMessageText: String(raw.holdingMessageText ?? '').trim().slice(0, 300)
      || DEFAULT_SETTINGS.agentConfig.holdingMessageText,
    turnModelBudgetMs: bounded(raw.turnModelBudgetMs, 60000, 5000, 180000),
  };
}

function normalizeOutboundSettings(raw: Partial<GuardrailSettings>) {
  return {
    outboundMinGapSec: bounded(raw.outboundMinGapSec, 5, 2, 30),
    outboundJitterSec: bounded(raw.outboundJitterSec, 3, 0, 10),
    outboundMaxPerHour: bounded(raw.outboundMaxPerHour, 300, 30, 2000),
  };
}

export async function getWorkspaceSettings(db: Pick<typeof prisma, 'appSetting'> = prisma): Promise<WorkspaceSettings> {
  try {
    const rows = await db.appSetting.findMany();
    const map = new Map<string, any>();
    for (const r of rows) {
      try {
        map.set(r.key, JSON.parse(r.value));
      } catch {
        // ignore malformed setting
      }
    }

    return {
      guardrail: {
        ...DEFAULT_SETTINGS.guardrail,
        ...(map.get('guardrail') || {}),
        ...normalizeOutboundSettings(map.get('guardrail') || {}),
      },
      slaHours: {
        ...DEFAULT_SETTINGS.slaHours,
        ...(map.get('sla_hours') || {}),
      },
      masterTags: Array.isArray(map.get('master_tags'))
        ? map.get('master_tags')
        : DEFAULT_SETTINGS.masterTags,
      agentConfig: (() => {
        const stored = map.get('agent_config') || {};
        return {
          ...DEFAULT_SETTINGS.agentConfig,
          ...stored,
          ...normalizeQueueSettings(stored),
          primaryModel: normalizeActiveModelId(
            stored.primaryModel,
            DEFAULT_SETTINGS.agentConfig.primaryModel
          ),
          fallbackProModel: normalizeActiveModelId(
            stored.fallbackProModel,
            DEFAULT_SETTINGS.agentConfig.fallbackProModel
          ),
          liteModel: normalizeActiveModelId(
            stored.liteModel,
            DEFAULT_SETTINGS.agentConfig.liteModel
          ),
          embeddingModel: normalizeActiveModelId(
            stored.embeddingModel,
            DEFAULT_SETTINGS.agentConfig.embeddingModel
          ),
        };
      })(),
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

type SettingsPatch = {
  [Key in keyof WorkspaceSettings]?: WorkspaceSettings[Key] extends unknown[]
    ? WorkspaceSettings[Key] : Partial<WorkspaceSettings[Key]>;
};

export async function saveWorkspaceSettings(partial: SettingsPatch) {
  const updates: Array<Promise<any>> = [];

  if (partial.guardrail) {
    const guardrail = { ...(await getWorkspaceSettings()).guardrail, ...partial.guardrail };
    const clean: GuardrailSettings = {
      ...normalizeOutboundSettings(guardrail),
      maxDailyMessages: Math.max(10, Math.min(10000, Number(guardrail.maxDailyMessages) || 500)),
      minDelaySec: Math.max(3, Math.min(300, Number(guardrail.minDelaySec) || 10)),
      maxRecipientsPerCampaign: Math.max(1, Math.min(2000, Number(guardrail.maxRecipientsPerCampaign) || 150)),
      circuitBreakerErrors: Math.max(1, Math.min(50, Number(guardrail.circuitBreakerErrors) || 5)),
      outreachDailyLimit: Math.max(1, Math.min(1000, Number(guardrail.outreachDailyLimit) || 25)),
    };
    updates.push(
      prisma.appSetting.upsert({
        where: { key: 'guardrail' },
        create: { key: 'guardrail', value: JSON.stringify(clean) },
        update: { value: JSON.stringify(clean) },
      })
    );
  }

  if (partial.slaHours) {
    const sla = { ...(await getWorkspaceSettings()).slaHours, ...partial.slaHours };
    const clean: SlaHoursSettings = {
      slaMinutes: Math.max(1, Math.min(1440, Number(sla.slaMinutes) || 15)),
      assignMode: sla.assignMode === 'ROUND_ROBIN' ? 'ROUND_ROBIN' : 'MANUAL',
      awayEnabled: Boolean(sla.awayEnabled),
      workStart: /^\d{2}:\d{2}$/.test(sla.workStart || '') ? sla.workStart : '08:00',
      workEnd: /^\d{2}:\d{2}$/.test(sla.workEnd || '') ? sla.workEnd : '17:00',
      awayMessage: String(sla.awayMessage || DEFAULT_SETTINGS.slaHours.awayMessage).trim(),
    };
    updates.push(
      prisma.appSetting.upsert({
        where: { key: 'sla_hours' },
        create: { key: 'sla_hours', value: JSON.stringify(clean) },
        update: { value: JSON.stringify(clean) },
      })
    );
  }

  if (Array.isArray(partial.masterTags)) {
    const cleanTags = Array.from(
      new Set(partial.masterTags.map((t) => String(t).trim()).filter(Boolean))
    );
    updates.push(
      prisma.appSetting.upsert({
        where: { key: 'master_tags' },
        create: { key: 'master_tags', value: JSON.stringify(cleanTags) },
        update: { value: JSON.stringify(cleanTags) },
      })
    );
  }

  if (partial.agentConfig) {
    const current = (await getWorkspaceSettings()).agentConfig;
    const raw = { ...current, ...partial.agentConfig };
    const validSwitches: BotMasterSwitch[] = ['OFF', 'ON_ALWAYS', 'ON_OUTSIDE_HOURS'];
    const validModes: LapaqConnectorMode[] = ['STANDALONE', 'SANDBOX_API', 'PRODUCTION_API'];

    const cleanAgent: AgentConfigSettings = {
      ...normalizeQueueSettings(raw),
      masterSwitch: validSwitches.includes(raw.masterSwitch) ? raw.masterSwitch : 'OFF',
      defaultChatAgentMode:
        raw.defaultChatAgentMode === 'HUMAN_TAKEOVER' ? 'HUMAN_TAKEOVER' : 'AI_ACTIVE',
      agentName: String(raw.agentName || 'Rani').trim().slice(0, 40) || 'Rani',
      debounceMs: Math.max(1000, Math.min(20000, Number(raw.debounceMs) || 5000)),
      maxDailyAiTurnsPerChat: Math.max(5, Math.min(500, Number(raw.maxDailyAiTurnsPerChat) || 40)),
      primaryModel: normalizeActiveModelId(raw.primaryModel, 'gemini-3.8-flash'),
      fallbackProModel: normalizeActiveModelId(raw.fallbackProModel, 'gemini-4-argon'),
      liteModel: normalizeActiveModelId(raw.liteModel, 'gemini-3.5-flash-lite'),
      embeddingModel: normalizeActiveModelId(raw.embeddingModel, 'gemini-embedding-2'),
      lapaqConnectorMode: validModes.includes(raw.lapaqConnectorMode) ? raw.lapaqConnectorMode : 'STANDALONE',
      lapaqInternalApiUrl: String(raw.lapaqInternalApiUrl || '').trim(),
      autoFollowupOnIssueResolved: Boolean(raw.autoFollowupOnIssueResolved),
    };
    updates.push(
      prisma.appSetting.upsert({
        where: { key: 'agent_config' },
        create: { key: 'agent_config', value: JSON.stringify(cleanAgent) },
        update: { value: JSON.stringify(cleanAgent) },
      })
    );
  }

  await Promise.all(updates);
  return getWorkspaceSettings();
}

/**
 * Evaluate whether `now` (in Asia/Jakarta WIB, UTC+7) is outside [workStart, workEnd].
 */
export function isOutsideWorkingHours(
  now: Date,
  workStart: string,
  workEnd: string
): boolean {
  // Convert to WIB (UTC+7)
  const wibMs = now.getTime() + 7 * 60 * 60 * 1000;
  const wibDate = new Date(wibMs);
  const currentMinutes = wibDate.getUTCHours() * 60 + wibDate.getUTCMinutes();

  const [sh, sm] = workStart.split(':').map(Number);
  const [eh, em] = workEnd.split(':').map(Number);
  if (Number.isNaN(sh) || Number.isNaN(eh)) return false;

  const startMin = sh * 60 + (sm || 0);
  const endMin = eh * 60 + (em || 0);

  if (startMin <= endMin) {
    return currentMinutes < startMin || currentMinutes >= endMin;
  }
  return currentMinutes >= endMin && currentMinutes < startMin;
}

/**
 * Interpolate template placeholders like {nama}, {nama_toko}, {kategori}
 */
export function interpolateTemplate(
  text: string,
  vars: { name?: string | null; storeName?: string | null; category?: string | null }
): string {
  const firstName = (vars.name || 'Kak').trim().split(/\s+/)[0] || 'Kak';
  const storeName = (vars.storeName || vars.name || 'Toko Anda').trim();
  const category = (vars.category || 'Merchant').trim();

  return text
    .replace(/\{nama\}/gi, firstName)
    .replace(/\{nama_toko\}/gi, storeName)
    .replace(/\{kategori\}/gi, category);
}
