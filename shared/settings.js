// Settings shape, defaults and validation. Pure: used by the server (its own settings, for the Telegram bot
// later) and by every browser (each visitor's filters live in their own browser).

// Defaults are calibrated to Monad as measured in Dec 2026 (MON ~ $0.0084): a nad.fun token launches near
// $550 market cap and graduates near $6.4k; new Uniswap v4 memes sit at $2-4k with $2-5k pools.
// Raise them in the Filters panel when the market heats up.
export const DEFAULT_SETTINGS = {
  filters: {
    match: 'all', // 'all' = every enabled filter must pass, 'any' = one is enough
    mcap: { enabled: true, min: 3000, max: 0 }, // USD; max 0 = no cap
    volume: { enabled: true, min: 500, window: 'h1' }, // USD over m5 | h1 | h24
    holders: { enabled: true, min: 25 },
    liquidity: { enabled: false, min: 2000 }, // USD
    maxAgeMin: { enabled: false, value: 1440 }, // only tokens younger than this
    poolLiquidity: { enabled: true, min: 1000 }, // DEX-traded tokens need this much pool liquidity, so dust pools can't fake a market cap
    curveRaised: { enabled: true, min: 500 }, // bonding-curve tokens need this much raised (USD), so bot churn on an empty curve can't pin them
    hideRepeats: true, // skip copy-paste tokens (same launcher, same symbol, 3+ times) and bot-farm tokens (shared/spam.js)
    launchpads: [], // empty = all launchpads
  },
  // "Zero2Hero logic": situational signals that pin a token even if it misses your filters.
  smart: {
    enabled: true,
    minSignals: 2,
    signals: {
      surge: { enabled: true, label: 'Volume surge', pace: 1.5, minM5: 100 },
      turnover: { enabled: true, label: 'Heavy turnover', ratio: 0.5, minMcap: 1000 },
      buyers: { enabled: true, label: 'Buyers in control', share: 0.65, minTxns: 15 },
      holderRush: { enabled: true, label: 'Holder rush', gain: 10, windowMin: 10 },
      fastCurve: { enabled: true, label: 'Fast bonding curve', progress: 50, withinMin: 60 },
      earlyPaid: { enabled: true, label: 'Paid DexScreener early', withinMin: 120 },
      fastGrad: { enabled: true, label: 'Graduated fast', withinMin: 120 },
    },
  },
  score: {
    fullAt: 10, // a metric at 10x its threshold scores 100
  },
  alerts: {
    sound: true,
    popups: { graduated: true, migrated: true, dex_paid: true, launch: false },
    sTierAt: 90, // score at which a token becomes S tier (siren, music, 3D celebration). Was `discoAt`.
  },
};

function isObj(v) {
  return v && typeof v === 'object' && !Array.isArray(v);
}

/** Deep-merge `patch` onto `base`, keeping only keys that exist in the defaults' shape. */
function mergeShape(base, patch, shape) {
  if (!isObj(shape)) {
    if (Array.isArray(shape)) return Array.isArray(patch) ? patch.filter((x) => typeof x === 'string').slice(0, 50) : base;
    if (typeof shape === 'number') {
      const n = Number(patch);
      return Number.isFinite(n) && n >= 0 ? n : base;
    }
    if (typeof shape === 'boolean') return typeof patch === 'boolean' ? patch : base;
    if (typeof shape === 'string') return typeof patch === 'string' ? patch.slice(0, 64) : base;
    return base;
  }
  const out = {};
  for (const k of Object.keys(shape)) {
    out[k] = isObj(patch) && k in patch ? mergeShape(base?.[k] ?? shape[k], patch[k], shape[k]) : base?.[k] ?? shape[k];
  }
  return out;
}

/**
 * Settings saved by older versions use old key names: map them to the new ones (the new name wins when both
 * are present). Settings live in every visitor's localStorage and in the server's database, so old names
 * keep arriving long after a rename.
 */
function renamedKeys(patch) {
  const a = isObj(patch) ? patch.alerts : null;
  if (!isObj(a) || !('discoAt' in a)) return patch;
  const { discoAt, ...alerts } = a;
  return { ...patch, alerts: 'sTierAt' in alerts ? alerts : { ...alerts, sTierAt: discoAt } };
}

/** Apply a (possibly partial or untrusted) patch to settings and return a complete, valid settings object. */
export function applySettings(current, patch) {
  const s = mergeShape(current ?? DEFAULT_SETTINGS, renamedKeys(patch), DEFAULT_SETTINGS);
  if (!['all', 'any'].includes(s.filters.match)) s.filters.match = 'all';
  if (!['m5', 'h1', 'h24'].includes(s.filters.volume.window)) s.filters.volume.window = 'h1';
  s.score.fullAt = Math.max(1.5, s.score.fullAt);
  s.smart.minSignals = Math.max(1, Math.round(s.smart.minSignals));
  // Signal labels are display text owned by the app, not by stored or submitted settings.
  for (const [k, sig] of Object.entries(s.smart.signals)) sig.label = DEFAULT_SETTINGS.smart.signals[k].label;
  return s;
}
