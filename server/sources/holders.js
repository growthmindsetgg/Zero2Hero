// Exact holder counts by replaying each token's Transfer logs from its creation block.
// No API key needed and it works for every token, on a bonding curve or not.
//
// Coordination with the head poller: a token is "in step" when syncedTo === poller.cursor. The poller
// includes in-step tokens in its per-range Transfer query; a catch-up worker brings the rest up to date
// using the wide-range RPC. A token in an in-flight poller range is never touched by catch-up.
import { getLogs, rpc, hex, WIDE_RANGE } from './rpc.js';
import { TOPIC, ZERO, DEAD } from './monad.js';

export class HolderTracker {
  constructor() {
    this.tokens = new Map(); // addr -> { balances: Map, excluded: Set, syncedTo, transfers, live }
    this.inflight = new Set();
    this.onChange = () => {};
  }

  has(addr) {
    return this.tokens.has(addr);
  }

  /** True once the token's history has been replayed: before that its count is partial. */
  isLive(addr) {
    return !!this.tokens.get(addr)?.live;
  }

  /** Start tracking from `fromBlock` (the token's creation block). */
  add(addr, fromBlock, excluded = []) {
    if (this.tokens.has(addr)) {
      this.exclude(addr, excluded);
      return;
    }
    this.tokens.set(addr, { balances: new Map(), excluded: new Set([ZERO, DEAD, addr, ...excluded]), syncedTo: fromBlock - 1, transfers: 0 });
  }

  exclude(addr, list) {
    const t = this.tokens.get(addr);
    if (!t) return;
    let changed = false;
    for (const a of list) if (a && !t.excluded.has(a.toLowerCase())) {
      t.excluded.add(a.toLowerCase());
      changed = true;
    }
    if (changed && t.live) this.onChange(addr, this.count(addr));
  }

  remove(addr) {
    this.tokens.delete(addr);
  }

  count(addr) {
    const t = this.tokens.get(addr);
    if (!t) return null;
    let n = 0;
    for (const [a, b] of t.balances) if (b > 0n && !t.excluded.has(a)) n++;
    return n;
  }

  /** Top holder share (0-1) among countable holders, a basic concentration signal. */
  topShare(addr) {
    const t = this.tokens.get(addr);
    if (!t) return null;
    let total = 0n;
    let top = 0n;
    for (const [a, b] of t.balances) {
      if (b <= 0n || t.excluded.has(a)) continue;
      total += b;
      if (b > top) top = b;
    }
    return total > 0n ? Number((top * 10000n) / total) / 10000 : null;
  }

  apply(logs, notify = true) {
    const touched = new Set();
    for (const l of logs) {
      if (l.topics[0] !== TOPIC.Transfer || l.topics.length !== 3) continue;
      const addr = l.address.toLowerCase();
      const t = this.tokens.get(addr);
      if (!t) continue;
      const from = '0x' + l.topics[1].slice(26);
      const to = '0x' + l.topics[2].slice(26);
      const v = BigInt(l.data === '0x' ? 0 : l.data);
      if (from !== ZERO) t.balances.set(from, (t.balances.get(from) ?? 0n) - v);
      t.balances.set(to, (t.balances.get(to) ?? 0n) + v);
      t.transfers++;
      touched.add(addr);
    }
    if (notify) for (const a of touched) this.onChange(a, this.count(a));
  }

  /** Tokens in circulation (sum of positive balances, burn addresses aside), or 0n when unknown. */
  supplyOf(addr) {
    const t = this.tokens.get(addr);
    if (!t?.live) return 0n;
    let s = 0n;
    for (const [a, v] of t.balances) if (v > 0n && a !== ZERO && a !== DEAD) s += v;
    return s;
  }

  /** Addresses in step with the poller for range starting at `from`. Marks them in flight. */
  takeInStep(from) {
    const out = [];
    for (const [a, t] of this.tokens) if (t.syncedTo === from - 1 && !this.inflight.has(a)) out.push(a);
    for (const a of out) this.inflight.add(a);
    return out;
  }

  /** Poller finished range [.., to] for these addresses. */
  release(addrs, to, logs) {
    if (logs) this.apply(logs);
    for (const a of addrs) {
      const t = this.tokens.get(a);
      if (t && logs) t.syncedTo = to;
      this.inflight.delete(a);
    }
  }

  /** Bring lagging tokens up to `cursor` with wide-range queries. Returns true if work was done. */
  async catchUp(cursor) {
    // never read past what the wide endpoint has itself reached
    const wideHead = parseInt(await rpc('eth_blockNumber', [], { wide: true }), 16) - 2;
    cursor = Math.min(cursor, wideHead);
    const lagging = [...this.tokens.entries()].filter(([a, t]) => t.syncedTo < cursor && !this.inflight.has(a));
    if (!lagging.length) return false;
    // One query serves every token whose next block falls in this window; each token only takes the
    // logs after its own sync point. Tokens with different creation blocks merge after one window.
    lagging.sort((x, y) => x[1].syncedTo - y[1].syncedTo);
    const start = lagging[0][1].syncedTo + 1;
    const to = Math.min(cursor, start + WIDE_RANGE);
    const group = lagging.filter(([, t]) => t.syncedTo < to).slice(0, 50).map(([a]) => a);
    for (const a of group) this.inflight.add(a);
    try {
      const logs = await getLogs({ address: group, topics: [TOPIC.Transfer] }, start, to, { wide: true });
      const fresh = logs.filter((l) => parseInt(l.blockNumber, 16) > (this.tokens.get(l.address.toLowerCase())?.syncedTo ?? Infinity));
      // Replayed history is applied silently; the count is published once the token has caught up,
      // so a cold start doesn't look like a burst of new holders.
      this.apply(fresh, false);
      for (const a of group) {
        const t = this.tokens.get(a);
        if (!t) continue;
        t.syncedTo = to;
        if (to >= cursor) {
          t.live = true;
          this.onChange(a, this.count(a));
        }
      }
    } finally {
      for (const a of group) this.inflight.delete(a);
    }
    return true;
  }
}

/** Binary-search the block where `addr` got contract code (its creation block), within [lo, hi]. */
export async function findCreationBlock(addr, lo, hi) {
  const has = async (b) => {
    const c = await rpc('eth_getCode', [addr, hex(b)], { wide: true });
    return c && c !== '0x';
  };
  // Most new tokens get their pool within moments of deploying: look just before `hi` first, widening
  // the step, so a fresh token costs one or two calls instead of a ~20-call binary search.
  let bracketed = false; // found a block before creation, so the token is inside the window
  for (const back of [1, 32, 1024, 32768]) {
    const b = hi - back;
    if (b <= lo) break;
    if (!(await has(b))) {
      lo = b + 1;
      bracketed = true;
      break;
    }
    hi = b;
  }
  if (!bracketed && (await has(lo))) return null; // older than the window
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (await has(mid)) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}
