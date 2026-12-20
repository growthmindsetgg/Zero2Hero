// Bot-farm detection (shared/spam.js) and how it gates pins (shared/filters.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findFarms, isFarmToken, hasTraction, isSpam } from '../shared/spam.js';
import { checkFilters } from '../shared/filters.js';
import { DEFAULT_SETTINGS, applySettings } from '../shared/settings.js';

const now = Date.now();
let n = 0;
const addr = () => '0x' + String(++n).padStart(40, '0');
// What the live feed was flooded with: a new name every time, ~$380 market cap, one buy, no holders.
const dead = (over = {}) => ({ address: addr(), symbol: `SYM${n}`, launchpad: 'via-8994ef94', creator: '0xbot' + (n % 3), createdAt: now - n * 60_000, status: 'dex', mcapUsd: 380, vol: { h24: 0 }, txns: { h24: { buys: 1, sells: 0 } }, holders: 0, ...over });
const many = (k, over) => Array.from({ length: k }, () => dead(over));

test('a launcher mass-deploying dead tokens with unique symbols is a farm', () => {
  const list = many(30);
  assert.equal(new Set(list.map((t) => t.symbol)).size, 30); // the copy-paste rule can't see these
  const { farms, flagged } = findFarms(list, now);
  assert.ok(farms.has('pad:via-8994ef94'));
  assert.equal(flagged.size, 30);
});

test('a token from a farm that picks up real activity is not flagged', () => {
  const list = many(30);
  const live = dead({ holders: 40, vol: { h24: 2500 }, txns: { h24: { buys: 60, sells: 20 } } });
  list.push(live);
  const { farms, flagged } = findFarms(list, now);
  assert.ok(farms.has('pad:via-8994ef94'));
  assert.equal(flagged.has(live.address), false);
  assert.equal(flagged.size, 30);
});

test('the flag clears once a flagged token gains traction', () => {
  const list = many(20);
  const t = list[0];
  assert.ok(findFarms(list, now).flagged.has(t.address));
  t.holders = 12;
  assert.equal(findFarms(list, now).flagged.has(t.address), false);
});

test('known launchpads are never judged, however many dead tokens they have', () => {
  const list = [...many(50, { launchpad: 'nadfun' }), ...many(50, { launchpad: 'unlisted-d674' })];
  const { farms, flagged } = findFarms(list, now);
  assert.equal(farms.size, 0);
  assert.equal(flagged.size, 0);
});

test('a busy unknown launcher whose tokens trade is a launchpad, not a farm', () => {
  const list = [...many(20, { launchpad: 'via-cafe0001' }), ...many(10, { launchpad: 'via-cafe0001', holders: 30 })];
  const { farms, flagged } = findFarms(list, now);
  assert.equal(farms.has('pad:via-cafe0001'), false);
  assert.equal(flagged.size, 0);
});

test('a few launches are not enough, and launches outside the window do not count', () => {
  assert.equal(findFarms(many(9, { launchpad: 'via-small001', creator: '0xone' }), now).farms.size, 0);
  const old = many(30, { launchpad: 'via-old00001', createdAt: now - 30 * 3600_000 });
  assert.equal(findFarms(old, now).farms.size, 0);
});

test('one wallet mass-deploying directly (no launcher contract) is a farm too', () => {
  const list = many(15, { launchpad: 'direct', creator: '0xspammer' });
  const { farms, flagged } = findFarms(list, now);
  assert.ok(farms.has('creator:0xspammer'));
  assert.equal(flagged.size, 15);
  // ...but other people deploying directly are not caught by it
  assert.equal(isFarmToken(dead({ launchpad: 'direct', creator: '0xsomeoneelse' }), farms), false);
});

test('demo tokens are ignored', () => {
  assert.equal(findFarms(many(30, { sim: true }), now).flagged.size, 0);
});

test('a brand-new token from a known farm is flagged at once', () => {
  const { farms } = findFarms(many(20), now);
  assert.equal(isFarmToken(dead(), farms), true);
  assert.equal(isFarmToken(dead({ launchpad: 'via-other001', creator: '0xnew' }), farms), false);
});

test('traction: holders, volume or trades', () => {
  assert.equal(hasTraction(dead()), false);
  assert.equal(hasTraction(dead({ holders: 5 })), true);
  assert.equal(hasTraction(dead({ vol: { h24: 100 } })), true);
  assert.equal(hasTraction(dead({ txns: { h24: { buys: 6, sells: 4 } } })), true);
});

test('hide copy-paste also keeps bot-farm tokens off the radar, and can be turned off', () => {
  const t = { ...dead({ mcapUsd: 5000, vol: { h1: 900 }, holders: 40, liquidityUsd: 3000 }), farm: true };
  assert.equal(isSpam(t), true);
  const on = applySettings(DEFAULT_SETTINGS, {});
  assert.equal(checkFilters(t, on, now).pass, false);
  assert.equal(checkFilters(t, on, now).gates.repeatOk, false);
  const off = applySettings(DEFAULT_SETTINGS, { filters: { hideRepeats: false } });
  assert.equal(checkFilters(t, off, now).pass, true);
});
