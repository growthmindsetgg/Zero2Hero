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
import {
  MIN_BOUGHT_USD, BIG_BUY_USD, DAY, n, isAddr, cachePools, aggregatePools, mergeOwn, buildLists, bigBuysFrom,
} from '../../shared/toplists.js';
export * from '../../shared/toplists.js';

const BASE = 'https://api.geckoterminal.com/api/v2/networks/monad';
const HEADERS = { accept: 'application/json;version=20230302' };
const REFRESH_MS = 5 * 60_000;
const WEEK_REFRESH_MS = 60 * 60_000; // each token's 7-day figure is re-read hourly
const WEEK_TICK_MS = 10 * 60_000; // missing ones (rate limited, new candidates) are tried every 10 minutes
const WEEK_CANDIDATES = 45;
const BIG_SCAN_MS = 40_000; // one pool's trade list per tick (GeckoTerminal's free limit is shared)
const BIG_POOLS = 12; // how many of the top memes are watched for big buys
const BIG_FRESH_MS = 15 * 60_000; // older big buys are listed quietly (no beep)
const WEEK_FILE = fileURLToPath(new URL('../../data/top7d.json', import.meta.url));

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
  cachePools(pages, poolCache);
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
