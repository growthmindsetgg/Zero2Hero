import { test } from 'node:test';
import assert from 'node:assert/strict';
import { devMoves } from '../shared/devwatch.js';

const T = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const pad = (a) => '0x' + '0'.repeat(24) + a.slice(2);
const DEV = '0x' + 'd'.repeat(40), POOL = '0x' + 'p'.replace('p', 'a').repeat(40), FRIEND = '0x' + 'f'.repeat(40), TOK = '0x' + '1'.repeat(40);
const log = (from, to, amt, tx) => ({ address: TOK, topics: [T, pad(from), pad(to)], data: '0x' + amt.toString(16), transactionHash: tx });

test('dev moves: buy from the pool, sell to it, send to another wallet; others ignored', () => {
  const info = () => ({ creator: DEV, venues: [POOL, null], supply: 1000n });
  const m = devMoves([log(POOL, DEV, 50n, 'a'), log(DEV, POOL, 10n, 'b'), log(DEV, FRIEND, 100n, 'c'), log(FRIEND, POOL, 5n, 'd'), log(DEV, '0x000000000000000000000000000000000000dEaD', 5n, 'e')], info);
  assert.deepEqual(m.map((x) => x.kind), ['dev_buy', 'dev_sell', 'dev_transfer']);
  assert.equal(m[0].share, 0.05);
  assert.equal(m[2].to, FRIEND);
  assert.equal(devMoves([log(POOL, DEV, 1n, 'x')], () => null).length, 0);
});
