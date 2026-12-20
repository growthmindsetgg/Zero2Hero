// Daily-candle maths for the meme buzz board, used by the cloud function (cloud/core.js) and by the page, which
// reads candles itself when GeckoTerminal refuses the function (its free API limits Vercel's shared IPs).
const DAY = 86_400_000;
const n = (v) => (Number.isFinite(+v) ? +v : 0);

export const candleUrl = (pool) => `https://api.geckoterminal.com/api/v2/networks/monad/pools/${pool}/ohlcv/day?limit=30&currency=usd`;

/** Least-squares slope of daily volumes, as % of their mean per day (the last 7 days' direction). */
export function trendPct(daily) {
  const ys = daily.slice(-7);
  if (ys.length < 3) return undefined;
  const mean = ys.reduce((s, y) => s + y, 0) / ys.length;
  if (!mean) return undefined;
  const xm = (ys.length - 1) / 2;
  let num = 0;
  let den = 0;
  ys.forEach((y, x) => {
    num += (x - xm) * (y - mean);
    den += (x - xm) ** 2;
  });
  return Math.round((num / den / mean) * 1000) / 10;
}

/** 7-day / 30-day volume and trend from one pool's daily candles, scaled from that pool to all of the token's
 * pools. Null when there are no candles. */
export function candleStats(json, scale = 1, now = Date.now()) {
  const list = (json?.data?.attributes?.ohlcv_list ?? []).filter((k) => now - k[0] * 1000 < 30 * DAY).sort((a, b) => a[0] - b[0]);
  if (!list.length) return null;
  const daily = list.map((k) => n(k[5]) * scale);
  return {
    vol7d: list.filter((k) => now - k[0] * 1000 < 7 * DAY).reduce((s, k) => s + n(k[5]) * scale, 0),
    vol30d: daily.reduce((s, v) => s + v, 0),
    trend7d: trendPct(daily),
  };
}

/** The top 5 memes by one figure, for the period cards. */
export const leaders = (arr, key) => arr
  .filter((r) => r.meme && r[key] > 0)
  .sort((a, b) => b[key] - a[key])
  .slice(0, 5)
  .map((r) => ({ address: r.address, symbol: r.symbol, name: r.name, image: r.image, value: r[key] }));
