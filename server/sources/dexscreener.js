// DexScreener: market data enrichment + "DEX paid" detection. Public API, no key.
// Published limits: pairs/tokens endpoints 300 req/min, profiles/boosts/orders 60 req/min.
import { Limiter, getJson } from './limiter.js';

const BASE = 'https://api.dexscreener.com';
export const CHAIN = 'monad';
const fast = new Limiter(240); // stay under 300/min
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
    const sum = (f) => list.reduce((acc, p) => acc + (f(p) ?? 0), 0);
    const info = list.find((p) => p.info)?.info;
    const socials = {};
    for (const s of info?.socials ?? []) if (s.type && s.url) socials[s.type] = s.url;
    const site = info?.websites?.[0]?.url;
    if (site) socials.website = site;
    out.set(a, {
      priceUsd: top.priceUsd != null ? Number(top.priceUsd) : undefined,
      mcapUsd: top.marketCap ?? top.fdv,
      fdvUsd: top.fdv,
      liquidityUsd: sum((p) => p.liquidity?.usd),
      vol: { m5: sum((p) => p.volume?.m5), h1: sum((p) => p.volume?.h1), h6: sum((p) => p.volume?.h6), h24: sum((p) => p.volume?.h24) },
      txns: {
        m5: { buys: sum((p) => p.txns?.m5?.buys), sells: sum((p) => p.txns?.m5?.sells) },
        h1: { buys: sum((p) => p.txns?.h1?.buys), sells: sum((p) => p.txns?.h1?.sells) },
        h24: { buys: sum((p) => p.txns?.h24?.buys), sells: sum((p) => p.txns?.h24?.sells) },
      },
      priceChange: top.priceChange,
      pair: top.pairAddress,
      dexId: top.dexId,
      pairCreatedAt: top.pairCreatedAt,
      image: info?.imageUrl || undefined,
      socials: Object.keys(socials).length ? socials : undefined,
      boosts: top.boosts?.active || undefined,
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
  return profile ? { kind: profile.type, ts: profile.paymentTimestamp || Date.now(), all: approved.map((o) => o.type) } : null;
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
