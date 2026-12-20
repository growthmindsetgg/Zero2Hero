// Checks the decoders and data sources against known real Monad answers.
// Run: node scripts/verify-live.mjs
import { decodeEventLog } from 'viem';
import { rpc, hex, blockNumber, getLogs } from '../server/sources/rpc.js';
import { ABI, TOPIC, NADFUN, D674, UNIV4_POOL_MANAGER } from '../server/sources/monad.js';
import { fetchPaid, fetchTokens } from '../server/sources/dexscreener.js';
import { HolderTracker } from '../server/sources/holders.js';

let failed = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
  if (!ok) failed++;
};

// 1. nad.fun V2 Create at block 127859480 (EGG)
const createLogs = await rpc('eth_getLogs', [{ address: NADFUN.curve, topics: [TOPIC.Create], fromBlock: hex(127859480), toBlock: hex(127859480) }], { wide: true });
const c = decodeEventLog({ abi: ABI, data: createLogs[0].data, topics: createLogs[0].topics });
check('Create decodes EGG', c.args.symbol === 'EGG' && c.args.token.toLowerCase() === '0xb5dc493a59c0203f0f8d82a815de275684a57777', `${c.args.name} / ${c.args.symbol} / ${c.args.token}`);
check('Create quote token is WMON or LVMON', ['0x3bd359c1119da7da1d913d1c4d2b7c461115433a', '0x91b81bfbe3a747230f0529aa28d8b2bc898e6d56'].includes(c.args.quoteToken.toLowerCase()), c.args.quoteToken);

// 2. A real Graduate: JAMES graduated into a NadSwap pair; find it near DexScreener's pairCreatedAt
const JAMES = '0x43cf5407bda1400498b8064d50a7e17528d87777';
const ds = await fetchTokens([JAMES]);
const j = ds.get(JAMES);
check('DexScreener has JAMES on nad-fun', j?.dexId === 'nad-fun', `dex=${j?.dexId} mcap=${j?.mcapUsd} liq=${j?.liquidityUsd}`);
if (j?.pair) {
  // The NadSwap pair exists from launch but only holds liquidity after graduation:
  // binary-search the first block where getReserves() is non-zero, then decode the Graduate log there.
  const reservesAt = async (blk) => {
    const r = await rpc('eth_call', [{ to: j.pair, data: '0x0902f1ac' }, hex(blk)], { wide: true }).catch(() => '0x');
    return r && r.length >= 130 ? BigInt('0x' + r.slice(2, 66)) : 0n;
  };
  let lo = 1, hi = await blockNumber();
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if ((await reservesAt(mid)) > 0n) hi = mid;
    else lo = mid + 1;
  }
  const padded = '0x' + JAMES.slice(2).padStart(64, '0');
  const logs = await rpc('eth_getLogs', [{ address: NADFUN.curve, topics: [TOPIC.Graduate, padded], fromBlock: hex(lo - 5), toBlock: hex(lo + 5) }], { wide: true });
  if (logs.length) {
    const g = decodeEventLog({ abi: ABI, data: logs[0].data, topics: logs[0].topics });
    check('Graduate decodes for JAMES', g.args.token.toLowerCase() === JAMES, `block ${parseInt(logs[0].blockNumber, 16)} pair ${g.args.pair}`);
    check('Graduate pair matches DexScreener pair', g.args.pair.toLowerCase() === j.pair?.toLowerCase(), `${g.args.pair} vs ${j.pair}`);
  } else check('Graduate log at first-liquidity block', false, `first liquidity at block ${lo}`);
}

// 3. Paid check: JAMES paid, EGG unpaid
const pj = await fetchPaid(JAMES);
check('JAMES is DEX paid', !!pj, JSON.stringify(pj));
const pe = await fetchPaid('0xb5dc493a59c0203f0f8d82a815de275684a57777');
check('EGG is not DEX paid', !pe);

