import test from 'node:test';
import assert from 'node:assert/strict';
import { guideBooksFor } from '../src/lib/docs-content.ts';
import { TUTORIALS, categoriesForWorkspace, tutorialsForWorkspace } from '../src/lib/tutorials-data.ts';

const SUPPORT_ONLY_TERMS = /agentic|rani|tiket|case ?memory|gemini|saklar/i;

test('HELP-01: operator Outreach hanya melihat Panduan Outreach', () => {
  const books = guideBooksFor('OUTREACH', false);
  assert.deepEqual(books.map((b) => b.id), ['outreach-guide']);
});

test('HELP-02: Admin di Outreach tetap melihat bagian khusus Admin, tanpa buku Agentic CS', () => {
  const ids = guideBooksFor('OUTREACH', true).flatMap((b) => b.sections.map((s) => s.id));
  assert.ok(ids.includes('panduan-overview-logs-users-settings'));
  assert.ok(!ids.some((id) => id.startsWith('tool-') || id === 'apa-itu-agentic-cs'));
});

test('HELP-03: workspace Support tidak melihat Panduan Outreach; operator tak melihat bagian Admin', () => {
  const ids = guideBooksFor('SUPPORT', false).flatMap((b) => [b.id, ...b.sections.map((s) => s.id)]);
  assert.ok(!ids.includes('outreach-guide'));
  assert.ok(!ids.includes('panduan-overview-logs-users-settings'));
  assert.ok(ids.includes('agentic-overview'));
});

test('HELP-04: tutorial Outreach tidak membahas alur AI/tiket Support', () => {
  const list = tutorialsForWorkspace('OUTREACH').filter((t) => t.audience !== 'Admin');
  assert.ok(list.length >= 5);
  for (const t of list) {
    assert.notEqual(t.mode, 'ai', t.slug);
    const text = [t.title, t.summary, ...t.tips, ...t.steps.flatMap((s) => [s.title, s.caption, s.detail])].join(' ');
    assert.doesNotMatch(text, SUPPORT_ONLY_TERMS, t.slug);
  }
  assert.ok(categoriesForWorkspace('OUTREACH').every((c) => c.id !== 'mulai-cepat' && c.id !== 'tiket-memori'));
});

test('HELP-05: Support tidak melihat tutorial khusus Outreach', () => {
  const slugs = tutorialsForWorkspace('SUPPORT').map((t) => t.slug);
  assert.ok(!slugs.includes('broadcast-ke-outreach'));
  assert.equal(tutorialsForWorkspace('SUPPORT').length + tutorialsForWorkspace('OUTREACH').length > TUTORIALS.length, true);
});

test('HELP-06: operator tidak melihat tutorial khusus Admin', () => {
  assert.ok(tutorialsForWorkspace('OUTREACH', false).every((t) => t.audience !== 'Admin'));
  assert.ok(tutorialsForWorkspace('OUTREACH', true).some((t) => t.audience === 'Admin'));
});
