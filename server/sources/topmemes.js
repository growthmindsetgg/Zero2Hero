// Leaderboards across the whole Monad chain, whatever a token's age or launchpad:
//   memes     memes bought most in the last 24h (at least $100), with a watch for single buys of $2,000+
//   tokens24  every token (stablecoins aside) bought most in the last 24h
//   tokens7d  the same over 7 days
//   mcap      the largest tokens by market cap
//
// Sources: GeckoTerminal's busiest Monad pools (by 24h volume and by 24h trades), merged with the tokens this server
// already tracks (new launches, bonding curves GeckoTerminal does not list). GeckoTerminal gives volume and trade
// counts, not buy volume, so "bought" is estimated as volume x the buys' share of trades. 7-day volume comes from each
// token's main pool's daily candles. Big buys come from the top memes' trade lists (exact USD size per trade).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getJson, sleep } from './limiter.js';
import { geckoLimiter } from './geckoterminal.js';
import { allTokens, setStatus, setTopMemesGetter } from '../engine.js';
import { bus } from '../bus.js';
import { isSpam } from '../../shared/spam.js';

const BASE = 'https://api.geckoterminal.com/api/v2/networks/monad';
const HEADERS = { accept: 'application/json;version=20230302' };
export const MIN_BOUGHT_USD = 100; // memes are listed only with at least this much bought in 24h
export const BIG_BUY_USD = 2000; // a single buy this big beeps
const LIST_SIZE = 25;
const REFRESH_MS = 5 * 60_000;
const POOL_TTL = 40 * 60_000; // a pool missing from a (rate-limited, partial) refresh is kept this long
const WEEK_REFRESH_MS = 60 * 60_000; // each token's 7-day figure is re-read hourly
const WEEK_TICK_MS = 10 * 60_000; // missing ones (rate limited, new candidates) are tried every 10 minutes
const WEEK_CANDIDATES = 45;
const BIG_SCAN_MS = 40_000; // one pool's trade list per tick (GeckoTerminal's free limit is shared)
const BIG_POOLS = 12; // how many of the top memes are watched for big buys
const BIG_FRESH_MS = 15 * 60_000; // older big buys are listed quietly (no beep)
const MCAP_MIN_LIQ = 2000; // a market cap with less liquidity behind it than this is not credible
const DAY = 86_400_000;
const WEEK_FILE = fileURLToPath(new URL('../../data/top7d.json', import.meta.url));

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
const left = (sym, name) => isStable(sym) || isBaseAsset(sym, name);
export const isMemeSymbol = (sym) => {
  if (typeof sym !== 'string' || !sym) return false;
  if (isStable(sym) || NOT_MEME.has(sym.toUpperCase())) return false;
  return !isStock(sym);
};

