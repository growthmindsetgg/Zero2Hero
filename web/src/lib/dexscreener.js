// DexScreener's public API, called from the browser (CORS open, ~300 requests/min per visitor).
const BASE = 'https://api.dexscreener.com';
const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(a);
const httpsOr = (u) => (typeof u === 'string' && /^https:\/\//.test(u) ? u : undefined);

async function get(path) {
  const r = await fetch(BASE + path, { signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}

/** One row per Monad token, from its most liquid pair. */
export function toTokens(pairs) {
  const best = new Map();
  for (const p of pairs ?? []) {
    if (p?.chainId !== 'monad' || !isAddr(p.baseToken?.address)) continue;
    const a = p.baseToken.address.toLowerCase();
    const liq = p.liquidity?.usd ?? 0;
    if (best.has(a) && (best.get(a).liqUsd ?? 0) >= liq) continue;
    best.set(a, {
      address: a,
      name: String(p.baseToken.name ?? '').slice(0, 48),
      symbol: String(p.baseToken.symbol ?? '').slice(0, 24),
      image: httpsOr(p.info?.imageUrl),
      priceUsd: Number(p.priceUsd) || undefined,
      change1h: p.priceChange?.h1,
      change24: p.priceChange?.h24,
      vol24: p.volume?.h24,
      vol1h: p.volume?.h1,
      liqUsd: liq || undefined,
      mcapUsd: p.marketCap || p.fdv || undefined,
      dex: p.dexId,
      url: httpsOr(p.url),
      createdAt: p.pairCreatedAt,
    });
  }
  return [...best.values()];
}

/** Search Monad tokens by name, ticker or contract address. */
export async function searchTokens(q) {
  q = q.trim();
  if (!q) return [];
  if (isAddr(q)) return toTokens(await get(`/tokens/v1/monad/${q}`));
  const j = await get(`/latest/dex/search?q=${encodeURIComponent(q)}`);
  return toTokens(j.pairs).sort((a, b) => (b.vol24 ?? 0) - (a.vol24 ?? 0));
}

/** Live market data for up to 30 tokens per call. */
export async function tokensInfo(addresses) {
  const out = [];
  for (let i = 0; i < addresses.length; i += 30) out.push(...toTokens(await get(`/tokens/v1/monad/${addresses.slice(i, i + 30).join(',')}`)));
  return out;
}
