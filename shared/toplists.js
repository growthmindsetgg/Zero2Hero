// Leaderboard rules, pure: used by the server (server/sources/topmemes.js) and by the Vercel cloud function
// (cloud/), so the lists are filtered the same way whether or not the Zero2Hero server is running.
import { isSpam } from './spam.js';

export const MIN_BOUGHT_USD = 100; // memes are listed only with at least this much bought in 24h
export const BIG_BUY_USD = 2000; // a single buy this big beeps
export const LIST_SIZE = 25;
export const POOL_TTL = 40 * 60_000; // a pool missing from a (rate-limited, partial) refresh is kept this long
export const MCAP_MIN_LIQ = 2000; // a market cap with less liquidity behind it than this is not credible
export const DAY = 86_400_000;

// Stablecoins: "buying" them is moving money, not picking a token.
const STABLE = new Set('USDC USDT USDT0 AUSD USDG USD1 DAI GHO FRXUSD EURW EURC USDE SUSDE PYUSD'.split(' '));
export const isStable = (sym) => typeof sym === 'string' && (STABLE.has(sym.toUpperCase()) || /USD/i.test(sym));
// Not memes: stablecoins, the chain's majors, liquid-staked MON, bridged/wrapped assets and tokenized stocks.
const NOT_MEME = new Set(
  'MON WMON WETH ETH WSTETH WEETH CBETH CBBTC WBTC BTC BTC.B LBTC SOLVBTC XAUT0 PAXG WSOL SOL SHMON SMON GMON APRMON LVMON EZMON MUBOND APR CAKE'.split(' '),
);
// Tokenized stocks: xStocks (NVDAx, wTSLAx), Ondo (TSLAon), plus any whose name is a company's.
const STOCK = /^(w?[A-Z0-9]{1,6}x|[A-Z]{1,6}on)$/;
const STOCK_SYMBOL = new Set(['BNCB']);
const COMPANY = /\b(inc|incorporated|corp|corporation|industries|holdings|ltd|limited|plc|n\.v|s\.a|tokenized|xstocks?|ondo|backed|stock|shares|equity|etf)\b\.?/i;
const isStock = (sym, name) => STOCK.test(sym) || STOCK_SYMBOL.has(sym.toUpperCase()) || (typeof name === 'string' && COMPANY.test(name));
// Left out of every leaderboard: MON itself and its wrapped / liquid-staked forms, wrapped and bridged assets
// (WETH, WBTC, cbBTC, gold) and tokenized stocks. They are the chain's plumbing, not tokens people pick.
const BASE_ASSET = new Set(
  'MON WMON SHMON SMON GMON APRMON LVMON EZMON MUBOND WETH ETH WSTETH WEETH CBETH CBBTC WBTC BTC BTC.B LBTC SOLVBTC XAUT0 PAXG WSOL SOL'.split(' '),
);
export const isBaseAsset = (sym, name) => {
  if (typeof sym !== 'string' || !sym) return false;
  if (BASE_ASSET.has(sym.toUpperCase()) || isStock(sym, name)) return true;
  // "Wrapped …", "Coinbase Wrapped BTC", "aPriori Monad LST", "Staked MON": names that say what they are.
  return typeof name === 'string' && /\b(wrapped|staked|lst)\b/i.test(name);
};
export const left = (sym, name) => isStable(sym) || isBaseAsset(sym, name);
export const isMemeSymbol = (sym) => {
  if (typeof sym !== 'string' || !sym) return false;
  if (isStable(sym) || NOT_MEME.has(sym.toUpperCase())) return false;
  return !isStock(sym);
};

