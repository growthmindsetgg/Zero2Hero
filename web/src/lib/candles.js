// Fills in the meme buzz board's 7-day / 30-day figures from the visitor's browser when the cloud function could not
// read GeckoTerminal's daily candles (its free API often refuses Vercel's shared IPs). Each pool's candles are kept
// for 30 minutes in sessionStorage, and read one at a time so a visitor stays well inside the free limits.
import { useEffect, useMemo, useState } from 'react';
import { candleStats, candleUrl, leaders } from '../../../shared/candles.js';
import { buildLists } from '../../../shared/toplists.js';

const KEEP = 30 * 60_000;
const key = (pool) => `z2h.candles.${pool}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function candlesFor(pool) {
  try {
    const hit = JSON.parse(sessionStorage.getItem(key(pool)) ?? 'null');
    if (hit && Date.now() - hit.at < KEEP) return hit.json;
  } catch { /* storage unavailable or bad entry */ }
  const r = await fetch(candleUrl(pool), { headers: { accept: 'application/json;version=20230302' }, signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(String(r.status));
  const json = await r.json();
  try { sessionStorage.setItem(key(pool), JSON.stringify({ at: Date.now(), json })); } catch { /* full */ }
  return json;
}

/** The buzz answer with any missing 7d / 30d volume, trend, period leaders and 7-day leaderboard filled in. */
export function useBuzzCandles(buzz) {
  const [stats, setStats] = useState({}); // address -> candleStats

  useEffect(() => {
    const need = (buzz?.tokens ?? []).filter((t) => t.vol7d == null && /^0x[0-9a-f]{40}$/i.test(t.pool ?? ''));
    if (!need.length) return undefined;
    let off = false;
    (async () => {
      // Up to 3 rounds: tokens refused (rate limit) are tried again after a pause.
      let left = need;
      for (let round = 0; round < 3 && left.length && !off; round++) {
        if (round) await sleep(20_000 * round);
        const failed = [];
        for (const t of left) {
          if (off) return;
          try {
            const st = candleStats(await candlesFor(t.pool), t.scale ?? 1);
            if (st && !off) setStats((s) => ({ ...s, [t.address]: st }));
          } catch {
            failed.push(t);
          }
          await sleep(800);
        }
        left = failed;
      }
    })();
    return () => { off = true; };
  }, [buzz]);

  return useMemo(() => {
    if (!buzz || !Object.keys(stats).length) return buzz;
    const tokens = buzz.tokens.map((t) => (t.vol7d == null && stats[t.address] ? { ...t, ...stats[t.address] } : t));
    const periods = { ...buzz.periods };
    if (!periods.d7?.length) periods.d7 = leaders(tokens, 'vol7d');
    if (!periods.d30?.length) periods.d30 = leaders(tokens, 'vol30d');
    let { tokens7d } = buzz;
    if (!tokens7d?.length && buzz.rows?.length) {
      const weekVol = new Map(tokens.filter((t) => t.vol7d > 0).map((t) => [t.address, t.vol7d]));
      tokens7d = buildLists(new Map(buzz.rows.map((r) => [r.address, r])), { weekVol }).tokens7d.map(({ pools, ...r }) => r);
    }
    return { ...buzz, tokens, periods, tokens7d };
  }, [buzz, stats]);
}
