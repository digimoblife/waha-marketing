import { createHmac, timingSafeEqual } from 'crypto';

/**
 * Verifikasi tanda tangan HMAC webhook WAHA.
 *
 * WAHA menandatangani body mentah dengan HMAC-SHA512 (hex) memakai kunci dari env container WAHA
 * `WHATSAPP_HOOK_HMAC_KEY`, dan mengirimnya di header `X-Webhook-Hmac`. Aplikasi memakai kunci yang
 * sama lewat `WAHA_WEBHOOK_HMAC_KEY`. Bila kunci tidak diatur, verifikasi dilewati (perilaku lama).
 */
export function verifyWebhookSignature(
  rawBody: string,
  headers: Headers,
  key = process.env.WAHA_WEBHOOK_HMAC_KEY || ''
): { ok: true } | { ok: false; reason: string } {
  if (!key) return { ok: true };
  const received = (headers.get('x-webhook-hmac') || '').trim().toLowerCase();
  if (!received) return { ok: false, reason: 'missing X-Webhook-Hmac header' };
  const algorithm = (headers.get('x-webhook-hmac-algorithm') || 'sha512').trim().toLowerCase();
  if (algorithm !== 'sha512') return { ok: false, reason: `unsupported HMAC algorithm ${algorithm}` };
  const expected = createHmac('sha512', key).update(rawBody, 'utf8').digest('hex');
  const a = Buffer.from(received, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, reason: 'HMAC mismatch' };
  return { ok: true };
}
