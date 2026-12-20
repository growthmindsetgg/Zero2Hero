import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.MONKING_DB = ':memory:';
const { cachePools, aggregatePools, mergeOwn, buildLists, bigBuysFrom, isMemeSymbol, isStable, isBaseAsset, boughtUsd, MIN_BOUGHT_USD } = await import('./sources/topmemes.js');

const A = '0x' + 'a'.repeat(40);
const B = '0x' + 'b'.repeat(40);
const S = '0x' + 'c'.repeat(40);
const M = '0x' + 'e'.repeat(40);
const pool = (id, base, { vol = 1000, buys = 10, sells = 10, buyers = 5, liq = 5000, created = '2025-12-01T00:00:00Z', mcap = 50000 } = {}) => ({
  attributes: { address: id, volume_usd: { h24: String(vol) }, transactions: { h24: { buys, sells, buyers } }, reserve_in_usd: String(liq), pool_created_at: created, market_cap_usd: String(mcap), price_change_percentage: { h24: '12.5' } },
  relationships: { base_token: { data: { id: 'monad_' + base } } },
});
const page = (pools, tokens) => ({ data: pools, included: tokens.map(([addr, symbol]) => ({ type: 'token', id: 'monad_' + addr, attributes: { address: addr, symbol, name: symbol, image_url: 'https://x/y.png' } })) });
const rowsOf = (pages, now = Date.now()) => aggregatePools(cachePools(pages, new Map(), now));

test('symbol filters: memes, stablecoins, majors, tokenized stocks', () => {
  for (const s of ['CHOG', 'SPIDERMON', 'MOYAKI', 'Larpbot']) assert.equal(isMemeSymbol(s), true, s);
  for (const s of ['MON', 'WMON', 'USDC', 'AUSD', 'WETH', 'cbBTC', 'wNVDAx', 'NVDAx', 'shMON', 'XAUt0', 'fooUSD']) assert.equal(isMemeSymbol(s), false, s);
  assert.equal(isStable('USDC'), true);
  assert.equal(isStable('MON'), false);
});

test('MON, its wrapped and staked forms, wrapped assets and stocks are left out', () => {
  for (const [s, nm] of [['MON', 'MON'], ['WMON', 'Wrapped MON'], ['shMON', 'ShMonad'], ['LVMON', 'LeverUp MON'], ['aprMON', 'aPriori Monad LST'], ['cbBTC', 'Coinbase Wrapped BTC'], ['WBTC', 'Wrapped BTC'], ['wSPYx', 'Wrapped SP500 xStock'], ['wNVDAx', '0xa8dd'], ['XAUt0', 'XAUt0'], ['ABC', 'Wrapped Something']])
    assert.equal(isBaseAsset(s, nm), true, s);
  for (const [s, nm] of [['BNCB', 'CEA Industries'], ['TSLAon', 'Tesla (Ondo Tokenized)'], ['AAPL', 'Apple Inc.'], ['XYZ', 'Acme Holdings'], ['SPY', 'SPDR S&P 500 ETF']])
    assert.equal(isBaseAsset(s, nm), true, s);
  for (const [s, nm] of [['moncock', 'moncock'], ['MONCAT', 'MONCAT'], ['ANAGO', 'ANAGO'], ['JAMES', 'The Busy Bull of Monad'], ['IGN', 'Ignis'], ['ATL', 'Atlantis'], ['LV', 'LeverUp']]) assert.equal(isBaseAsset(s, nm), false, s);
  for (const [s, nm] of [['CHOG', 'Chog'], ['APR', 'aPriori'], ['Cake', 'PancakeSwap Token'], ['emo', 'emonad'], ['SAVVA.M', 'Content Reward Token'], ['SPIDERMON', 'SPIDER MON']]) assert.equal(isBaseAsset(s, nm), false, s);
});

test('bought estimate is volume times the buy share', () => {
  assert.equal(boughtUsd(1000, 3, 1), 750);
  assert.equal(boughtUsd(1000, 0, 0), 0);
});