export const n = (x) => (x == null || x === '' || !Number.isFinite(Number(x)) ? 0 : Number(x));
export const safeHttps = (u) => (typeof u === 'string' && /^https:\/\//.test(u) && u.length < 1024 ? u : undefined);
export const clip = (s, len = 48) => (typeof s === 'string' ? s.slice(0, len) : undefined);
export const isAddr = (a) => /^0x[0-9a-f]{40}$/.test(a);

/** Estimated USD bought from volume and trade counts. */
export function boughtUsd(vol, buys, sells) {
  const total = buys + sells;
  return total > 0 ? vol * (buys / total) : 0;
}

/** Remember the pools (and their base tokens) from GeckoTerminal pool pages. */
export function cachePools(pages, cache, now = Date.now()) {
  for (const j of pages) {
    const toks = new Map((j?.included ?? []).filter((t) => t.type === 'token').map((t) => [t.id, t.attributes ?? {}]));
    for (const p of j?.data ?? []) {
      const pool = String(p.attributes?.address ?? '').toLowerCase();
      const base = toks.get(p.relationships?.base_token?.data?.id);
      if (pool && base) cache.set(pool, { at: now, pool: p.attributes, base });
    }
  }
  for (const [k, v] of cache) if (now - v.at > POOL_TTL) cache.delete(k);
  return cache;
}

/** One row per token from the cached pools: summed 24h trades and volume, market data from its busiest pool. */
export function aggregatePools(cache) {
  const rows = new Map();
  for (const [pool, { pool: a, base: bt }] of cache) {
    const addr = String(bt.address ?? '').toLowerCase();
    if (!isAddr(addr) || left(bt.symbol, bt.name)) continue;
    const tx = a.transactions?.h24 ?? {};
    const vol = n(a.volume_usd?.h24);
    const r = rows.get(addr) ?? {
      address: addr,
      name: clip(bt.name),
      symbol: clip(bt.symbol, 24),
      image: safeHttps(bt.image_url),
      meme: isMemeSymbol(bt.symbol),
      buys: 0,
      sells: 0,
      buyers: 0,
      volUsd: 0,
      boughtUsd: 0,
      liqUsd: 0,
      pools: [],
    };
    r.buys += n(tx.buys);
    r.sells += n(tx.sells);
    r.buyers += n(tx.buyers); // the same wallet buying in two pools counts twice: a close enough upper bound
    r.volUsd += vol;
    r.boughtUsd += boughtUsd(vol, n(tx.buys), n(tx.sells));
    r.liqUsd += n(a.reserve_in_usd);
    r.pools.push({ address: pool, volUsd: vol, createdAt: Date.parse(a.pool_created_at) || undefined });
    const mcap = n(a.market_cap_usd) || n(a.fdv_usd);
    if (mcap && (!r.mcapUsd || vol >= (r.topVol ?? 0))) {
      r.mcapUsd = mcap;
      // On-chain value: the token's supply on Monad x price. A bridged token's "market cap" is its worldwide one
      // (WBTC: billions), so the chain-wide ranking uses the fully diluted value computed from Monad's supply.
      r.capUsd = n(a.fdv_usd) || mcap;
      r.priceUsd = n(a.base_token_price_usd) || undefined;
      r.change24 = a.price_change_percentage?.h24 != null ? n(a.price_change_percentage.h24) : undefined;
      r.topVol = vol;
    }
    rows.set(addr, r);
  }
  for (const r of rows.values()) {
    r.pools.sort((x, y) => y.volUsd - x.volUsd);
    r.createdAt = Math.min(...r.pools.map((p) => p.createdAt ?? Infinity));
    if (!Number.isFinite(r.createdAt)) delete r.createdAt;
    delete r.topVol;
  }
  return rows;
}

/** GeckoTerminal rows plus this server's own tokens (new launches, curves), one per address. */
export function mergeOwn(gtRows, ownTokens) {
  const out = new Map();
  for (const r of gtRows.values()) out.set(r.address, { ...r, pools: r.pools.map((p) => p.address) });
  for (const t of ownTokens) {
    if (t.sim || isSpam(t) || !t.symbol || left(t.symbol, t.name)) continue;
    const buys = n(t.txns?.h24?.buys);
    const sells = n(t.txns?.h24?.sells);
    const vol = n(t.vol?.h24);
    const bought = boughtUsd(vol, buys, sells);
    const have = out.get(t.address);
    if (have) {
      // GeckoTerminal may not list every pool (curves, fresh v4 pools): keep the larger figure, add what we know.
      if (bought > have.boughtUsd) Object.assign(have, { buys, sells, volUsd: vol, boughtUsd: bought });
      have.launchpad ??= t.launchpad;
      have.image ??= safeHttps(t.image);
      continue;
    }
    if (bought < MIN_BOUGHT_USD && !(t.mcapUsd > 0 && t.liquidityUsd >= MCAP_MIN_LIQ)) continue;
    out.set(t.address, {
      address: t.address,
      name: t.name,
      symbol: t.symbol,
      image: safeHttps(t.image),
      launchpad: t.launchpad,
      meme: isMemeSymbol(t.symbol),
      buys,
      sells,
      buyers: undefined,
      volUsd: vol,
      boughtUsd: bought,
      liqUsd: n(t.liquidityUsd),
      mcapUsd: t.mcapUsd,
      capUsd: t.fdvUsd ?? t.mcapUsd,
      priceUsd: t.priceUsd,
      change24: t.priceChange?.h24,
      createdAt: t.createdAt,
      pools: t.pool ? [t.pool] : [],
    });
  }
  return out;
}

const listed = (list) => list.slice(0, LIST_SIZE).map((r, i) => ({ ...r, rank: i + 1 }));

/** Every leaderboard from the merged rows. */
export function buildLists(rows, { weekVol = new Map(), bigBuys: bb = [], now = Date.now() } = {}) {
  const all = [...rows.values()];
  const lastBig = new Map();
  for (const b of bb) if (now - b.ts < DAY && (!lastBig.has(b.token) || lastBig.get(b.token).usd < b.usd)) lastBig.set(b.token, b);
  const withBig = (r) => {
    const b = lastBig.get(r.address);
    return b ? { ...r, bigBuy: { usd: b.usd, ts: b.ts } } : r;
  };
  const byBought = (a, b) => b.boughtUsd - a.boughtUsd;
  const week7 = all
    .map((r) => {
      const v = weekVol.get(r.address);
      if (!v) return null;
      const total = r.buys + r.sells;
      const share = total ? r.buys / total : 0.5; // no trades today: assume an even split
      return { ...r, vol7dUsd: v, bought7dUsd: v * share };
    })
    .filter((r) => r && r.bought7dUsd >= MIN_BOUGHT_USD)
    .sort((a, b) => b.bought7dUsd - a.bought7dUsd);
  return {
    memes: listed(all.filter((r) => r.meme && r.boughtUsd >= MIN_BOUGHT_USD).sort(byBought).map(withBig)),
    tokens24: listed(all.filter((r) => r.boughtUsd >= MIN_BOUGHT_USD).sort(byBought).map(withBig)),
    tokens7d: listed(week7.map(withBig)),
    mcap: listed(all.filter((r) => r.capUsd > 0 && r.liqUsd >= MCAP_MIN_LIQ).sort((a, b) => b.capUsd - a.capUsd).map(withBig)),
  };
}

/** Big buys from one pool's trade list. `token` is the meme; a buy is a trade that receives it. */
export function bigBuysFrom(json, token, meta = {}) {
  const out = [];
  for (const t of json?.data ?? []) {
    const a = t.attributes ?? {};
    const usd = n(a.volume_in_usd);
    if (usd < BIG_BUY_USD || a.is_anomalous) continue;
    if (String(a.to_token_address ?? '').toLowerCase() !== token) continue;
    const ts = Date.parse(a.block_timestamp);
    if (!ts) continue;
    out.push({
      id: `${String(a.tx_hash).slice(0, 80)}:${token}`,
      token,
      name: meta.name,
      symbol: meta.symbol,
      image: meta.image,
      usd,
      ts,
      tx: /^0x[0-9a-fA-F]{64}$/.test(a.tx_hash) ? a.tx_hash : undefined,
      buyer: /^0x[0-9a-fA-F]{40}$/.test(a.tx_from_address) ? a.tx_from_address.toLowerCase() : undefined,
    });
  }
  return out;
}

