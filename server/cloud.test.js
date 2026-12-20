import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildFeed, buildBuzz, trendPct, hourly, dailyCandles, PINNED_MEMES } from '../cloud/core.js';

const now = Date.parse('2026-12-20T12:00:00Z');
const tok = (id, symbol, name = symbol) => ({ id, type: 'token', attributes: { address: id, symbol, name } });
const A = '0x' + 'a'.repeat(40), M = '0x' + 'b'.repeat(40), W = '0x' + 'c'.repeat(40), S = '0x' + 'd'.repeat(40);
const pool = (addr, base, vol24, vol1h, buys = 60, sells = 40, cap = 1e6, liq = 50e3) => ({
  attributes: { address: addr, volume_usd: { h24: vol24, h1: vol1h }, transactions: { h24: { buys, sells, buyers: 30 }, h1: { buys: 6, sells: 4 } }, reserve_in_usd: liq, fdv_usd: cap, market_cap_usd: cap, base_token_price_usd: 0.01, price_change_percentage: { h24: 5, h1: 2 }, pool_created_at: '2026-11-01T00:00:00Z' },
  relationships: { base_token: { data: { id: base } } },
});
const page = { data: [pool('0x' + '1'.repeat(40), A, 5000, 1500), pool('0x' + '2'.repeat(40), M, 90000, 9000), pool('0x' + '3'.repeat(40), W, 4000, 100), pool('0x' + '4'.repeat(40), S, 8000, 800)], included: [tok(A, 'CHOG', 'Chog'), tok(M, 'WMON', 'Wrapped MON'), tok(W, 'emo', 'emonad'), tok(S, 'TSLAon', 'Tesla (Ondo Tokenized)')] };
const trade = (usd, to, from, mins) => ({ attributes: { kind: 'buy', volume_in_usd: usd, to_token_address: to, tx_from_address: from, tx_hash: '0x' + String(usd).padStart(64, '0'), block_timestamp: new Date(now - mins * 60_000).toISOString() } });
const fake = (routes) => async (url) => {
  const hit = Object.entries(routes).find(([k]) => url.includes(k));
  if (!hit) return { ok: false, status: 404, json: async () => ({}) };
  return { ok: true, status: 200, json: async () => hit[1] };
};

test('cloud feed: lists, hot tokens, big buys and whales, MON and stocks left out', async () => {
  const whale = '0x' + 'e'.repeat(40);
  const f = await buildFeed({ now, fetchImpl: fake({ '/trades': { data: [trade(2500, A, whale, 10), trade(400, A, whale, 20), trade(300, A, '0x' + 'f'.repeat(40), 30)] }, '/pools?': page }) });
  assert.deepEqual(f.top.memes.map((r) => r.symbol), ['CHOG', 'emo']);
  assert.ok(!JSON.stringify(f.top).includes('WMON') && !JSON.stringify(f).includes('TSLAon'));
  assert.deepEqual(f.hot.map((h) => h.symbol), ['CHOG', 'emo']);
  assert.equal(f.top.bigBuys.length, 1); // CHOG's $2.5k buy (the trades in emo's list are not emo buys)
  assert.equal(f.whales[0].wallet, whale);
  assert.equal(f.whales[0].usd, 2900);
  assert.equal(f.top.memes[0].bigBuy.usd, 2500);
});

test('cloud buzz: period leaders, 7-day list, trend and socials', async () => {
  const day = (d, v) => [Math.floor((now - d * 86_400_000) / 1000), 0, 0, 0, 0, v];
  const b = await buildBuzz({ now, fetchImpl: fake({
    '/ohlcv/': { data: { attributes: { ohlcv_list: [day(6, 100), day(5, 200), day(4, 300), day(3, 400), day(2, 500), day(1, 600), day(0, 700)] } } },
    'dexscreener': [{ baseToken: { address: A }, info: { socials: [{ type: 'twitter', url: 'https://x.com/chog' }] } }],
    '/pools?': page,
  }) });
  assert.equal(b.periods.h1[0].symbol, 'CHOG');
  assert.ok(b.periods.d7.length && b.periods.d30.length);
  assert.equal(b.tokens.find((t) => t.symbol === 'CHOG').socials.twitter, 'https://x.com/chog');
  assert.ok(b.tokens7d.some((t) => t.symbol === 'CHOG'));
  assert.ok(trendPct([100, 200, 300, 400, 500, 600, 700]) > 0 && trendPct([7, 6, 5, 4, 3, 2, 1]) < 0);
  assert.equal(trendPct([1, 2]), undefined);
  assert.equal(hourly(new Map()).length, 0);
});

test('cloud buzz: daily candles retry a 429 once and keep the last good answer', async () => {
  let calls = 0;
  const ok = { data: { attributes: { ohlcv_list: [[1, 0, 0, 0, 0, 5]] } } };
  const flaky = async () => (++calls === 1 ? { ok: false, status: 429 } : { ok: true, json: async () => ok });
  assert.deepEqual([...await dailyCandles(['p1'], flaky, { pause: 1 })], [ok]);
  assert.equal(calls, 2);
  const down = async () => ({ ok: false, status: 429 });
  assert.deepEqual([...await dailyCandles(['p1', 'p2'], down, { pause: 1 })], [ok, null]);
});

test('cloud buzz: a pinned meme ($JAMES) is on the board even when too quiet for the busiest pools', async () => {
  const J = PINNED_MEMES[0];
  const b = await buildBuzz({ now, fetchImpl: fake({
    'dexscreener': [{ baseToken: { address: J, symbol: 'JAMES', name: 'The Busy Bull of Monad' }, pairAddress: '0x' + '9'.repeat(40), volume: { h24: 130 }, txns: { h24: { buys: 6, sells: 4 } }, info: { socials: [{ type: 'telegram', url: 'https://t.me/TheBusyBullOfMonad' }] } }],
    '/pools?': page,
  }) });
  const j = b.tokens.find((t) => t.address === J);
  assert.ok(j && j.meme && j.symbol === 'JAMES' && j.vol24 === 130);
  assert.equal(j.pool, '0x' + '9'.repeat(40));
  assert.equal(j.socials.telegram, 'https://t.me/TheBusyBullOfMonad');
});
