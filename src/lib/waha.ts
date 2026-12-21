/**
 * WAHA API Client Helper
 */
import { PRIMARY_SESSION, chatJid, chatSession } from './chat-key';

const WAHA_URL =
  process.env.WAHA_API_URL ||
  process.env.WAHA_BASE_URL ||
  process.env.WAHA_URL ||
  'http://localhost:3008';
const WAHA_KEY = process.env.WAHA_API_KEY || 'waha_marketing_secret_key';

const DEFAULT_SESSION = PRIMARY_SESSION;

function getHeaders(customHeaders: Record<string, string> = {}) {
  const headers: Record<string, string> = {
    ...customHeaders,
  };
  if (WAHA_KEY) {
    headers['x-api-key'] = WAHA_KEY;
  }
  return headers;
}

/**
 * Menentukan sesi & JID tujuan dari id chat. id chat di nomor non-utama berbentuk
 * "<sesi>|<JID>" (lihat chat-key.ts); sesi eksplisit selalu menang.
 */
function route(chatId: string, session?: string) {
  return { session: session || chatSession(chatId), chatId: chatJid(chatId) };
}

export type WAHASessionState =
  | 'STOPPED'
  | 'STARTING'
  | 'SCAN_QR_CODE'
  | 'WORKING'
  | 'FAILED'
  | 'PASSKEY_REQUIRED'
  | 'PASSKEY_CONFIRMATION_REQUIRED';

export interface WAHAReachoutTimelock {
  isActive?: boolean;
  timeEnforcementEnds?: number | null;
  enforcementType?: string;
}

export interface WAHAMessageCapping {
  cappingStatus?: string;
  totalQuota?: number;
  usedQuota?: number;
  cycleStart?: number | null;
  cycleEnd?: number | null;
}

export interface WAHAMe {
  id: string;
  pushName?: string;
  reachoutTimelock?: WAHAReachoutTimelock | null;
  messageCapping?: WAHAMessageCapping | null;
}

export interface WAHASessionStatus {
  name: string;
  status: WAHASessionState;
  me?: WAHAMe | null;
  config?: { metadata?: Record<string, string> | null } | null;
}

export interface SessionConfigInput {
  label: string;
  workspace: string;
}

/** Alamat webhook aplikasi yang dipanggil WAHA dari dalam jaringan Docker. */
export function webhookUrl(): string {
  return process.env.APP_DOCKER_URL ? `${process.env.APP_DOCKER_URL}/api/webhook` : 'http://web:3050/api/webhook';
}

/**
 * Konfigurasi standar setiap nomor, termasuk webhook per sesi. Webhook global container WAHA
 * (WHATSAPP_HOOK_URL) tidak dipakai karena WAHA tidak menandatanganinya dengan HMAC; webhook per
 * sesi bisa ditandatangani dan diberi retry.
 */
export function buildSessionConfig(input: SessionConfigInput) {
  const hmacKey = process.env.WAHA_WEBHOOK_HMAC_KEY || '';
  return {
    metadata: { workspace: input.workspace, label: input.label },
    ignore: { status: true, groups: true, channels: true, broadcast: true },
    client: { deviceName: `LAPAQ ${input.label}`.slice(0, 40), browserName: 'Chrome' },
    webhooks: [
      {
        url: webhookUrl(),
        events: ['message.any', 'message.ack', 'session.status'],
        ...(hmacKey ? { hmac: { key: hmacKey } } : {}),
        retries: { policy: 'constant', delaySeconds: 2, attempts: 15 },
      },
    ],
  };
}

type WahaResult = { ok: boolean; status: number; data: any };

