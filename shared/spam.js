// Bot-farm detection. Pure: used by the server (to flag tokens) and safe to use in the browser.
//
// Some launcher contracts mass-deploy tokens: hundreds a day, every one with a new name and symbol, a tiny
// pool (~$380 market cap), one buy and no holders. The copy-paste rule (same launcher + same symbol 3+ times)
// never fires for them because the symbols differ. Instead, look at the launcher (and the deploying wallet):
// one that launched many tokens in the last day, almost none of which show any life, is a farm. Its dead
// tokens get `farm: true` and are hidden by default; a farm token that picks up real activity loses the
// flag and shows again (and can be pinned), so nothing real is lost.

export const FARM = {
  minLaunches: 10, // launches in the window before a launcher or wallet can count as a farm
  windowMs: 24 * 3600_000,
  maxLiveShare: 0.2, // a launcher whose tokens show life more often than this is a real launchpad
};

/** Some sign of real activity: a handful of holders, some volume or a few trades. */
export function hasTraction(t) {
  const tx = t.txns?.h24;
  return (t.holders ?? 0) >= 5 || (t.vol?.h24 ?? 0) >= 100 || (tx?.buys ?? 0) + (tx?.sells ?? 0) >= 10;
}

// Only launchers we can't name are judged: runtime-registered "Contract 0x…" launchers and direct deploys.
// Known launchpads (nad.fun, the 0xd674 launchpad, …) have many creators and real tokens among the dead ones.
const judged = (t) => typeof t.launchpad === 'string' && (t.launchpad.startsWith('via-') || t.launchpad === 'direct');

/** The groups a token counts towards: its launcher contract, and the wallet that deployed it. */
export function farmKeys(t) {
  if (!judged(t) || t.sim) return [];
  const keys = [];
  if (t.launchpad !== 'direct') keys.push('pad:' + t.launchpad);
  if (t.creator) keys.push('creator:' + t.creator);
  return keys;
}

/**
 * Find farms among `tokens` (any iterable of token records).
 * Returns { farms: Set of group keys, flagged: Set of addresses that should carry `farm: true` }.
 */
export function findFarms(tokens, now = Date.now(), opts = FARM) {
  const groups = new Map(); // key -> { n, live }
  const list = [];
  for (const t of tokens) {
    const keys = farmKeys(t);
    if (!keys.length) continue;
    list.push([t, keys]);
    if (!(now - t.createdAt < opts.windowMs)) continue;
    const live = hasTraction(t);
    for (const k of keys) {
      const g = groups.get(k) ?? { n: 0, live: 0 };
      g.n++;
      if (live) g.live++;
      groups.set(k, g);
    }
  }
  const farms = new Set();
  for (const [k, g] of groups) if (g.n >= opts.minLaunches && g.live / g.n <= opts.maxLiveShare) farms.add(k);
  const flagged = new Set();
  for (const [t, keys] of list) if (!hasTraction(t) && keys.some((k) => farms.has(k))) flagged.add(t.address);
  return { farms, flagged };
}

/** Should this (new) token be flagged, given the farms found so far? */
export function isFarmToken(t, farms) {
  return !hasTraction(t) && farmKeys(t).some((k) => farms.has(k));
}

/** Hidden by "hide copy-paste" (settings.filters.hideRepeats): copy-paste repeats and bot-farm tokens. */
export const isSpam = (t) => !!(t.repeat || t.farm);
