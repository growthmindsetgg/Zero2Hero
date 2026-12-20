// "Top memes, last 24h": the Monad tokens people bought most in the last 24 hours, whatever their age or launchpad,
// plus a watch for single buys of $2,000 or more on them.
//
// Sources: GeckoTerminal's busiest Monad pools (by 24h volume and by 24h trades), merged with the tokens this server
// already tracks (new launches, bonding curves GeckoTerminal does not list). GeckoTerminal gives 24h totals per pool,
// not buy volume, so "bought" is estimated as volume x the buys' share of trades. Big buys come from each top pool's
// trade list (exact USD size per trade).
import { getJson } from './limiter.js';
import { geckoLimiter } from './geckoterminal.js';
import { allTokens, setStatus, setTopMemesGetter } from '../engine.js';
import { bus } from '../bus.js';
import { isSpam } from '../../shared/spam.js';

const BASE = 'https://api.geckoterminal.com/api/v2/networks/monad';
const HEADERS = { accept: 'application/json;version=20230302' };
export const MIN_BOUGHT_USD = 100; // shown only with at least this much bought in 24h
export const BIG_BUY_USD = 2000; // a single buy this big beeps
const LIST_SIZE = 25;
const REFRESH_MS = 5 * 60_000;
const BIG_SCAN_MS = 25_000; // one pool's trade list per tick
const BIG_POOLS = 12; // how many of the top memes are watched for big buys
const BIG_FRESH_MS = 15 * 60_000; // older big buys are listed quietly (no beep)
const DAY = 86_400_000;

// Not memes: the chain's money and majors, liquid-staked MON, bridged/wrapped assets and tokenized stocks.
const NOT_MEME = new Set(
  'MON WMON USDC USDT USDT0 AUSD USDG USD1 DAI GHO FRXUSD EURW EURC WETH ETH WSTETH WEETH CBETH CBBTC WBTC BTC BTC.B LBTC SOLVBTC XAUT0 PAXG WSOL SOL SHMON SMON GMON APRMON LVMON EZMON MUBOND APR CAKE'.split(' '),
);
const STOCK = /^w?[A-Z0-9]{1,6}x$/; // xStocks: NVDAx, wTSLAx, ...
export const isMemeSymbol = (sym) => {
  if (typeof sym !== 'string' || !sym) return false;
  if (NOT_MEME.has(sym.toUpperCase())) return false;
  if (STOCK.test(sym)) return false;
  return !/USD/i.test(sym);
};

