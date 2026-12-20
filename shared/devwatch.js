// Classifies a token creator's ("dev's") moves from ERC-20 Transfer logs. Pure, so it can be tested.
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const BURN = new Set(['0x0000000000000000000000000000000000000000', '0x000000000000000000000000000000000000dead']);

/**
 * @param logs  eth_getLogs Transfer entries
 * @param infoOf (token) => { creator, venues: string[] (curves, routers, pools), supply: bigint } | null
 * @returns [{ kind: 'dev_buy' | 'dev_sell' | 'dev_transfer', token, creator, to?, share?, tx }]
 */
export function devMoves(logs, infoOf) {
  const out = [];
  const cache = new Map();
  for (const l of logs) {
    if (l.topics?.[0] !== TRANSFER || l.topics.length !== 3) continue;
    const token = l.address.toLowerCase();
    if (!cache.has(token)) cache.set(token, infoOf(token));
    const info = cache.get(token);
    if (!info?.creator) continue;
    const creator = info.creator.toLowerCase();
    const from = '0x' + l.topics[1].slice(26).toLowerCase();
    const to = '0x' + l.topics[2].slice(26).toLowerCase();
    if (from !== creator && to !== creator) continue;
    const venues = new Set(info.venues.filter(Boolean).map((v) => v.toLowerCase()));
    let kind;
    if (to === creator && venues.has(from)) kind = 'dev_buy';
    else if (from === creator && venues.has(to)) kind = 'dev_sell';
    else if (from === creator && to !== creator && !BURN.has(to)) kind = 'dev_transfer';
    else continue;
    const v = BigInt(l.data && l.data !== '0x' ? l.data : 0);
    const share = info.supply > 0n ? Number((v * 1_000_000n) / info.supply) / 1_000_000 : undefined;
    out.push({ kind, token, creator, to: kind === 'dev_transfer' ? to : undefined, share, tx: l.transactionHash });
  }
  return out;
}
