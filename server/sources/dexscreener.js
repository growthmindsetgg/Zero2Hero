// DexScreener: market data enrichment + "DEX paid" detection. Public API, no key.
// Published limits: pairs/tokens endpoints 300 req/min, profiles/boosts/orders 60 req/min.
import { Limiter, getJson } from './limiter.js';

const BASE = 'https://api.dexscreener.com';
export const CHAIN = 'monad';
const fast = new Limiter(240); // stay under 300/min

// The API's fields are untrusted: numbers must be finite numbers, labels short strings, so a malformed or
// hostile answer can't put objects, huge strings or NaN into token records that every visitor receives.
const n = (x) => {
  const v = typeof x === 'string' ? Number(x) : x;
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
};
const str = (x, max = 64) => (typeof x === 'string' && x ? x.slice(0, max) : undefined);
const SOCIAL_KEYS = new Set(['twitter', 'telegram', 'discord', 'website', 'tiktok', 'instagram', 'youtube', 'reddit']);
const slow = new Limiter(50); // stay under 60/min

/**
 * Fetch market data for up to 30 token addresses in one call.
 * Returns Map(address -> fields for upsertToken). Tokens without pairs are absent.
 */
export async function fetchTokens(addresses) {
  const out = new Map();
  if (!addresses.length) return out;
  await fast.take();
  const pairs = await getJson(`${BASE}/tokens/v1/${CHAIN}/${addresses.join(',')}`);
  if (!Array.isArray(pairs)) return out;
  const byToken = new Map();
  for (const p of pairs) {
    const a = p.baseToken?.address?.toLowerCase();
    if (!a) continue;
    if (!byToken.has(a)) byToken.set(a, []);
    byToken.get(a).push(p);
  }
  for (const [a, list] of byToken) {
    list.sort((x, y) => (y.liquidity?.usd ?? 0) - (x.liquidity?.usd ?? 0));
    const top = list[0];
    const sum = (f) => list.reduce((acc, p) => acc + (n(f(p)) ?? 0), 0);
    const info = list.find((p) => p.info)?.info;
    const socials = {};
    for (const s of Array.isArray(info?.socials) ? info.socials : []) if (SOCIAL_KEYS.has(s?.type) && str(s.url, 300)) socials[s.type] = str(s.url, 300);
    const site = str(Array.isArray(info?.websites) ? info.websites[0]?.url : undefined, 300);
    if (site) socials.website = site;
    out.set(a, {
      priceUsd: n(top.priceUsd),
      mcapUsd: n(top.marketCap) ?? n(top.fdv),
      fdvUsd: n(top.fdv),
      liquidityUsd: sum((p) => p.liquidity?.usd),
      vol: { m5: sum((p) => p.volume?.m5), h1: sum((p) => p.volume?.h1), h6: sum((p) => p.volume?.h6), h24: sum((p) => p.volume?.h24) },
      txns: {
        m5: { buys: sum((p) => p.txns?.m5?.buys), sells: sum((p) => p.txns?.m5?.sells) },
        h1: { buys: sum((p) => p.txns?.h1?.buys), sells: sum((p) => p.txns?.h1?.sells) },
        h24: { buys: sum((p) => p.txns?.h24?.buys), sells: sum((p) => p.txns?.h24?.sells) },
      },
      priceChange: top.priceChange && typeof top.priceChange === 'object' ? Object.fromEntries(['m5', 'h1', 'h6', 'h24'].map((k) => [k, n(top.priceChange[k])]).filter(([, v]) => v !== undefined)) : undefined,
      pair: str(top.pairAddress, 80),
      dexId: str(top.dexId, 48),
      pairCreatedAt: n(top.pairCreatedAt),
      image: str(info?.imageUrl, 500),
      socials: Object.keys(socials).length ? socials : undefined,
      boosts: n(top.boosts?.active) || undefined,
      dsUpdatedAt: Date.now(),
    });
  }
  return out;
}

/** Paid orders for one token. Returns the approved token-profile order, if any. */
export async function fetchPaid(address) {
  await slow.take();
  const res = await getJson(`${BASE}/orders/v1/${CHAIN}/${address}`);
  const orders = Array.isArray(res) ? res : res?.orders ?? [];
  const approved = orders.filter((o) => o.status === 'approved');
  const profile = approved.find((o) => o.type === 'tokenProfile') || approved[0];
  return profile ? { kind: str(profile.type, 32), ts: n(profile.paymentTimestamp) || Date.now(), all: approved.map((o) => str(o.type, 32)).filter(Boolean).slice(0, 10) } : null;
}

/** Latest token profiles across chains (a paid profile appears here soon after payment). */
export async function latestProfiles() {
  await slow.take();
  const res = await getJson(`${BASE}/token-profiles/latest/v1`);
  return (Array.isArray(res) ? res : []).filter((p) => p.chainId === CHAIN);
}

/** Latest boosts across chains. */
export async function latestBoosts() {
  await slow.take();
  const res = await getJson(`${BASE}/token-boosts/latest/v1`);
  return (Array.isArray(res) ? res : []).filter((p) => p.chainId === CHAIN);
}

/** Newest pairs on Monad via search (used to discover tokens that did not come from a known launchpad). */
export async function searchPairs(query) {
  await fast.take();
  const res = await getJson(`${BASE}/latest/dex/search?q=${encodeURIComponent(query)}`);
  return (res?.pairs ?? []).filter((p) => p.chainId === CHAIN);
}
