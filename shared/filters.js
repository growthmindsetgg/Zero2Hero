// Pure filter + scoring logic. No I/O here so it is easy to test (see filters.test.js).
//
// Score (0-100) answers "how far past your filters is this token?":
//   for every enabled minimum (market cap, volume, holders, liquidity) take ratio = value / threshold,
//   map it on a log scale so 1x -> 0 and `fullAt`x (default 10x) -> 1, cap at 1, then average.
//   Just clearing every filter scores ~0; ten times every filter scores 100.

const MIN = 60_000;

export function volumeIn(token, window) {
  return token.vol?.[window] ?? 0;
}

function logScale(value, threshold, fullAt) {
  if (!(threshold > 0)) return null;
  if (!(value > 0)) return 0;
  const r = value / threshold;
  if (r <= 1) return 0;
  return Math.min(1, Math.log(r) / Math.log(fullAt));
}

/** Check the user's filters. Returns { pass, checks: [{key,label,value,threshold,pass}] }. */
export function checkFilters(token, settings, now = Date.now()) {
  const f = settings.filters;
  const checks = [];
  if (f.mcap.enabled) {
    const v = token.mcapUsd ?? 0;
    const okMin = v >= f.mcap.min;
    const okMax = !(f.mcap.max > 0) || v <= f.mcap.max;
    checks.push({ key: 'mcap', label: 'Market cap', value: v, threshold: f.mcap.min, pass: okMin && okMax });
  }
  if (f.volume.enabled) {
    const v = volumeIn(token, f.volume.window);
    checks.push({ key: 'volume', label: `Volume ${f.volume.window}`, value: v, threshold: f.volume.min, pass: v >= f.volume.min });
  }
  if (f.holders.enabled) {
    const v = token.holders ?? 0;
    checks.push({ key: 'holders', label: 'Holders', value: v, threshold: f.holders.min, pass: v >= f.holders.min });
  }
  if (f.liquidity.enabled) {
    const v = token.liquidityUsd ?? 0;
    checks.push({ key: 'liquidity', label: 'Liquidity', value: v, threshold: f.liquidity.min, pass: v >= f.liquidity.min });
  }

  // Gates: not scored, but they must hold for a filter hit.
  const ageMin = (now - token.createdAt) / MIN;
  const ageOk = !f.maxAgeMin.enabled || ageMin <= f.maxAgeMin.value;
  const padOk = !f.launchpads.length || f.launchpads.includes(token.launchpad);
  const onDex = token.status === 'dex' || token.status === 'migrated';
  const onCurve = token.status === 'curve';
  // liquidityUsd is the pool's liquidity on a DEX, and the quote raised while on a bonding curve
  const liqOk =
    (!f.poolLiquidity.enabled || !onDex || (token.liquidityUsd ?? 0) >= f.poolLiquidity.min) &&
    (!f.curveRaised.enabled || !onCurve || (token.liquidityUsd ?? 0) >= f.curveRaised.min);
  const repeatOk = !f.hideRepeats || !token.repeat;

  let pass = false;
  if (checks.length && ageOk && padOk && liqOk && repeatOk) {
    pass = f.match === 'any' ? checks.some((c) => c.pass) : checks.every((c) => c.pass);
  }
  return { pass, checks, gates: { ageOk, padOk, liqOk, repeatOk } };
}

/** 0-100 score from how far the token clears each enabled minimum. */
export function scoreToken(token, settings) {
  const f = settings.filters;
  const fullAt = settings.score.fullAt;
  const parts = [];
  const add = (key, value, threshold) => {
    const s = logScale(value, threshold, fullAt);
    if (s !== null) parts.push({ key, value, threshold, multiple: threshold > 0 ? value / threshold : 0, s });
  };
  if (f.mcap.enabled) add('mcap', token.mcapUsd ?? 0, f.mcap.min);
  if (f.volume.enabled) add('volume', volumeIn(token, f.volume.window), f.volume.min);
  if (f.holders.enabled) add('holders', token.holders ?? 0, f.holders.min);
  if (f.liquidity.enabled) add('liquidity', token.liquidityUsd ?? 0, f.liquidity.min);
  if (!parts.length) return { score: 0, parts };
  const mean = parts.reduce((a, p) => a + p.s, 0) / parts.length;
  return { score: Math.round(mean * 100), parts };
}

