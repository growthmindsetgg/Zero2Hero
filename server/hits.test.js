// Pinning rules shared by the server and every browser (shared/hits.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, applySettings } from '../shared/settings.js';
import { nextHit, markSeen, markDismissed } from '../shared/hits.js';

const S = applySettings(DEFAULT_SETTINGS, { smart: { enabled: false } });
const now = Date.now();
const token = (over = {}) => ({ address: '0xabc', createdAt: now - 30 * 60_000, status: 'dex', mcapUsd: 3500, vol: { h1: 600 }, holders: 30, liquidityUsd: 2000, ...over });

test('a token clearing the filters is pinned, blinking, with a hit alert', () => {
  const r = nextHit(undefined, token(), S, now);
  assert.equal(r.alert, 'hit');
  assert.equal(r.hit.live, true);
  assert.equal(r.hit.acked, false);
});

test('a token that never clears gets no record', () => {
  assert.deepEqual(nextHit(undefined, token({ holders: 3 }), S, now), { hit: undefined, changed: false, alert: null });
});

test('climbing a tier makes a seen hit blink again', () => {
  const first = markSeen(nextHit(undefined, token(), S, now).hit);
  const r = nextHit(first, token({ mcapUsd: 30000, vol: { h1: 6000 }, holders: 300 }), S, now);
  assert.equal(r.alert, 'hit_upgrade');
  assert.equal(r.hit.acked, false);
  assert.ok(r.hit.tier > first.tier);
});

test('a dismissed hit stays dismissed unless it gets much stronger', () => {
  const d = markDismissed(nextHit(undefined, token(), S, now).hit);
  assert.equal(nextHit(d, token({ holders: 32 }), S, now).hit.dismissed, true);
  const back = nextHit(d, token({ mcapUsd: 30000, vol: { h1: 6000 }, holders: 300 }), S, now);
  assert.equal(back.hit.dismissed, false);
  assert.equal(back.alert, 'hit_upgrade');
});

test('a pinned token that stops matching stays pinned, marked not live', () => {
  const h = nextHit(undefined, token(), S, now).hit;
  const r = nextHit(h, token({ holders: 3 }), S, now);
  assert.equal(r.changed, true);
  assert.equal(r.hit.live, false);
  assert.equal(r.alert, null);
});

test('stored or submitted settings are validated: bad values fall back, labels stay the app’s own', () => {
  const s = applySettings(DEFAULT_SETTINGS, { filters: { match: 'nope', mcap: { min: -5 } }, smart: { minSignals: 0, signals: { surge: { label: '<img src=x>' } } } });
  assert.equal(s.filters.match, 'all');
  assert.equal(s.filters.mcap.min, DEFAULT_SETTINGS.filters.mcap.min);
  assert.equal(s.smart.minSignals, 1);
  assert.equal(s.smart.signals.surge.label, 'Volume surge');
});
