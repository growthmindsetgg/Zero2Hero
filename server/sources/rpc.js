// JSON-RPC client for Monad with endpoint rotation, retries and pacing.
// Head polling uses the Monad Foundation endpoints (eth_getLogs max 100-block ranges, ~20 req/s).
// Backfill uses Goldsky (rpc2): 10,000-block ranges until mid-Dec 2026, 2,000 since. If it cuts the limit
// again, getLogs halves its range on the refusal and keeps going.
import { Limiter, sleep } from './limiter.js';

const HEAD = (process.env.MONAD_RPCS || 'https://rpc.monad.xyz,https://rpc1.monad.xyz,https://rpc-mainnet.monadinfra.com')
  .split(',')
  .map((url) => ({ url, limiter: new Limiter(15 * 60), fails: 0, cool: 0 }));
const WIDE = { url: process.env.MONAD_RPC_WIDE || 'https://rpc2.monad.xyz', limiter: new Limiter(25 * 60), fails: 0, cool: 0 };

export const HEAD_RANGE = 100; // blocks per eth_getLogs on HEAD endpoints (inclusive range of 101 is the max)
// Blocks per eth_getLogs on the wide endpoint, minus one. A live binding: getLogs lowers it when the
// endpoint refuses a range, and importers (holders.js) see the new value.
export let WIDE_RANGE = Math.max(99, Number(process.env.MONAD_WIDE_RANGE) || 1_999);
const RANGE_REFUSED = /range|exceed|too large|too many/i;
// Public endpoints also refuse with a JSON-RPC error body ("rate limit exceeded", "request limit reached",
// code -32005) instead of HTTP 429. That is not a bad request: treat it like a 429 (transient, cool down),
// or "exceed" / "too many" would read as a deterministic refusal and the caller would drop the token for
// good, or getLogs would halve its range for no reason.
const RATE_LIMITED = /rate.?limit|too many requests|limit reached|request limit|over capacity|throttl/i;
const isRateLimit = (err) => err && (err.code === -32005 || err.code === 429 || RATE_LIMITED.test(err.message || ''));

/** Back off an endpoint that refused for load: 1 s, doubling to 30 s while it keeps refusing. */
function coolDown(ep, retryAfterMs) {
  ep.cool = Math.min(30_000, Math.max(1000, (ep.cool || 500) * 2, retryAfterMs || 0));
  ep.limiter.next = Math.max(ep.limiter.next, Date.now() + ep.cool);
}

let rr = 0;
let reqId = 0;
export const stats = { calls: 0, errors: 0, lastError: null };

async function once(ep, method, params, timeout = 15_000) {
  await ep.limiter.take();
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  stats.calls++;
  try {
    const r = await fetch(ep.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++reqId, method, params }),
      signal: ctl.signal,
    });
    const text = await r.text();
    if (r.status === 429) {
      coolDown(ep, Number(r.headers.get('retry-after')) * 1000 || 0); // let this endpoint cool down
      throw new Error('rate limited');
    }
    let j;
    try {
      j = JSON.parse(text);
    } catch {
      throw new Error(`bad response (${r.status}): ${text.slice(0, 80)}`);
    }
    if (j.error && isRateLimit(j.error)) {
      coolDown(ep);
      throw new Error(`rate limited (${String(j.error.message).slice(0, 60)})`); // no .rpc: transient, retried
    }
    if (j.error) throw Object.assign(new Error(j.error.message || JSON.stringify(j.error)), { rpc: j.error });
    ep.fails = 0;
    ep.cool = 0;
    return j.result;
  } finally {
    clearTimeout(t);
  }
}

/** Call on the head pool (rotating). `wide: true` uses the wide-range backfill endpoint. */
export async function rpc(method, params, { wide = false, tries = 5 } = {}) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    const ep = wide ? WIDE : HEAD[rr++ % HEAD.length];
    try {
      return await once(ep, method, params);
    } catch (e) {
      lastErr = e;
      ep.fails++;
      stats.errors++;
      stats.lastError = `${method}: ${e.message}`;
      // deterministic errors (bad params, range too large) won't fix themselves on retry
      if (e.rpc && /range|invalid|not supported|exceed/i.test(e.message)) throw e;
      await sleep((e.rpc ? 250 : 600) * (i + 1));
    }
  }
  // transient = the node never answered (network, timeout, 429): the call may well succeed later
  throw Object.assign(lastErr, { transient: !lastErr.rpc });
}

export const hex = (n) => '0x' + n.toString(16);
export const blockNumber = async () => parseInt(await rpc('eth_blockNumber', []), 16);

const blockTs = new Map();
export async function blockTimestamp(n) {
  if (blockTs.has(n)) return blockTs.get(n);
  const b = await rpc('eth_getBlockByNumber', [hex(n), false]);
  const ts = parseInt(b.timestamp, 16) * 1000;
  blockTs.set(n, ts);
  if (blockTs.size > 5000) blockTs.delete(blockTs.keys().next().value);
  return ts;
}

/** Fetch logs over [from, to], splitting into allowed chunks. */
export async function getLogs(filter, from, to, { wide = false } = {}) {
  const out = [];
  let a = from;
  while (a <= to) {
    const step = wide ? WIDE_RANGE : HEAD_RANGE;
    const b = Math.min(a + step, to);
    try {
      const res = await rpc('eth_getLogs', [{ ...filter, fromBlock: hex(a), toBlock: hex(b) }], { wide });
      for (const l of res) out.push(l);
      a = b + 1;
    } catch (e) {
      // The wide endpoint lowered its limit: halve the range for this call and every later one, then retry.
      if (!wide || !e.rpc || !RANGE_REFUSED.test(e.message) || step < 100) throw e;
      WIDE_RANGE = Math.max(99, Math.floor((step + 1) / 2) - 1);
      console.warn(`[rpc] wide endpoint refused ${step + 1} blocks (${e.message}); using ${WIDE_RANGE + 1} from now on`);
    }
  }
  return out;
}