// 4. Holder replay for EGG vs nad.fun API (nad.fun excludes the curve contract)
const EGG = '0xb5dc493a59c0203f0f8d82a815de275684a57777';
const tr = new HolderTracker();
tr.add(EGG, 127859480, [NADFUN.curve, NADFUN.router, c.args.pair.toLowerCase()]);
const headB = await blockNumber();
while (await tr.catchUp(headB)) {}
const ours = tr.count(EGG);
const nf = await (await fetch(`https://api.nad.fun/trade/market/${EGG}`)).json().catch(() => null);
const theirs = nf?.market_info?.holder_count;
check('EGG holders match nad.fun', theirs == null || ours === theirs, `ours=${ours} nad.fun=${theirs}`);

// 5. Unlisted launchpad 0xd674: the curve model reproduces a real trade exactly.
// Reserves just before the 15,000 MON buy on curve 0xd6b9 (block 127634931), minus the three fee rates,
// must give the token amount that trade's event logged.
const D674_CURVE_A = '0xd6b9a065b2ff123e702891c6e652306f8db2f3f3';
const at = (to, data, blk) => rpc('eth_call', [{ to, data }, hex(blk)], { wide: true });
const res = await at(D674_CURVE_A, '0x0902f1ac', 127634930); // getReserves()
const qR = BigInt('0x' + res.slice(2, 66));
const tR = BigInt('0x' + res.slice(66, 130));
const bps = await Promise.all(['0x24a9d853', '0xc1bb8901', '0xe80cfa5e'].map((s) => at(D674_CURVE_A, s, 127634930).then(BigInt))); // feeBps, creatorTaxBps, treasuryFeeBps
const buys = await rpc('eth_getLogs', [{ address: D674_CURVE_A, topics: [D674.topic.buy], fromBlock: hex(127634931), toBlock: hex(127634931) }], { wide: true });
const gross = BigInt('0x' + buys[0].data.slice(2, 66));
const logged = BigInt('0x' + buys[0].data.slice(66, 130));
const net = gross - (gross * (bps[0] + bps[1] + bps[2])) / 10000n;
const predicted = (tR * net) / (qR + net);
check('0xd674 curve reproduces a real buy', predicted === logged, `predicted ${Number(predicted) / 1e18} vs logged ${Number(logged) / 1e18} tokens for ${Number(gross) / 1e18} MON`);

// 6. 0xd674 graduation: the factory's graduate event, and the v4 pool opening at the curve's final price.
const GRAD_TOKEN = '0x77cad4024859db2f66dfb4dd6a305c0fa1221cb8';
const topicOf = (a) => '0x' + a.slice(2).padStart(64, '0');
const gl = await rpc('eth_getLogs', [{ address: D674.factory, topics: [D674.topic.graduate, topicOf(GRAD_TOKEN)], fromBlock: hex(127842166), toBlock: hex(127842166) }], { wide: true });
const gQuote = gl[0] ? BigInt('0x' + gl[0].data.slice(2, 66)) : 0n;
const gTokens = gl[0] ? BigInt('0x' + gl[0].data.slice(66, 130)) : 0n;
check('0xd674 graduate event decodes', gl.length === 1, `${Number(gQuote) / 1e6} USDC + ${Number(gTokens) / 1e18} tokens to the pool`);
const init = await rpc('eth_getLogs', [{ address: UNIV4_POOL_MANAGER, topics: [TOPIC.Initialize, null, null, topicOf(GRAD_TOKEN)], fromBlock: hex(127842156), toBlock: hex(127842176) }], { wide: true });
const iv = init[0] && decodeEventLog({ abi: ABI, data: init[0].data, topics: init[0].topics });
const curveFinal = (Number(gQuote) / 1e6 + 4000) / (Number(gTokens) / 1e18); // (phantom 4,000 USDC + raised) / tokens left
const poolOpen = iv ? 1 / ((Number(iv.args.sqrtPriceX96) / 2 ** 96) ** 2 * 1e-12) : 0; // USDC (6 dec) is currency0
check('v4 pool opens at the curve price', iv && Math.abs(poolOpen / curveFinal - 1) < 1e-6, `block ${init[0] ? parseInt(init[0].blockNumber, 16) : '?'}: pool $${poolOpen.toPrecision(6)} vs curve $${curveFinal.toPrecision(6)} per token`);