async function call(method: string, path: string, body?: unknown, timeoutMs = 15_000): Promise<WahaResult> {
  try {
    const res = await fetch(`${WAHA_URL}${path}`, {
      method,
      headers: getHeaders(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { ok: res.ok, status: res.status, data };
  } catch (err: any) {
    return { ok: false, status: 0, data: { error: err?.message || 'WAHA tidak dapat dihubungi' } };
  }
}

const enc = encodeURIComponent;

export const waha = {
  get baseUrl() {
    return WAHA_URL;
  },

  /** Status satu sesi; null bila WAHA tidak menjawab atau sesi belum ada. */
  async getSession(session: string): Promise<WAHASessionStatus | null> {
    const r = await call('GET', `/api/sessions/${enc(session)}`);
    return r.ok && r.data && typeof r.data === 'object' ? r.data : null;
  },

  /** Semua sesi termasuk yang STOPPED. null bila WAHA tidak bisa dihubungi. */
  async listSessions(): Promise<WAHASessionStatus[] | null> {
    const r = await call('GET', '/api/sessions?all=true');
    return r.ok && Array.isArray(r.data) ? r.data : null;
  },

  /**
   * Status sesi utama (dipakai indikator koneksi lama). Bila sesi belum ada di WAHA,
   * sesi dibuat dan dijalankan agar QR muncul.
   */
  async getSessionStatus(session = DEFAULT_SESSION): Promise<WAHASessionStatus | null> {
    const r = await call('GET', `/api/sessions/${enc(session)}`);
    if (r.status === 404) {
      await this.ensureStarted(session, { label: 'CS Utama', workspace: 'SUPPORT' });
      return null;
    }
    return r.ok ? r.data : null;
  },

  async createSession(session: string, config: SessionConfigInput, start = true): Promise<WahaResult> {
    return call('POST', '/api/sessions', { name: session, start, config: buildSessionConfig(config) });
  },

  /** Mengganti konfigurasi sesi (WAHA me-restart sesi yang sedang berjalan). */
  async updateSessionConfig(session: string, config: SessionConfigInput): Promise<WahaResult> {
    return call('PUT', `/api/sessions/${enc(session)}`, { name: session, config: buildSessionConfig(config) });
  },

  /** Membuat sesi bila belum ada, lalu menjalankannya. */
  async ensureStarted(session: string, config: SessionConfigInput): Promise<WahaResult> {
    const existing = await call('GET', `/api/sessions/${enc(session)}`);
    if (existing.status === 404) return this.createSession(session, config, true);
    // Sesi FAILED (mis. setelah nomor disuspend WhatsApp) tidak pulih lewat /start saja:
    // hentikan dulu agar WAHA membuat ulang koneksi dan QR baru.
    if (existing.data?.status === 'FAILED') {
      await call('POST', `/api/sessions/${enc(session)}/stop`, undefined, 30_000);
    }
    return call('POST', `/api/sessions/${enc(session)}/start`);
  },

  async startSession(session = DEFAULT_SESSION) {
    const r = await this.ensureStarted(session, { label: 'CS Utama', workspace: 'SUPPORT' });
    return r.data;
  },

  async stopSession(session = DEFAULT_SESSION) {
    return (await call('POST', `/api/sessions/${enc(session)}/stop`)).data;
  },

  async restartSession(session = DEFAULT_SESSION) {
    const existing = await call('GET', `/api/sessions/${enc(session)}`);
    if (existing.status === 404) {
      return (await this.createSession(session, { label: 'CS Utama', workspace: 'SUPPORT' }, true)).data;
    }
    return (await call('POST', `/api/sessions/${enc(session)}/restart`, undefined, 30_000)).data;
  },

  async logoutSession(session = DEFAULT_SESSION) {
    return (await call('POST', `/api/sessions/${enc(session)}/logout`, undefined, 30_000)).data;
  },

  async deleteSession(session: string): Promise<WahaResult> {
    return call('DELETE', `/api/sessions/${enc(session)}`, undefined, 30_000);
  },

  /** Akun tertaut beserta status timelock & capping terakhir; null bila belum login. */
  async getMe(session: string): Promise<WAHAMe | null> {
    const r = await call('GET', `/api/sessions/${enc(session)}/me`);
    return r.ok && r.data && typeof r.data === 'object' ? r.data : null;
  },

  /** Cek langsung ke WhatsApp: kontak baru diblok (error 463)? */
  async getTimelock(session: string): Promise<WAHAReachoutTimelock | null> {
    const r = await call('GET', `/api/sessions/${enc(session)}/timelock`);
    return r.ok && r.data && typeof r.data === 'object' ? r.data : null;
  },

  /** Cek langsung ke WhatsApp: kuota pesan (error 475). */
  async getCapping(session: string): Promise<WAHAMessageCapping | null> {
    const r = await call('GET', `/api/sessions/${enc(session)}/capping`);
    return r.ok && r.data && typeof r.data === 'object' ? r.data : null;
  },

  async getQRCode(session = DEFAULT_SESSION): Promise<{ value?: string } | null> {
    const r = await call('GET', `/api/${enc(session)}/auth/qr?format=raw`);
    return r.ok && r.data && typeof r.data === 'object' ? r.data : null;
  },

  /** Gambar PNG QR untuk ditampilkan langsung. */
  async getQRImage(session = DEFAULT_SESSION): Promise<ArrayBuffer | null> {
    try {
      const res = await fetch(`${WAHA_URL}/api/${enc(session)}/auth/qr`, {
        headers: getHeaders(),
        cache: 'no-store',
        signal: AbortSignal.timeout(10_000),
      });
      return res.ok ? await res.arrayBuffer() : null;
    } catch {
      return null;
    }
  },

  /** Kode tautan untuk login lewat nomor telepon, mis. "ABCD-EFGH". */
  async requestPairingCode(session: string, phoneNumber: string): Promise<WahaResult> {
    return call('POST', `/api/${enc(session)}/auth/request-code`, { phoneNumber });
  },

  async checkNumberExists(phone: string, session = DEFAULT_SESSION): Promise<{ exists: boolean; jid?: string }> {
    try {
      const res = await fetch(
        `${WAHA_URL}/api/contacts/check-exists?phone=${encodeURIComponent(phone)}&session=${session}`,
        {
          headers: getHeaders(),
          cache: 'no-store',
        }
      );
      if (!res.ok) return { exists: false };
      const data = await res.json();
      return {
        exists: !!data.numberExists,
        jid: data.chatId || `${phone}@c.us`,
      };
    } catch {
      return { exists: false };
    }
  },

  async sendText(chatId: string, text: string, replyTo?: string, session?: string) {
    const hasLink = /(https?:\/\/[^\s]+|www\.[^\s]+)/i.test(text);
    const res = await fetch(`${WAHA_URL}/api/sendText`, {
      method: 'POST',
      signal: AbortSignal.timeout(20_000),
      headers: getHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        ...route(chatId, session),
        text,
        reply_to: replyTo,
        linkPreview: hasLink ? true : undefined,
      }),
    });
    // Error batas kirim WhatsApp (463 / 475) tidak selalu berbadan JSON.
    const result = await res.json().catch(() => ({}));
    return res.ok ? result : { ...result, statusCode: res.status };
  },

  async sendSeen(chatId: string, session?: string) {
    try {
      const res = await fetch(`${WAHA_URL}/api/sendSeen`, {
        method: 'POST',
        signal: AbortSignal.timeout(3_000),
        headers: getHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(route(chatId, session)),
      });
      return await res.json().catch(() => ({ ok: res.ok }));
    } catch {
      return { ok: false };
    }
  },

  async startTyping(chatId: string, session?: string) {
    try {
      const res = await fetch(`${WAHA_URL}/api/startTyping`, {
        method: 'POST',
        signal: AbortSignal.timeout(3_000),
        headers: getHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(route(chatId, session)),
      });
      return await res.json().catch(() => ({ ok: res.ok }));
    } catch {
      return { ok: false };
    }
  },

  async stopTyping(chatId: string, session?: string) {
    try {
      const res = await fetch(`${WAHA_URL}/api/stopTyping`, {
        method: 'POST',
        signal: AbortSignal.timeout(3_000),
        headers: getHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(route(chatId, session)),
      });
      return await res.json().catch(() => ({ ok: res.ok }));
    } catch {
      return { ok: false };
    }
  },

  async deliverHumanLikeReply(
    chatId: string,
    text: string,
    options?: {
      replyTo?: string;
      session?: string;
      skipDelays?: boolean;
      /** Checked after the typing delay; returning false cancels the send. */
      beforeSend?: () => Promise<boolean>;
      send?: () => Promise<unknown>;
    }
  ): Promise<any> {
    const session = options?.session;
    const skipDelays =
      options?.skipDelays ?? (process.env.NODE_ENV === 'test' || process.env.AGENT_SKIP_TYPING_DELAY === '1');

    await this.sendSeen(chatId, session);
    if (!skipDelays) {
      await new Promise((r) => setTimeout(r, 900 + Math.floor(Math.random() * 500)));
    }

    await this.startTyping(chatId, session);
    if (!skipDelays) {
      const typingMs = Math.min(4500, Math.max(1600, text.length * 20));
      await new Promise((r) => setTimeout(r, typingMs));
    }

    await this.stopTyping(chatId, session);
    if (options?.beforeSend && !(await options.beforeSend())) {
      return { skipped: true };
    }
    return options?.send ? options.send() : this.sendText(chatId, text, options?.replyTo, session);
  },

  async sendImage(
    chatId: string,
    fileUrl: string,
    caption?: string,
    replyTo?: string,
    filename?: string,
    mimetype?: string,
    session?: string
  ) {
    const filePayload: any = { url: fileUrl };
    if (filename) filePayload.filename = filename;
    if (mimetype) filePayload.mimetype = mimetype;

    const res = await fetch(`${WAHA_URL}/api/sendImage`, {
      method: 'POST',
      headers: getHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        ...route(chatId, session),
        file: filePayload,
        caption,
        reply_to: replyTo,
      }),
    });
    return await res.json();
  },

  async sendVideo(
    chatId: string,
    fileUrl: string,
    caption?: string,
    replyTo?: string,
    filename?: string,
    mimetype?: string,
    session?: string
  ) {
    const filePayload: any = { url: fileUrl };
    if (filename) filePayload.filename = filename;
    if (mimetype) filePayload.mimetype = mimetype;

    const res = await fetch(`${WAHA_URL}/api/sendVideo`, {
      method: 'POST',
      headers: getHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        ...route(chatId, session),
        file: filePayload,
        caption,
        reply_to: replyTo,
      }),
    });
    return await res.json();
  },

  async sendFile(
    chatId: string,
    fileUrl: string,
    caption?: string,
    replyTo?: string,
    filename?: string,
    mimetype?: string,
    session?: string
  ) {
    const filePayload: any = {
      url: fileUrl,
    };
    if (filename) filePayload.filename = filename;
    if (mimetype) filePayload.mimetype = mimetype;

    const res = await fetch(`${WAHA_URL}/api/sendFile`, {
      method: 'POST',
      headers: getHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        ...route(chatId, session),
        file: filePayload,
        caption,
        reply_to: replyTo,
      }),
    });
    return await res.json();
  },

  async fetchAllContacts(session = DEFAULT_SESSION): Promise<any[]> {
    try {
      const res = await fetch(`${WAHA_URL}/api/contacts/all?session=${session}`, {
        headers: getHeaders(),
        cache: 'no-store',
      });
      if (!res.ok) return [];
      return await res.json();
    } catch {
      return [];
    }
  },
};
