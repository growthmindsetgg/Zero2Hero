// The Zero2Hero cloud feed: what the site can show with no Zero2Hero server running (the PC off).
// Runs as two Vercel functions (cloud/feed.js, cloud/buzz.js), cached at Vercel's edge so every visitor shares
// the same few GeckoTerminal calls. Uses the same leaderboard rules as the server (shared/toplists.js).
import {
  cachePools, aggregatePools, buildLists, bigBuysFrom, left, isMemeSymbol, n, clip, safeHttps, isAddr, DAY,
} from '../shared/toplists.js';
import { candleStats, leaders } from '../shared/candles.js';
export { trendPct } from '../shared/candles.js';

export const GECKO = 'https://api.geckoterminal.com/api/v2/networks/monad';
const GECKO_HEADERS = { accept: 'application/json;version=20230302' };
export const HOT_USD = 1000; // a token with this much volume in the last hour is "hot"
export const WHALE_TRADE_USD = 250; // trades read for the whale list
const TRADE_POOLS = 5; // the top memes whose trade lists are read
const BUZZ_TOKENS = 8; // tokens whose 30 days of daily candles are read
export const PINNED_MEMES = ['0x43cf5407bda1400498b8064d50a7e17528d87777']; // $JAMES, always on the meme buzz board

/** fetch JSON with a time limit; throws on HTTP errors. */
export async function getJson(url, { headers = {}, timeout = 7000, fetchImpl = fetch } = {}) {
  const r = await fetchImpl(url, { headers, signal: AbortSignal.timeout(timeout) });
  if (!r.ok) {
    const e = new Error(`${r.status} ${url}`);
    e.status = r.status;
    throw e;
  }
  return r.json();
}
const gecko = (path, fetchImpl) => getJson(GECKO + path, { headers: GECKO_HEADERS, fetchImpl });
const settled = async (ps) => (await Promise.allSettled(ps)).map((r) => (r.status === 'fulfilled' ? r.value : null));

/** Per-token 1-hour activity from GeckoTerminal pool pages. */
export function hourly(cache) {
  const rows = new Map();
  for (const { pool: a, base: bt } of cache.values()) {
    const addr = String(bt.address ?? '').toLowerCase();
    if (!isAddr(addr) || left(bt.symbol, bt.name)) continue;
    const r = rows.get(addr) ?? { address: addr, name: clip(bt.name), symbol: clip(bt.symbol, 24), image: safeHttps(bt.image_url), meme: isMemeSymbol(bt.symbol), vol1h: 0, buys1h: 0, sells1h: 0, change1h: undefined, topVol: -1 };
    const v = n(a.volume_usd?.h1);
    r.vol1h += v;
    r.buys1h += n(a.transactions?.h1?.buys);
    r.sells1h += n(a.transactions?.h1?.sells);
    if (v > r.topVol) {
      r.topVol = v;
      r.change1h = a.price_change_percentage?.h1 != null ? n(a.price_change_percentage.h1) : undefined;
      r.priceUsd = n(a.base_token_price_usd) || undefined;
    }
    rows.set(addr, r);
  }
  return [...rows.values()].map(({ topVol, ...r }) => r).filter((r) => r.vol1h > 0).sort((a, b) => b.vol1h - a.vol1h);
}

/** The biggest buyer wallets in the trade lists read: total bought, trades, tokens. */
export function whalesFrom(tradeSets, now = Date.now()) {
  const w = new Map();
  for (const { json, token, meta } of tradeSets) {
    for (const t of json?.data ?? []) {
      const a = t.attributes ?? {};
      if (a.kind !== 'buy' || a.is_anomalous || String(a.to_token_address ?? '').toLowerCase() !== token) continue;
      const ts = Date.parse(a.block_timestamp);
      const wallet = String(a.tx_from_address ?? '').toLowerCase();
      if (!ts || now - ts > DAY || !isAddr(wallet)) continue;
      const usd = n(a.volume_in_usd);
      const r = w.get(wallet) ?? { wallet, usd: 0, trades: 0, tokens: [], lastTs: 0 };
      r.usd += usd;
      r.trades++;
      r.lastTs = Math.max(r.lastTs, ts);
      if (!r.tokens.some((x) => x.address === token)) r.tokens.push({ address: token, symbol: meta.symbol });
      w.set(wallet, r);
    }
  }
  return [...w.values()].sort((a, b) => b.usd - a.usd).slice(0, 15);
}

const slim = (list) => list.map(({ pools, ...r }) => r);
const forLists = (rows) => new Map([...rows].map(([k, r]) => [k, { ...r, pools: r.pools.map((p) => p.address) }]));