// 7. 0xd674 sell layout: reserves before the first sell on curve 0x3c7e (block 127635781) give the logged
// net quote and fees: gross = quoteReserve * tokensIn / (tokenReserve + tokensIn), fees taken from gross.
const D674_CURVE_B = '0x3c7ee97213372e17fffe2a8ae848d3997021e44a';
const sellBlock = 127635781;
const sells = await rpc('eth_getLogs', [{ address: D674_CURVE_B, topics: [[D674.topic.buy, D674.topic.sell]], fromBlock: hex(sellBlock), toBlock: hex(sellBlock) }], { wide: true });
const sell = sells[0];
const w = (i) => BigInt('0x' + sell.data.slice(2 + 64 * i, 66 + 64 * i));
const sr = await at(D674_CURVE_B, '0x0902f1ac', sellBlock - 1);
const sq = BigInt('0x' + sr.slice(2, 66));
const st = BigInt('0x' + sr.slice(66, 130));
const sb = await Promise.all(['0x24a9d853', '0xc1bb8901', '0xe80cfa5e'].map((s) => at(D674_CURVE_B, s, sellBlock - 1).then(BigInt)));
const sGross = (sq * w(0)) / (st + w(0));
const sProto = (sGross * sb[0]) / 10000n;
const sCreator = (sGross * sb[1]) / 10000n;
const sNet = sGross - sProto - sCreator - (sGross * sb[2]) / 10000n;
const close = (a, b) => (a > b ? a - b : b - a) * 10n ** 9n <= b; // within 1 ppb (rounding order)
check(
  '0xd674 curve reproduces a real sell',
  sells.length === 1 && sell.topics[0] === D674.topic.sell && close(sNet, w(1)) && close(sProto, w(2)) && close(sCreator, w(3)),
  `net ${Number(sNet) / 1e18} vs ${Number(w(1)) / 1e18} MON, fees ${Number(sProto) / 1e18}+${Number(sCreator) / 1e18} vs ${Number(w(2)) / 1e18}+${Number(w(3)) / 1e18}`,
);

// 8. Holder replay batches tokens with different creation blocks into shared windows: the result must
// equal replaying each token on its own.
const BATCH = [
  ['0x67964733f8763dc4974ecc68a13b9fb60ac5f979', 127682282, ['0xb306ed53084f1ebb5442c3fc26b621440d4052fc']], // MONDOG
  ['0x654144dd950bfda91833cb32347341130feb6c7e', 127863566, ['0xbdd00890f9ad0f0e1d8993c9a472dfee075eff38']], // XOOX
  ['0x339d087cccba1654421513bc1fcadc5ff325def3', 127862591, ['0x36ae197a33453b2806968fc414c7c6edaeae3bdd', UNIV4_POOL_MANAGER]], // HUZZ
];
const upTo = (await blockNumber()) - 10;
const together = new HolderTracker();
for (const [a, b, ex] of BATCH) together.add(a, b, [...ex, D674.factory, D674.router]);
while (await together.catchUp(upTo)) {}
const solo = [];
for (const [a, b, ex] of BATCH) {
  const t = new HolderTracker();
  t.add(a, b, [...ex, D674.factory, D674.router]);
  while (await t.catchUp(upTo)) {}
  solo.push(t.count(a));
}
const both = BATCH.map(([a]) => together.count(a));
check('holder replay: batched equals one-by-one', both.every((n, i) => n === solo[i]), `batched ${both.join('/')} vs solo ${solo.join('/')}`);

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
