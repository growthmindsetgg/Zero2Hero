// Settings and tiers (shared/settings.js, shared/filters.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, applySettings } from '../shared/settings.js';
import { TIER, S_TIER, tierFor, tierLetter } from '../shared/filters.js';

test('settings saved with the old name discoAt keep their S tier score', () => {
  const s = applySettings(DEFAULT_SETTINGS, { alerts: { discoAt: 80, sound: false } });
  assert.equal(s.alerts.sTierAt, 80);
  assert.equal(s.alerts.sound, false);
  assert.equal('discoAt' in s.alerts, false);
});

test('the new name wins when both are present', () => {
  assert.equal(applySettings(DEFAULT_SETTINGS, { alerts: { discoAt: 80, sTierAt: 95 } }).alerts.sTierAt, 95);
});

test('without either name the default S tier score applies', () => {
  assert.equal(applySettings(DEFAULT_SETTINGS, {}).alerts.sTierAt, 90);
  assert.equal(applySettings(DEFAULT_SETTINGS, { alerts: { sound: false } }).alerts.sTierAt, 90);
  assert.equal(applySettings(DEFAULT_SETTINGS, null).alerts.sTierAt, 90);
});

test('a later patch keeps an earlier S tier score', () => {
  const s = applySettings(DEFAULT_SETTINGS, { alerts: { discoAt: 70 } });
  assert.equal(applySettings(s, { filters: { holders: { min: 5 } } }).alerts.sTierAt, 70);
});

test('tier bands: D under 35, C 35+, B 55+, A 75+, S from sTierAt', () => {
  assert.deepEqual([0, 34, 35, 54, 55, 74, 75, 89, 90, 100].map((n) => tierLetter(tierFor(n))), ['D', 'D', 'C', 'C', 'B', 'B', 'A', 'A', 'S', 'S']);
  assert.equal(tierFor(80, 80), S_TIER);
  assert.equal(tierFor(79, 80), TIER.A);
  assert.ok(TIER.S > TIER.A && TIER.A > TIER.B && TIER.B > TIER.C && TIER.C > TIER.D);
});