/** Leaderboards, hot tokens (1h), big buys and whale wallets. */
// The busiest pools by volume are mostly MON / wrapped / stablecoin pairs (left out), so read a few pages.
const POOL_PAGES = [1, 2, 3, 4, 5].map((p) => `/pools?sort=h24_volume_usd_desc&page=${p}&include=base_token`).concat([1, 2].map((p) => `/pools?sort=h24_tx_count_desc&page=${p}&include=base_token`));

export async function buildFeed({ fetchImpl = fetch, now = Date.now() } = {}) {
  const pages = await settled(POOL_PAGES.map((p) => gecko(p, fetchImpl)));
  const ok = pages.filter(Boolean);
  if (!ok.length) throw new Error('GeckoTerminal unavailable');
  const cache = cachePools(ok, new Map(), now);
  const rows = aggregatePools(cache);
  const memes = [...rows.values()].filter((r) => r.meme && r.pools.length).sort((a, b) => b.boughtUsd - a.boughtUsd).slice(0, TRADE_POOLS);
  const trades = await settled(memes.map((m) => gecko(`/pools/${m.pools[0].address}/trades?trade_volume_in_usd_greater_than=${WHALE_TRADE_USD}`, fetchImpl)));
  const sets = memes.map((m, i) => ({ json: trades[i], token: m.address, meta: { name: m.name, symbol: m.symbol, image: m.image } })).filter((s) => s.json);
  const bigBuys = sets.flatMap((s) => bigBuysFrom(s.json, s.token, s.meta)).filter((b) => now - b.ts < DAY).sort((a, b) => b.ts - a.ts).slice(0, 30);
  const lists = buildLists(forLists(rows), { bigBuys, now });
  return {
    updatedAt: now,
    partial: ok.length < pages.length || sets.length < memes.length,
    top: { updatedAt: now, memes: slim(lists.memes), tokens24: slim(lists.tokens24), tokens7d: [], mcap: slim(lists.mcap), bigBuys },
    hot: hourly(cache).slice(0, 12),
    whales: whalesFrom(sets, now),
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lastCandles = new Map(); // pool -> last good candle answer (kept while this function instance is warm)

/** Daily candles per pool. GeckoTerminal's free API limits bursts, so read two at a time, retry a 429 once, and
 * fall back to this instance's last good answer for a pool. */
export async function dailyCandles(pools, fetchImpl = fetch, { pause = 1500, tries = 2 } = {}) {
  const out = new Array(pools.length).fill(null);
  out.errors = [];
  const one = async (i) => {
    const path = `/pools/${pools[i]}/ohlcv/day?limit=30&currency=usd`;
    for (let attempt = 0; attempt < tries && !out[i]; attempt++) {
      try {
        out[i] = await gecko(path, fetchImpl);
        lastCandles.set(pools[i], out[i]);
      } catch (e) {
        out.errors.push(e.status ?? String(e.name || e).slice(0, 40));
        if (e.status !== 429 || attempt + 1 >= tries) break;
        await sleep(pause);
      }
    }
    out[i] ??= lastCandles.get(pools[i]) ?? null;
  };
  for (let i = 0; i < pools.length; i += 2) await Promise.all([i, i + 1].filter((j) => j < pools.length).map(one));
  return out;
}

/** Activity leaders for 1h / 24h / 7d / 30d, 7-day trends, social links, and the 7-day leaderboard. */
export async function buildBuzz({ fetchImpl = fetch, now = Date.now() } = {}) {
  const pages = (await settled(POOL_PAGES.map((p) => gecko(p, fetchImpl)))).filter(Boolean);
  if (!pages.length) throw new Error('GeckoTerminal unavailable');
  const cache = cachePools(pages, new Map(), now);
  const rows = aggregatePools(cache);
  const hours = hourly(cache);
  const all = [...rows.values()];
  const byVol = all.filter((r) => r.pools.length).sort((a, b) => b.volUsd - a.volUsd);
  // Mostly memes (the periods rank memes), plus the two busiest other tokens for the 7-day leaderboard, plus the
  // pinned memes, which are always on the board whatever their volume.
  const cands = [...byVol.filter((r) => r.meme).slice(0, BUZZ_TOKENS - 2), ...byVol.filter((r) => !r.meme).slice(0, 2)];
  for (const a of PINNED_MEMES) if (!cands.some((c) => c.address === a) && rows.get(a)?.pools.length) cands.push(rows.get(a));
  const missing = PINNED_MEMES.filter((a) => !cands.some((c) => c.address === a));
  const ds = await settled([
    getJson(`https://api.dexscreener.com/tokens/v1/monad/${[...cands.map((c) => c.address), ...missing].join(',')}`, { fetchImpl }),
  ]);
  const pairs = Array.isArray(ds[0]) ? ds[0] : [];
  // A pinned meme too quiet for GeckoTerminal's busiest pools: its row comes from DexScreener (its busiest pair).
  for (const a of missing) {
    const mine = pairs.filter((p) => String(p.baseToken?.address ?? '').toLowerCase() === a && isAddr(String(p.pairAddress ?? '').toLowerCase()));
    if (!mine.length) continue;
    const top = mine.reduce((x, y) => (n(y.volume?.h24) > n(x.volume?.h24) ? y : x));
    const volUsd = mine.reduce((sum, p) => sum + n(p.volume?.h24), 0);
    const buys = mine.reduce((sum, p) => sum + n(p.txns?.h24?.buys), 0);
    const sells = mine.reduce((sum, p) => sum + n(p.txns?.h24?.sells), 0);
    cands.push({
      address: a, name: clip(top.baseToken.name), symbol: clip(top.baseToken.symbol, 24), image: safeHttps(top.info?.imageUrl), meme: true,
      volUsd, buys, sells, boughtUsd: buys + sells ? (volUsd * buys) / (buys + sells) : volUsd / 2,
      capUsd: n(top.marketCap || top.fdv) || undefined, liqUsd: n(top.liquidity?.usd), priceUsd: n(top.priceUsd) || undefined,
      change24: top.priceChange?.h24, pools: [{ address: String(top.pairAddress).toLowerCase(), volUsd: n(top.volume?.h24) }],
    });
  }
  // One try each: when Vercel's shared IP is refused, the page reads the missing candles itself (shared/candles.js).
  const candles = await dailyCandles(cands.map((c) => c.pools[0].address), fetchImpl, { tries: 1 });
  const socials = new Map();
  for (const p of pairs) {
    const a = String(p.baseToken?.address ?? '').toLowerCase();
    if (socials.has(a)) continue;
    const s = {};
    for (const x of p.info?.socials ?? []) if (['twitter', 'telegram'].includes(x.type) && safeHttps(x.url)) s[x.type] = x.url;
    const web = (p.info?.websites ?? []).map((x) => safeHttps(x.url)).find(Boolean);
    if (web) s.website = web;
    socials.set(a, s);
  }
  const weekVol = new Map();
  const tokens = cands.map((c, i) => {
    const poolVol24 = c.pools[0].volUsd || 0;
    const scale = poolVol24 > 0 ? c.volUsd / poolVol24 : 1; // the main pool's candles, scaled to all its pools
    const st = candleStats(candles[i], scale, now);
    if (st) weekVol.set(c.address, st.vol7d);
    return { address: c.address, name: c.name, symbol: c.symbol, image: c.image, meme: c.meme, vol24: c.volUsd, trades24: c.buys + c.sells, pool: c.pools[0].address, scale, ...(st ?? {}), socials: socials.get(c.address) ?? {} };
  });
  const lists = buildLists(forLists(rows), { weekVol, now });
  return {
    updatedAt: now,
    partial: candles.some((c) => !c),
    candleErrors: candles.errors?.length || undefined,
    periods: {
      h1: leaders(hours.map((h) => ({ ...h, trades1h: h.buys1h + h.sells1h })), 'trades1h'),
      h24: leaders(all.map((r) => ({ ...r, trades24: r.buys + r.sells })), 'trades24'),
      d7: leaders(tokens, 'vol7d'),
      d30: leaders(tokens, 'vol30d'),
    },
    tokens,
    tokens7d: slim(lists.tokens7d),
    rows: [...forLists(new Map(cands.map((c) => [c.address, c]))).values()], // for the page to build the 7-day list itself
  };
}

/** Vercel handler wrapper: JSON with edge caching. On failure, the last good answer this instance made (marked
 * stale), or a 503 that is not cached, so an earlier cached copy keeps being served. */
export function handler(build, { maxAge, stale }) {
  let last = null;
  return async (req, res) => {
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('x-content-type-options', 'nosniff');
    try {
      last = await build();
      // An incomplete answer (some calls refused) is cached briefly, so the next visitor gets a fuller one soon.
      res.setHeader('cache-control', `public, max-age=30, s-maxage=${last.partial ? Math.min(maxAge, 120) : maxAge}, stale-while-revalidate=${stale}`);
      res.status(200).json(last);
    } catch (e) {
      if (last) {
        res.setHeader('cache-control', 'public, max-age=30, s-maxage=60');
        return res.status(200).json({ ...last, stale: true });
      }
      res.setHeader('cache-control', 'no-store');
      res.status(503).json({ error: String(e.message || e).slice(0, 200) });
    }
  };
}