test('pools aggregate per token; stablecoins are left out entirely', () => {
  const rows = rowsOf([page([pool('0xp1', A, { vol: 1000, buys: 30, sells: 10 }), pool('0xp2', A, { vol: 500, buys: 5, sells: 5 }), pool('0xp3', S), pool('0xp4', M)], [[A, 'CHOG'], [S, 'USDC'], [M, 'MON']])]);
  assert.deepEqual([...rows.keys()], [A]); // MON is left out too
  const r = rows.get(A);
  assert.equal(r.buys, 35);
  assert.equal(r.boughtUsd, 750 + 250);
  assert.equal(r.meme, true);
});

test('a partial refresh keeps pools from the last full one', () => {
  const cache = new Map();
  const t0 = Date.now();
  cachePools([page([pool('0xp1', A), pool('0xp2', B)], [[A, 'CHOG'], [B, 'BOB']])], cache, t0);
  cachePools([page([pool('0xp1', A)], [[A, 'CHOG']])], cache, t0 + 5 * 60_000); // rate limited: one page only
  assert.equal(aggregatePools(cache).size, 2);
  cachePools([], cache, t0 + 60 * 60_000); // nothing for an hour: old pools expire
  assert.equal(aggregatePools(cache).size, 0);
});

test('leaderboards: memes, all tokens, 7 days, market cap', () => {
  const now = Date.now();
  const rows = rowsOf([page([pool('0xp1', A, { vol: 400, buys: 10, sells: 10, mcap: 9000 }), pool('0xp2', M, { vol: 100000, buys: 50, sells: 50, mcap: 800e6, liq: 1e6 }), pool('0xp3', '0x' + 'f'.repeat(40), { vol: 10, mcap: 1e9, liq: 50 })], [[A, 'CHOG'], [M, 'APR'], ['0x' + 'f'.repeat(40), 'FAKE']])]);
  const own = [
    { address: B, symbol: 'NEWB', name: 'New B', launchpad: 'nadfun', createdAt: 1, vol: { h24: 900 }, txns: { h24: { buys: 9, sells: 1 } }, holders: 40 },
    { address: '0x' + 'd'.repeat(40), symbol: 'TINY', vol: { h24: 50 }, txns: { h24: { buys: 5, sells: 0 } }, holders: 40 },
  ];
  const lists = buildLists(mergeOwn(rows, own), { weekVol: new Map([[A, 10000], [M, 100]]), bigBuys: [{ token: A, usd: 2500, ts: now - 1000 }], now });
  assert.deepEqual(lists.memes.map((m) => m.symbol), ['NEWB', 'CHOG']);
  assert.equal(lists.memes[0].launchpad, 'nadfun');
  assert.equal(lists.memes[1].bigBuy.usd, 2500);
  assert.ok(lists.memes.every((m) => m.boughtUsd >= MIN_BOUGHT_USD));
  assert.deepEqual(lists.tokens24.map((m) => m.symbol), ['APR', 'NEWB', 'CHOG']);
  assert.deepEqual(lists.tokens7d.map((m) => m.symbol), ['CHOG']); // APR's $50 bought in 7d is under $100
  assert.equal(lists.tokens7d[0].bought7dUsd, 5000);
  assert.deepEqual(lists.mcap.map((m) => m.symbol), ['APR', 'CHOG']); // FAKE has no liquidity behind its cap
  assert.equal(lists.mcap[0].capUsd, 800e6);
});

test('big buys: only buys of the meme, $2k and up, not anomalous', () => {
  const tr = (to, usd, extra = {}) => ({ attributes: { to_token_address: to, volume_in_usd: String(usd), block_timestamp: '2026-12-20T08:00:00Z', tx_hash: '0x' + '1'.repeat(64), tx_from_address: '0x' + '2'.repeat(40), ...extra } });
  const out = bigBuysFrom({ data: [tr(A, 2500), tr(A, 1999), tr(S, 9000), tr(A, 5000, { is_anomalous: true })] }, A, { symbol: 'CHOG' });
  assert.equal(out.length, 1);
  assert.equal(out[0].usd, 2500);
});