/** Holders gained within the last `windowMin` minutes, from the token's sampled history. */
export function holderGain(token, windowMin, now = Date.now()) {
  const hist = token.holderHistory;
  if (!hist?.length || token.holders == null) return 0;
  const cutoff = now - windowMin * MIN;
  // oldest sample inside the window (or the last one before it)
  let base = null;
  for (const [ts, n] of hist) {
    if (ts <= cutoff) base = n;
    else {
      if (base === null) base = n;
      break;
    }
  }
  return base === null ? 0 : Math.max(0, token.holders - base);
}

/** Zero2Hero logic: situational signals. Returns the list of signals that fired, each with a reason. */
export function smartSignals(token, settings, now = Date.now()) {
  const sm = settings.smart;
  if (!sm.enabled) return [];
  const S = sm.signals;
  const out = [];
  const ageMin = (now - token.createdAt) / MIN;
  const v = token.vol ?? {};
  const fire = (key, reason) => out.push({ key, label: S[key].label, reason });

  if (S.surge.enabled && (v.m5 ?? 0) >= S.surge.minM5 && (v.h1 ?? 0) > 0) {
    const pace = ((v.m5 ?? 0) * 12) / v.h1;
    if (pace >= S.surge.pace) fire('surge', `last 5 min trading at ${pace.toFixed(1)}x the hourly pace`);
  }
  if (S.turnover.enabled && (token.mcapUsd ?? 0) >= S.turnover.minMcap) {
    const ratio = (v.h1 ?? 0) / token.mcapUsd;
    if (ratio >= S.turnover.ratio) fire('turnover', `1h volume is ${(ratio * 100).toFixed(0)}% of market cap`);
  }
  const t = token.txns?.h1;
  if (S.buyers.enabled && t) {
    const total = (t.buys ?? 0) + (t.sells ?? 0);
    if (total >= S.buyers.minTxns) {
      const share = t.buys / total;
      if (share >= S.buyers.share) fire('buyers', `${Math.round(share * 100)}% of ${total} trades in 1h are buys`);
    }
  }
  if (S.holderRush.enabled) {
    const gain = holderGain(token, S.holderRush.windowMin, now);
    if (gain >= S.holderRush.gain) fire('holderRush', `+${gain} holders in ${S.holderRush.windowMin} min`);
  }
  const ageKnown = !token.ageUnknown;
  if (S.fastCurve.enabled && ageKnown && token.status === 'curve' && (token.curveProgress ?? 0) >= S.fastCurve.progress && ageMin <= S.fastCurve.withinMin) {
    fire('fastCurve', `bonding curve ${Math.round(token.curveProgress)}% full after ${Math.max(1, Math.round(ageMin))} min`);
  }
  if (S.earlyPaid.enabled && ageKnown && token.dexPaidAt && (token.dexPaidAt - token.createdAt) / MIN <= S.earlyPaid.withinMin) {
    fire('earlyPaid', `DexScreener paid ${Math.max(1, Math.round((token.dexPaidAt - token.createdAt) / MIN))} min after launch`);
  }
  if (S.fastGrad.enabled && ageKnown && token.graduatedAt && (token.graduatedAt - token.createdAt) / MIN <= S.fastGrad.withinMin) {
    fire('fastGrad', `graduated ${Math.max(1, Math.round((token.graduatedAt - token.createdAt) / MIN))} min after launch`);
  }
  return out;
}

/** Full evaluation used by the engine. */
export function evaluate(token, settings, now = Date.now()) {
  const filter = checkFilters(token, settings, now);
  const { score, parts } = scoreToken(token, settings);
  const signals = smartSignals(token, settings, now);
  const g = filter.gates;
  const smartPass = settings.smart.enabled && signals.length >= settings.smart.minSignals && g.padOk && g.liqOk && g.repeatOk;
  const kind = filter.pass && smartPass ? 'both' : filter.pass ? 'filter' : smartPass ? 'smart' : null;
  return { hit: kind !== null, kind, score, parts, checks: filter.checks, signals };
}

/**
 * Tier from score: 1 = D, 2 = C, 3 = B, 4 = A, 5 = S.
 * S starts at `sAt` (settings.alerts.discoAt, default 90); A from 75, B from 55, C from 35, D below.
 */
export const TIER_BANDS = { A: 75, B: 55, C: 35 };
export const TIER_LETTERS = ['', 'D', 'C', 'B', 'A', 'S'];
export const S_TIER = 5;
export function tierFor(score, sAt = 90) {
  if (score >= sAt) return 5; // S
  if (score >= TIER_BANDS.A) return 4;
  if (score >= TIER_BANDS.B) return 3;
  if (score >= TIER_BANDS.C) return 2;
  return 1;
}
export const tierLetter = (tier) => TIER_LETTERS[tier] ?? 'D';
