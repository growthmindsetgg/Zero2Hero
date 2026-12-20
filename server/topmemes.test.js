import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aggregatePools, rank, bigBuysFrom, isMemeSymbol, boughtUsd, MIN_BOUGHT_USD } from './sources/topmemes.js';

const A = '0x' + 'a'.repeat(40);
const B = '0x' + 'b'.repeat(40);
const S = '0x' + 'c'.repeat(40);
const pool = (id, base, { vol = 1000, buys = 10, sells = 10, buyers = 5, created = '2025-12-01T00:00:00Z', mcap = 50000 } = {}) => ({
  attributes: { address: id, volume_usd: { h24: String(vol) }, transactions: { h24: { buys, sells, buyers } }, reserve_in_usd: '1000', pool_created_at: created, market_cap_usd: String(mcap), price_change_percentage: { h24: '12.5' } },
  relationships: { base_token: { data: { id: 'monad_' + base } } },
});
const page = (pools, tokens) => ({ data: pools, included: tokens.map(([addr, symbol]) => ({ type: 'token', id: 'monad_' + addr, attributes: { address: addr, symbol, name: symbol, image_url: 'https://x/y.png' } })) });

test('meme filter keeps memes, drops money, majors and tokenized stocks', () => {
  for (const s of ['CHOG', 'SPIDERMON', 'MOYAKI', 'Larpbot']) assert.equal(isMemeSymbol(s), true, s);
  for (const s of ['MON', 'WMON', 'USDC', 'AUSD', 'WETH', 'cbBTC', 'wNVDAx', 'NVDAx', 'shMON', 'XAUt0', 'fooUSD']) assert.equal(isMemeSymbol(s), false, s);
});

test('bought estimate is volume times the buy share', () => {
  assert.equal(boughtUsd(1000, 3, 1), 750);
  assert.equal(boughtUsd(1000, 0, 0), 0);
});

test('pools aggregate per token and stables are left out', () => {
  const rows = aggregatePools([page([pool('0xp1', A, { vol: 1000, buys: 30, sells: 10 }), pool('0xp2', A, { vol: 500, buys: 5, sells: 5 }), pool('0xp3', S)], [[A, 'CHOG'], [S, 'USDC']])]);
  assert.equal(rows.size, 1);
  const r = rows.get(A);
  assert.equal(r.buys, 35);
  assert.equal(r.boughtUsd, 750 + 250);
  assert.deepEqual(r.pools.map((p) => p.address), ['0xp1', '0xp2']);
});

test('ranking merges own tokens, needs $100 bought, flags big buys', () => {
  const rows = aggregatePools([page([pool('0xp1', A, { vol: 400, buys: 10, sells: 10 })], [[A, 'CHOG']])]);
  const own = [
    { address: B, symbol: 'NEWB', name: 'New B', launchpad: 'nadfun', createdAt: 1, vol: { h24: 900 }, txns: { h24: { buys: 9, sells: 1 } }, holders: 40 },
    { address: '0x' + 'd'.repeat(40), symbol: 'TINY', vol: { h24: 50 }, txns: { h24: { buys: 5, sells: 0 } }, holders: 40 },
  ];
  const now = Date.now();
  const list = rank(rows, own, [{ token: A, usd: 2500, ts: now - 1000 }], now);
  assert.deepEqual(list.map((m) => m.symbol), ['NEWB', 'CHOG']);
  assert.equal(list[0].rank, 1);
  assert.equal(list[0].launchpad, 'nadfun');
  assert.equal(list[1].bigBuy.usd, 2500);
  assert.ok(list.every((m) => m.boughtUsd >= MIN_BOUGHT_USD));
});

test('big buys: only buys of the meme, $2k and up, not anomalous', () => {
  const tr = (to, usd, extra = {}) => ({ attributes: { to_token_address: to, volume_in_usd: String(usd), block_timestamp: '2026-12-20T08:00:00Z', tx_hash: '0x' + '1'.repeat(64), tx_from_address: '0x' + '2'.repeat(40), ...extra } });
  const out = bigBuysFrom({ data: [tr(A, 2500), tr(A, 1999), tr(S, 9000), tr(A, 5000, { is_anomalous: true })] }, A, { symbol: 'CHOG' });
  assert.equal(out.length, 1);
  assert.equal(out[0].usd, 2500);
  assert.equal(out[0].symbol, 'CHOG');
});
