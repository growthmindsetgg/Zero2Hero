// GeckoTerminal: fallback market data for pools DexScreener does not index (common for Uniswap v4 on Monad).
// Public API, ~30 req/min. One call covers up to 30 tokens including their top pools.
import { Limiter, getJson } from './limiter.js';

const BASE = 'https://api.geckoterminal.com/api/v2/networks/monad';
const HEADERS = { accept: 'application/json;version=20230302' };
// Shared by every GeckoTerminal caller (market data, top memes): the public API allows ~30 requests a minute.
export const geckoLimiter = new Limiter(20);
const limiter = geckoLimiter;

const num = (x) => (x == null || x === '' ? undefined : Number(x));
const DEX_LABEL = { 'uniswap-v4-monad': 'Uniswap V4', 'uniswap-v3-monad': 'Uniswap V3', 'uniswap-v2-monad': 'Uniswap V2', nadswap: 'NadSwap' };

export async function fetchGecko(addresses) {
  const out = new Map();
  if (!addresses.length) return out;
  await limiter.take();
  const j = await getJson(`${BASE}/tokens/multi/${addresses.join(',')}?include=top_pools`, { headers: HEADERS });
  const pools = new Map((j.included ?? []).filter((p) => p.type === 'pool').map((p) => [p.id, p]));
  for (const t of j.data ?? []) {
    const a = t.attributes ?? {};
    const addr = a.address?.toLowerCase();
    if (!addr) continue;
    const mine = (t.relationships?.top_pools?.data ?? []).map((r) => pools.get(r.id)).filter(Boolean);
    const sum = (f) => mine.reduce((acc, p) => acc + (num(f(p.attributes)) ?? 0), 0);
    const top = mine.sort((x, y) => (num(y.attributes.reserve_in_usd) ?? 0) - (num(x.attributes.reserve_in_usd) ?? 0))[0];
    const dexId = top?.relationships?.dex?.data?.id;
    out.set(addr, {
      priceUsd: num(a.price_usd),
      mcapUsd: num(a.market_cap_usd) ?? num(a.fdv_usd),
      fdvUsd: num(a.fdv_usd),
      liquidityUsd: mine.length ? sum((p) => p.reserve_in_usd) : num(a.total_reserve_in_usd),
      vol: { m5: sum((p) => p.volume_usd?.m5), h1: sum((p) => p.volume_usd?.h1), h24: sum((p) => p.volume_usd?.h24) },
      txns: {
        m5: { buys: sum((p) => p.transactions?.m5?.buys), sells: sum((p) => p.transactions?.m5?.sells) },
        h1: { buys: sum((p) => p.transactions?.h1?.buys), sells: sum((p) => p.transactions?.h1?.sells) },
        h24: { buys: sum((p) => p.transactions?.h24?.buys), sells: sum((p) => p.transactions?.h24?.sells) },
      },
      pairCreatedAt: top?.attributes?.pool_created_at ? Date.parse(top.attributes.pool_created_at) : undefined,
      // own keys only: a dex id like "__proto__" must not turn the label into an object (React can't render it)
      dexLabel: typeof dexId === 'string' ? (Object.hasOwn(DEX_LABEL, dexId) ? DEX_LABEL[dexId] : dexId.slice(0, 48)) : undefined,
      marketSource: 'GeckoTerminal',
      gtUpdatedAt: Date.now(),
    });
  }
  return out;
}
