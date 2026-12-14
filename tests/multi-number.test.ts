import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

import { chatJid, chatKey, chatSession, chatUserPart, PRIMARY_SESSION, SESSION_NAME_PATTERN } from '../src/lib/chat-key.ts';
import { verifyWebhookSignature } from '../src/lib/webhook-signature.ts';

test('chat-key: chats on the primary number keep the legacy id (the JID itself)', () => {
  assert.equal(chatKey(PRIMARY_SESSION, '628123@c.us'), '628123@c.us');
  assert.equal(chatKey(null, '628123@c.us'), '628123@c.us');
  assert.equal(chatSession('628123@c.us'), PRIMARY_SESSION);
  assert.equal(chatJid('628123@c.us'), '628123@c.us');
});

test('chat-key: the same contact on another number is a separate chat that round-trips', () => {
  const id = chatKey('outreach-1', '628123@c.us');
  assert.equal(id, 'outreach-1|628123@c.us');
  assert.notEqual(id, chatKey(PRIMARY_SESSION, '628123@c.us'));
  assert.equal(chatSession(id), 'outreach-1');
  assert.equal(chatJid(id), '628123@c.us');
  assert.equal(chatUserPart(id), '628123');
  // Suffix checks used across the app keep working on prefixed ids.
  assert.ok(chatKey('outreach-1', '1203@g.us').endsWith('@g.us'));
  assert.ok(chatKey('outreach-1', '2544@lid').endsWith('@lid'));
});

test('chat-key: session names stay safe for WAHA URLs and chat ids', () => {
  assert.ok(SESSION_NAME_PATTERN.test('outreach-1'));
  assert.ok(!SESSION_NAME_PATTERN.test('Outreach 1'));
  assert.ok(!SESSION_NAME_PATTERN.test('a|b'));
  assert.ok(!SESSION_NAME_PATTERN.test('-x'));
});

function headers(map: Record<string, string>) {
  return new Headers(map);
}

test('webhook-signature: no key configured keeps the old behaviour (accept)', () => {
  assert.deepEqual(verifyWebhookSignature('{}', headers({}), ''), { ok: true });
});

test('webhook-signature: accepts the WAHA HMAC-SHA512 hex signature of the raw body', () => {
  const body = '{"event":"message","session":"default","engine":"WEBJS"}';
  const mac = createHmac('sha512', 'my-secret-key').update(body).digest('hex');
  // Test vector from the WAHA events documentation.
  assert.ok(mac.startsWith('208f8a55dde9e0551'));
  const ok = verifyWebhookSignature(body, headers({ 'X-Webhook-Hmac': mac, 'X-Webhook-Hmac-Algorithm': 'sha512' }), 'my-secret-key');
  assert.deepEqual(ok, { ok: true });
});

test('webhook-signature: rejects missing, wrong, or tampered signatures when a key is set', () => {
  const body = '{"event":"message"}';
  const mac = createHmac('sha512', 'k').update(body).digest('hex');
  assert.equal(verifyWebhookSignature(body, headers({}), 'k').ok, false);
  assert.equal(verifyWebhookSignature(body, headers({ 'X-Webhook-Hmac': 'abc' }), 'k').ok, false);
  assert.equal(verifyWebhookSignature(body + ' ', headers({ 'X-Webhook-Hmac': mac }), 'k').ok, false);
  assert.equal(verifyWebhookSignature(body, headers({ 'X-Webhook-Hmac': mac }), 'other').ok, false);
});