const n = (x) => (x == null || x === '' || !Number.isFinite(Number(x)) ? 0 : Number(x));
const safeHttps = (u) => (typeof u === 'string' && /^https:\/\//.test(u) && u.length < 1024 ? u : undefined);
const clip = (s, len = 48) => (typeof s === 'string' ? s.slice(0, len) : undefined);
const isAddr = (a) => /^0x[0-9a-f]{40}$/.test(a);

/** Estimated USD bought from volume and trade counts. */
export function boughtUsd(vol, buys, sells) {
  const total = buys + sells;
  return total > 0 ? vol * (buys / total) : 0;
}

const EMPTY = { updatedAt: 0, memes: [], tokens24: [], tokens7d: [], mcap: [], bigBuys: [] };
let top = { ...EMPTY };
const poolCache = new Map(); // pool address -> { at, pool: GeckoTerminal pool, base: token attributes }
const week = new Map(); // token address -> { vol, at } : 7-day volume of the main pool, scaled to all pools
let weekSeen = new Map(); // token address -> { lastSeen, pool } : tokens that were near the top this week
let bigBuys = [];
const bigSeen = new Set(); // tx hash + token
const scannedPools = new Set(); // pools whose trade list was read at least once (first read is history: no beep)
let bigCursor = 0;

export const getTopMemes = () => top;
setTopMemesGetter(getTopMemes);

async function gt(path, retry = true) {
  await geckoLimiter.take();
  try {
    return await getJson(`${BASE}${path}`, { headers: HEADERS, timeout: 15_000 });
  } catch (e) {
    if (e.status === 429 && retry) {
      await sleep(20_000); // the public limit is per minute: wait it out once
      return gt(path, false);
    }
    throw e;
  }
}

/** Remember the pools (and their base tokens) from GeckoTerminal pool pages. */
export function cachePools(pages, cache = poolCache, now = Date.now()) {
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

// Lists are sent without the internal pool list; browsers do not need it.
const slim = (list) => list.map(({ pools, ...r }) => r);

function publish() {
  const now = Date.now();
  bigBuys = bigBuys.filter((b) => now - b.ts < DAY).slice(0, 30);
  const weekVol = new Map([...week].map(([a, w]) => [a, w.vol]));
  const lists = buildLists(mergeOwn(aggregatePools(poolCache), allTokens()), { weekVol, bigBuys, now });
  lastMemes = lists.memes;
  lastTokens = lists.tokens24;
  top = {
    updatedAt: now,
    memes: slim(lists.memes),
    tokens24: slim(lists.tokens24),
    tokens7d: slim(lists.tokens7d),
    mcap: slim(lists.mcap),
    bigBuys,
  };
  bus.emit('sse', { type: 'top', data: top });
}
let lastMemes = [];
let lastTokens = [];

async function refresh() {
  const pages = [];
  let failed = 0;
  for (const [sort, count] of [['h24_volume_usd_desc', 5], ['h24_tx_count_desc', 2]]) {
    for (let page = 1; page <= count; page++) {
      try {
        pages.push(await gt(`/pools?sort=${sort}&page=${page}&include=base_token`));
      } catch {
        failed++;
      }
    }
  }
  cachePools(pages);
  publish();
  if (!pages.length) throw new Error('GeckoTerminal unavailable');
  return failed;
}

// ---------- 7 days ----------
function loadWeek() {
  try {
    if (!existsSync(WEEK_FILE)) return;
    const j = JSON.parse(readFileSync(WEEK_FILE, 'utf8'));
    weekSeen = new Map(Object.entries(j).filter(([a, v]) => isAddr(a) && Date.now() - v.lastSeen < 7 * DAY));
  } catch {
    /* a damaged file only costs this week's history */
  }
}

async function refreshWeek() {
  const now = Date.now();
  // Today's busiest tokens, plus any that were busy earlier this week (they may have cooled off since).
  const rows = aggregatePools(poolCache);
  for (const r of lastTokens.slice(0, WEEK_CANDIDATES)) {
    if (r.pools?.[0]) weekSeen.set(r.address, { lastSeen: now, pool: r.pools[0], vol24: r.volUsd, poolVol24: rows.get(r.address)?.pools[0]?.volUsd });
  }
  for (const [a, v] of weekSeen) if (now - v.lastSeen > 7 * DAY) weekSeen.delete(a);
  try {
    writeFileSync(WEEK_FILE, JSON.stringify(Object.fromEntries(weekSeen)));
  } catch {
    /* read-only disk: keep it in memory */
  }
  const todo = [...weekSeen].filter(([a]) => !week.has(a) || now - week.get(a).at > WEEK_REFRESH_MS);
  for (const [addr, v] of todo) {
    if (!/^0x[0-9a-f]{40,64}$/i.test(v.pool)) continue;
    try {
      const j = await gt(`/pools/${v.pool}/ohlcv/day?limit=7&currency=usd`, false);
      const candles = j?.data?.attributes?.ohlcv_list ?? [];
      const poolVol = candles.filter((c) => now - c[0] * 1000 < 7 * DAY).reduce((s, c) => s + n(c[5]), 0);
      // Only the main pool's candles are read; scale them by the token's other pools' share of today's volume.
      const scale = v.poolVol24 > 0 && v.vol24 > v.poolVol24 ? v.vol24 / v.poolVol24 : 1;
      week.set(addr, { vol: poolVol * scale, at: Date.now() });
    } catch {
      /* next round */
    }
  }
  for (const a of week.keys()) if (!weekSeen.has(a)) week.delete(a);
  publish();
}

// ---------- big buys ----------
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

async function scanBigBuys() {
  const targets = lastMemes.filter((m) => m.pools?.length).slice(0, BIG_POOLS);
  if (!targets.length) return;
  const m = targets[bigCursor++ % targets.length];
  const pool = m.pools[0];
  const json = await gt(`/pools/${pool}/trades?trade_volume_in_usd_greater_than=${BIG_BUY_USD}`, false);
  const first = !scannedPools.has(pool);
  scannedPools.add(pool);
  const now = Date.now();
  let added = false;
  for (const b of bigBuysFrom(json, m.address, m)) {
    if (bigSeen.has(b.id)) continue;
    bigSeen.add(b.id);
    bigBuys.unshift(b);
    added = true;
    // The first read of a pool is history; after that, a buy from the last few minutes is news.
    if (!first && now - b.ts < BIG_FRESH_MS) bus.emit('sse', { type: 'bigbuy', data: b });
  }
  if (added) {
    bigBuys.sort((a, b) => b.ts - a.ts);
    publish();
  }
}

export function startTopMemes() {
  loadWeek();
  const loop = async () => {
    try {
      const failed = await refresh();
      setStatus('top memes', true, failed ? `${failed} page(s) rate limited` : undefined);
    } catch (e) {
      setStatus('top memes', false, e.message);
    }
  };
  loop().then(() => refreshWeek().catch(() => {}));
  setInterval(loop, REFRESH_MS).unref();
  setInterval(() => refreshWeek().catch(() => {}), WEEK_TICK_MS).unref();
  setInterval(() => scanBigBuys().catch(() => {}), BIG_SCAN_MS).unref();
}
