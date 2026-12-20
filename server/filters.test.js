import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.MONKING_DB = ':memory:';
const { DEFAULT_SETTINGS } = await import('./settings.js');
const { evaluate, scoreToken, holderGain, smartSignals, tierFor } = await import('../shared/filters.js');

// Explicit thresholds so the tests don't depend on the shipped defaults.
const S = structuredClone(DEFAULT_SETTINGS);
Object.assign(S.filters, { mcap: { enabled: true, min: 30000, max: 0 }, volume: { enabled: true, min: 10000, window: 'h1' }, holders: { enabled: true, min: 100 }, poolLiquidity: { enabled: true, min: 1500 }, curveRaised: { enabled: true, min: 500 } });
Object.assign(S.smart.signals.surge, { pace: 1.5, minM5: 2000 });
Object.assign(S.smart.signals.turnover, { ratio: 0.5, minMcap: 10000 });
Object.assign(S.smart.signals.buyers, { share: 0.65, minTxns: 40 });
Object.assign(S.smart.signals.fastCurve, { progress: 70, withinMin: 30 });
const now = 1_800_000_000_000;
const base = { address: '0x1', createdAt: now - 20 * 60_000, status: 'curve', launchpad: 'nadfun', liquidityUsd: 1000 };

test('just clearing every filter scores 0 and hits', () => {
  const r = evaluate({ ...base, mcapUsd: 30000, vol: { h1: 10000 }, holders: 100 }, S, now);
  assert.equal(r.hit, true);
  assert.equal(r.kind, 'filter');
  assert.equal(r.score, 0);
});

test('10x every filter scores 100', () => {
  const { score } = scoreToken({ ...base, mcapUsd: 300000, vol: { h1: 100000 }, holders: 1000 }, S);
  assert.equal(score, 100);
});

test('way past is capped at 100', () => {
  const { score } = scoreToken({ ...base, mcapUsd: 9e9, vol: { h1: 9e9 }, holders: 9e9 }, S);
  assert.equal(score, 100);
});

test('mixed: 10x on two metrics, 1x on one ~= 67', () => {
  const { score } = scoreToken({ ...base, mcapUsd: 300000, vol: { h1: 100000 }, holders: 100 }, S);
  assert.equal(score, 67);
});

test('missing one filter means no filter hit in all-mode, hit in any-mode', () => {
  const t = { ...base, mcapUsd: 300000, vol: { h1: 100000 }, holders: 10 };
  assert.equal(evaluate(t, S, now).kind, null);
  const any = structuredClone(S);
  any.filters.match = 'any';
  assert.equal(evaluate(t, any, now).kind, 'filter');
});

test('launchpad gate', () => {
  const s = structuredClone(S);
  s.filters.launchpads = ['other'];
  assert.equal(evaluate({ ...base, mcapUsd: 1e6, vol: { h1: 1e6 }, holders: 1e4 }, s, now).hit, false);
});

test('holder gain from history', () => {
  const t = { ...base, holders: 150, holderHistory: [[now - 15 * 60_000, 80], [now - 9 * 60_000, 100], [now - 60_000, 140]] };
  assert.equal(holderGain(t, 10, now), 70); // baseline = sample at/before cutoff (80)
});

test('smart pick needs minSignals signals', () => {
  const t = {
    ...base,
    mcapUsd: 20000,
    holders: 40,
    vol: { m5: 3000, h1: 12000 }, // pace 3x, turnover 60%
    txns: { h1: { buys: 50, sells: 10 } },
  };
  const sig = smartSignals(t, S, now).map((s) => s.key);
  assert.deepEqual(sig.sort(), ['buyers', 'surge', 'turnover']);
  const r = evaluate(t, S, now);
  assert.equal(r.kind, 'smart');
});

test('tiers', () => {
  assert.equal(tierFor(0), 1); // D
  assert.equal(tierFor(34), 1);
  assert.equal(tierFor(35), 2); // C
  assert.equal(tierFor(55), 3); // B
  assert.equal(tierFor(74), 3);
  assert.equal(tierFor(75), 4); // A
  assert.equal(tierFor(89), 4);
  assert.equal(tierFor(90), 5); // S
  assert.equal(tierFor(80, 80), 5); // S threshold follows settings
});

test('dust pool cannot hit; a curve token needs its own raised minimum, not the pool one', () => {
  const t = { ...base, status: 'dex', mcapUsd: 1e6, vol: { h1: 1e6 }, holders: 1e4, liquidityUsd: 300 };
  assert.equal(evaluate(t, S, now).hit, false);
  assert.equal(evaluate({ ...t, liquidityUsd: 5000 }, S, now).hit, true);
  assert.equal(evaluate({ ...t, status: 'curve' }, S, now).hit, false); // $300 raised < $500
  assert.equal(evaluate({ ...t, status: 'curve', liquidityUsd: 600 }, S, now).hit, true); // $1,500 pool rule doesn't apply
});

test('bot churn on an empty curve: no filter hit and no Zero2Hero pick', () => {
  // big volume, lots of buys, but only $11 raised (seen live on Monad, Dec 2026)
  const churn = { ...base, liquidityUsd: 11, mcapUsd: 40000, holders: 150, vol: { m5: 3000, h1: 12000 }, txns: { h1: { buys: 50, sells: 10 } } };
  assert.ok(smartSignals(churn, S, now).length >= 2); // the signals themselves still fire
  assert.equal(evaluate(churn, S, now).hit, false);
  const off = structuredClone(S);
  off.filters.curveRaised.enabled = false;
  assert.equal(evaluate(churn, off, now).hit, true);
});

test('copy-paste repeats are skipped', () => {
  const t = { ...base, mcapUsd: 1e6, vol: { h1: 1e6 }, holders: 1e4, repeat: true };
  assert.equal(evaluate(t, S, now).hit, false);
});