const n = (x) => (x == null || x === '' || !Number.isFinite(Number(x)) ? 0 : Number(x));
const safeHttps = (u) => (typeof u === 'string' && /^https:\/\//.test(u) && u.length < 1024 ? u : undefined);
const clip = (s, len = 48) => (typeof s === 'string' ? s.slice(0, len) : undefined);

/** Estimated USD bought from 24h volume and trade counts. */
export function boughtUsd(vol, buys, sells) {
  const total = buys + sells;
  return total > 0 ? vol * (buys / total) : 0;
}

let top = { updatedAt: 0, memes: [], bigBuys: [] };
let gtMemes = new Map(); // token address -> aggregated GeckoTerminal row
const bigSeen = new Set(); // tx hash + token
const scannedPools = new Set(); // pools whose trade list was read at least once (first read is history: no beep)
let bigCursor = 0;

export const getTopMemes = () => top;
setTopMemesGetter(getTopMemes);

async function gt(path) {
  await geckoLimiter.take();
  return getJson(`${BASE}${path}`, { headers: HEADERS, timeout: 15_000 });
}

/** Aggregate GeckoTerminal pool pages into one row per meme token. */
export function aggregatePools(pages) {
  const rows = new Map();
  const seenPool = new Set();
  for (const j of pages) {
    const toks = new Map((j?.included ?? []).filter((t) => t.type === 'token').map((t) => [t.id, t.attributes ?? {}]));
    for (const p of j?.data ?? []) {
      const a = p.attributes ?? {};
      const pool = String(a.address ?? '').toLowerCase();
      if (!pool || seenPool.has(pool)) continue;
      seenPool.add(pool);
      const bt = toks.get(p.relationships?.base_token?.data?.id) ?? {};
      const addr = String(bt.address ?? '').toLowerCase();
      if (!/^0x[0-9a-f]{40}$/.test(addr) || !isMemeSymbol(bt.symbol)) continue;
      const tx = a.transactions?.h24 ?? {};
      const vol = n(a.volume_usd?.h24);
      const r = rows.get(addr) ?? {
        address: addr,
        name: clip(bt.name),
        symbol: clip(bt.symbol, 24),
        image: safeHttps(bt.image_url),
        buys: 0,
        sells: 0,
        buyers: 0,
        volUsd: 0,
        boughtUsd: 0,
        pools: [],
      };
      r.buys += n(tx.buys);
      r.sells += n(tx.sells);
      r.buyers += n(tx.buyers); // the same wallet buying in two pools counts twice: a close enough upper bound
      r.volUsd += vol;
      r.boughtUsd += boughtUsd(vol, n(tx.buys), n(tx.sells));
      r.pools.push({ address: pool, volUsd: vol, liqUsd: n(a.reserve_in_usd), createdAt: Date.parse(a.pool_created_at) || undefined });
      const mcap = n(a.market_cap_usd) || n(a.fdv_usd);
      if (mcap && (!r.mcapUsd || vol >= (r.topVol ?? 0))) {
        r.mcapUsd = mcap;
        r.priceUsd = n(a.base_token_price_usd) || undefined;
        r.change24 = a.price_change_percentage?.h24 != null ? n(a.price_change_percentage.h24) : undefined;
        r.topVol = vol;
      }
      rows.set(addr, r);
    }
  }
  for (const r of rows.values()) {
    r.pools.sort((x, y) => y.volUsd - x.volUsd);
    r.createdAt = Math.min(...r.pools.map((p) => p.createdAt ?? Infinity));
    if (!Number.isFinite(r.createdAt)) delete r.createdAt;
    delete r.topVol;
  }
  return rows;
}

/** GeckoTerminal rows merged with this server's own tokens, ranked by USD bought in 24h. */
export function rank(gtRows, ownTokens, bigBuys = [], now = Date.now()) {
  const out = new Map();
  for (const r of gtRows.values()) out.set(r.address, { ...r, pools: r.pools.slice(0, 3).map((p) => p.address), source: 'gt' });
  for (const t of ownTokens) {
    if (t.sim || isSpam(t) || !isMemeSymbol(t.symbol)) continue;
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
    if (bought < MIN_BOUGHT_USD) continue;
    out.set(t.address, {
      address: t.address,
      name: t.name,
      symbol: t.symbol,
      image: safeHttps(t.image),
      launchpad: t.launchpad,
      buys,
      sells,
      buyers: undefined,
      volUsd: vol,
      boughtUsd: bought,
      mcapUsd: t.mcapUsd,
      priceUsd: t.priceUsd,
      change24: t.priceChange?.h24,
      createdAt: t.createdAt,
      pools: t.pool ? [t.pool] : [],
      source: 'own',
    });
  }
  const lastBig = new Map();
  for (const b of bigBuys) if (now - b.ts < DAY && (!lastBig.has(b.token) || lastBig.get(b.token).usd < b.usd)) lastBig.set(b.token, b);
  return [...out.values()]
    .filter((r) => r.boughtUsd >= MIN_BOUGHT_USD)
    .sort((a, b) => b.boughtUsd - a.boughtUsd)
    .slice(0, LIST_SIZE)
    .map((r, i) => ({ ...r, rank: i + 1, bigBuy: lastBig.get(r.address) ? { usd: lastBig.get(r.address).usd, ts: lastBig.get(r.address).ts } : undefined }));
}

function publish() {
  const now = Date.now();
  top.bigBuys = top.bigBuys.filter((b) => now - b.ts < DAY).slice(0, 30);
  top = { updatedAt: now, memes: rank(gtMemes, allTokens(), top.bigBuys, now), bigBuys: top.bigBuys };
  bus.emit('sse', { type: 'top', data: top });
}

async function refresh() {
  const pages = [];
  for (const [sort, count] of [['h24_volume_usd_desc', 4], ['h24_tx_count_desc', 2]]) {
    for (let page = 1; page <= count; page++) {
      try {
        pages.push(await gt(`/pools?sort=${sort}&page=${page}&include=base_token`));
      } catch (e) {
        if (e.status === 429) break; // try the rest next round
        throw e;
      }
    }
  }
  if (pages.length) gtMemes = aggregatePools(pages);
  publish();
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

async function scanBigBuys() {
  const targets = top.memes.filter((m) => m.pools?.length).slice(0, BIG_POOLS);
  if (!targets.length) return;
  const m = targets[bigCursor++ % targets.length];
  const pool = m.pools[0];
  const json = await gt(`/pools/${pool}/trades?trade_volume_in_usd_greater_than=${BIG_BUY_USD}`);
  const first = !scannedPools.has(pool);
  scannedPools.add(pool);
  const now = Date.now();
  let added = false;
  for (const b of bigBuysFrom(json, m.address, m)) {
    if (bigSeen.has(b.id)) continue;
    bigSeen.add(b.id);
    top.bigBuys.unshift(b);
    added = true;
    // The first read of a pool is history; after that, a buy from the last few minutes is news.
    if (!first && now - b.ts < BIG_FRESH_MS) bus.emit('sse', { type: 'bigbuy', data: b });
  }
  if (added) {
    top.bigBuys.sort((a, b) => b.ts - a.ts);
    publish();
  }
}

export function startTopMemes() {
  const loop = async () => {
    try {
      await refresh();
      setStatus('top memes', true);
    } catch (e) {
      setStatus('top memes', false, e.message);
    }
  };
  loop();
  setInterval(loop, REFRESH_MS).unref();
  setInterval(() => scanBigBuys().catch(() => {}), BIG_SCAN_MS).unref();
}
