import test from 'node:test';
import assert from 'node:assert/strict';

import {
  canBeVerifiedOwner,
  effectiveContactType,
  parseBroadcastAudience,
  resolveContactTypeChange,
} from '../src/lib/contact-type.ts';
import { interpolateTemplate } from '../src/lib/template-utils.ts';
import { buildDynamicTurnContext } from '../src/lib/agent/persona-prompt.ts';

test('contact-type: effective type falls back to store data for legacy UNKNOWN rows', () => {
  assert.equal(effectiveContactType(null), 'UNKNOWN');
  assert.equal(effectiveContactType({ contactType: 'UNKNOWN' }), 'UNKNOWN');
  assert.equal(effectiveContactType({ contactType: 'UNKNOWN', storeName: 'Dapur Rina' }), 'MERCHANT');
  assert.equal(effectiveContactType({ contactType: 'LEAD', storeName: 'Toko Klaim' }), 'LEAD');
  assert.equal(effectiveContactType({ contactType: 'MERCHANT' }), 'MERCHANT');
});

test('contact-type: a lead can never be a verified owner, even with store fields filled', () => {
  assert.equal(canBeVerifiedOwner({ contactType: 'LEAD', storeName: 'X', lapaqStoreSlug: 'x' }), false);
  assert.equal(canBeVerifiedOwner({ contactType: 'UNKNOWN' }), false);
  assert.equal(canBeVerifiedOwner({ contactType: 'MERCHANT', storeName: 'Dapur Rina' }), true);
});

test('contact-type: converting to merchant requires a store name and stamps leadConvertedAt', () => {
  const now = new Date('2026-12-11T00:00:00Z');
  const lead = { contactType: 'LEAD', leadStatus: 'INTERESTED' };

  const missing = resolveContactTypeChange(lead, { contactType: 'MERCHANT' }, now);
  assert.equal(missing.ok, false);

  const ok = resolveContactTypeChange(lead, { contactType: 'MERCHANT', storeName: 'Budi Fashion' }, now);
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.data.contactType, 'MERCHANT');
    assert.equal(ok.data.leadConvertedAt?.toISOString(), now.toISOString());
  }
});

test('contact-type: marking a lead starts at NEW and lead status is only valid for leads', () => {
  const marked = resolveContactTypeChange({ contactType: 'UNKNOWN' }, { contactType: 'LEAD' });
  assert.deepEqual(marked.ok && marked.data, { contactType: 'LEAD', leadStatus: 'NEW' });

  const onMerchant = resolveContactTypeChange(
    { contactType: 'MERCHANT', storeName: 'Dapur Rina' },
    { leadStatus: 'INTERESTED' }
  );
  assert.equal(onMerchant.ok, false);

  assert.equal(resolveContactTypeChange(null, { contactType: 'VIP' }).ok, false);
  assert.equal(resolveContactTypeChange({ contactType: 'LEAD' }, { leadStatus: 'MAYBE' }).ok, false);
});

test('contact-type: broadcast audience defaults to MERCHANT', () => {
  assert.equal(parseBroadcastAudience('lead'), 'LEAD');
  assert.equal(parseBroadcastAudience(undefined), 'MERCHANT');
  assert.equal(parseBroadcastAudience('anything'), 'MERCHANT');
});

test('contact-type: {minat} variable personalizes lead broadcasts', () => {
  const text = interpolateTemplate('Halo Kak {nama}, mau jualan {minat} online?', {
    name: 'Budi Santoso',
    category: 'Fashion',
  });
  assert.equal(text, 'Halo Kak Budi, mau jualan fashion online?');
});

test('contact-type: agent context tells the model it is talking to a prospect', () => {
  const ctx = buildDynamicTurnContext({
    agentName: 'Rani',
    callerAccessLevel: 'UNVERIFIED_CALLER',
    contactType: 'LEAD',
    agentMode: 'AI_ACTIVE',
  });
  assert.match(ctx, /PROSPEK/);
  assert.match(ctx, /UNVERIFIED_CALLER/);
});
