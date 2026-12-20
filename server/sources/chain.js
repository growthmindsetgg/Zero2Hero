// The Monad chain poller. One loop, HTTP eth_getLogs, three queries per block range:
//   1. lifecycle events from known contracts (nad.fun curve, the 0xd674 launchpad and its per-token curves,
//      Uniswap v4 PoolManager, DEX factories)
//   2. chain-wide ERC-20 mints from the zero address, to catch brand-new tokens from any launcher
//   3. Transfer logs of tracked tokens, for exact holder counts
// On boot it backfills history silently (no popups), then follows the chain head.
import { decodeEventLog, encodeFunctionData, decodeFunctionResult, hexToString } from 'viem';
import { rpc, hex, blockNumber, blockTimestamp, getLogs, HEAD_RANGE } from './rpc.js';
import { HolderTracker, findCreationBlock } from './holders.js';
import { ABI, TOPIC, ERC20, NADFUN, D674, D674_CURVE, UNIV4_POOL_MANAGER, FACTORIES, LAUNCHERS, QUOTES, WMON, USDC, USDT0, BLOCKS_PER_HOUR, ZERO } from './monad.js';
import { upsertToken, recordEvent, getToken, setStatus, setWarming, allTokens, isPinned, pushAlert } from '../engine.js';
import { registerLaunchpad, ALIASES } from '../launchpads.js';
import { sleep } from './limiter.js';
import { findFarms, isFarmToken, isSpam } from '../../shared/spam.js';
import { devMoves } from '../../shared/devwatch.js';

const EVENT_HOURS = Number(process.env.BACKFILL_HOURS || 48); // nad.fun + pool events
const MINT_HOURS = Number(process.env.MINT_BACKFILL_HOURS || 3); // chain-wide new-token scan (heavier)
const KEEP_HOURS = 48;
const CONFIRM = 5; // stay this many blocks behind the head: public endpoints differ by a few blocks

export const tracker = new HolderTracker();
const quoteUsd = new Map([[USDC, 1], [USDT0, 1]]); // quote token -> USD
// token -> curve state. nad.fun: { quote, initVT, initVQ, minTR, supply, sync, trades }
// 0xd674: { kind: 'd674', curve, quote, quoteDecimals, phantom, threshold, supply, reserves, trades }
const curves = new Map();
const curveOwner = new Map(); // 0xd674 curve contract -> token
const dirtyCurves = new Set(); // 0xd674 tokens that traded since their reserves were last read
const pendingLaunches = []; // 0xd674 launch logs whose curve could not be read yet (rate limits): retried each tick
const knownOld = new Set(); // contracts confirmed not to be new tokens
const discovering = new Map(); // addr -> promise
let farms = new Set(); // bot-farm launchers and wallets (shared/spam.js), refreshed by markSpam()
// Logs whose handling failed on a transient error (rate limit, timeout): retried on later ticks instead of
// being lost when the cursor moves on. Bounded so a long outage can't grow it without limit.
const retryQueue = []; // { kind: 'life' | 'mint', log, tries }
const RETRY_MAX = 2000;
const RETRY_TRIES = 20;
/** Queue a log for another try. False (the caller logs it) if the error was definitive or it failed too often. */
function retryLater(kind, log, e, tries = 1) {
  if (e?.queued) return true; // already queued elsewhere (0xd674 launches retry through pendingLaunches)
  if (e && !e.transient) return false; // a definitive answer: retrying won't change it
  if (tries >= RETRY_TRIES) return false;
  if (retryQueue.length >= RETRY_MAX) retryQueue.shift();
  retryQueue.push({ kind, log, tries });
  return true;
}

let cursor = 0;
let head = 0;
let anchor = null; // { block, ts, msPerBlock }

const LIFECYCLE_ADDRESSES = [NADFUN.curve, NADFUN.curveV1, D674.factory, UNIV4_POOL_MANAGER, ...Object.keys(FACTORIES)];
const LIFECYCLE_TOPICS = [TOPIC.Create, TOPIC.Buy, TOPIC.Sell, TOPIC.Sync, TOPIC.Graduate, TOPIC.CurveCreate, TOPIC.CurveGraduate, TOPIC.Initialize, TOPIC.PairCreated, TOPIC.PoolCreated, TOPIC.LBPairCreated, D674.topic.launch, D674.topic.graduate];
const D674_TRADES = [D674.topic.buy, D674.topic.sell];

// ---------- time ----------
function tsOf(block) {
  if (!anchor) return Date.now();
  return Math.round(anchor.ts + (block - anchor.block) * anchor.msPerBlock);
}
async function reanchor(block) {
  const ts = await blockTimestamp(block);
  if (anchor && block > anchor.block + 1000) anchor.msPerBlock = (ts - anchor.ts) / (block - anchor.block) || anchor.msPerBlock;
  anchor = { block, ts, msPerBlock: anchor?.msPerBlock ?? 300 };
}

// ---------- prices ----------
export function setQuotePrice(token, usd) {
  if (!(usd > 0)) return;
  quoteUsd.set(token.toLowerCase(), usd);
  for (const addr of curves.keys()) repriceCurve(addr);
}
export const monUsd = () => quoteUsd.get(WMON);

// ---------- ERC-20 helpers ----------
async function call(to, functionName, block = 'latest') {
  const data = encodeFunctionData({ abi: ERC20, functionName });
  const res = await rpc('eth_call', [{ to, data }, block], { tries: 2 });
  return decodeFunctionResult({ abi: ERC20, functionName, data: res });
}
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁤]/g, '').trim().slice(0, n);

/** null when the contract answers without the function; rethrows when the node never answered. */
const soft = (p) => p.catch((e) => {
  if (e.transient) throw e;
  return null;
});
/**
 * name() or symbol() as text. Most tokens return a string; some older-style contracts return a fixed
 * bytes32 instead, which the string decoder rejects. Read the raw answer and decode either form.
 */
async function textCall(to, functionName) {
  const data = encodeFunctionData({ abi: ERC20, functionName });
  const res = await rpc('eth_call', [{ to, data }, 'latest'], { tries: 2 });
  if (!res || res === '0x') throw new Error(`${functionName}() not implemented`);
  try {
    return decodeFunctionResult({ abi: ERC20, functionName, data: res });
  } catch {
    if (res.length !== 66) throw new Error(`${functionName}() returned an unreadable value`);
    return hexToString(res, { size: 32 }).replace(/\u0000+$/, '');
  }
}
async function erc20Meta(addr) {
  const [decimals, symbol, name, supply] = await Promise.all([soft(call(addr, 'decimals')), soft(textCall(addr, 'symbol')), soft(textCall(addr, 'name')), soft(call(addr, 'totalSupply'))]);
  if (decimals === null || symbol === null) return null;
  return { decimals: Number(decimals), symbol: clean(symbol, 24), name: clean(name || symbol, 48), supply };
}

// ---------- name repair ----------
// A token can be recorded before its name is known (the node timed out, or a source only had its address).
// Every minute, read name() and symbol() on-chain for a few tokens still missing them, newest first, giving
// up on a token after several tries (it may not be a standard ERC-20).
const nameTries = new Map(); // address -> attempts
const NAME_MAX_TRIES = 8;
async function repairNames(limit = 15) {
  const todo = allTokens()
    .filter((t) => !t.sim && (!t.name || !t.symbol) && (nameTries.get(t.address) ?? 0) < NAME_MAX_TRIES)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, limit);
  for (const t of todo) {
    nameTries.set(t.address, (nameTries.get(t.address) ?? 0) + 1);
    const meta = await erc20Meta(t.address).catch(() => null);
    if (meta) {
      upsertToken({ address: t.address, name: meta.name, symbol: meta.symbol, decimals: t.decimals ?? meta.decimals });
      nameTries.delete(t.address);
    }
  }
  for (const a of nameTries.keys()) if (!getToken(a)) nameTries.delete(a);
}

// ---------- launcher attribution ----------
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
function launcherFor(txTo) {
  if (!txTo) return 'direct';
  const to = txTo.toLowerCase();
  if (LAUNCHERS[to]) return LAUNCHERS[to];
  const id = `via-${to.slice(2, 10)}`;
  let h = 0;
  for (let i = 2; i < 14; i++) h = (h * 31 + to.charCodeAt(i)) % 360;
  registerLaunchpad(id, { name: `Contract ${short(to)}`, address: to, url: `https://monadscan.com/address/${to}`, hue: h, unlabelled: true });
  return id;
}

// ---------- curve math ----------
// nad.fun V2: price (quote per token) = virtualQuote / virtualToken. virtual - real token reserve is a
// constant offset, so progress = tokens sold / tokens sellable before graduation.
function nadState(c) {
  if (!c.sync) return null;
  const { rT, vQ, vT } = c.sync;
  let progress;
  if (c.initVT && c.minTR != null) {
    const offset = vT - rT;
    const sellable = c.initVT - offset - c.minTR;
    if (sellable > 0n) progress = Math.max(0, Math.min(100, (Number(c.initVT - vT) / Number(sellable)) * 100));
  }
  // Sync's realQuoteReserve is the curve contract's shared balance, so derive this token's raised quote
  // from its virtual quote reserve minus the starting virtual quote.
  const raised = c.initVQ != null ? Math.max(0, Number(vQ - c.initVQ) / 1e18) : null;
  return { priceQ: Number(vQ) / Number(vT), progress, raised };
}

// 0xd674: price = quoteReserve / tokenReserve, quote raised = quoteReserve - phantomQuote, and the curve
// graduates when the quote raised reaches graduationThreshold.
function d674State(c) {
  if (!c.reserves) return null;
  const [qR, tR] = c.reserves;
  if (tR === 0n) return null; // graduated: everything moved to the pool
  const qd = 10 ** c.quoteDecimals;
  const raised = Math.max(0, Number(qR - c.phantom) / qd);
  const target = Number(c.threshold) / qd;
  const priceQ = Number(qR) / qd / (Number(tR) / 10 ** c.tokenDecimals);
  return { priceQ, progress: target > 0 ? Math.min(100, (raised / target) * 100) : undefined, raised };
}

function repriceCurve(addr) {
  const c = curves.get(addr);
  const st = c && (c.kind === 'd674' ? d674State(c) : nadState(c));
  if (!st) return;
  const usd = quoteUsd.get(c.quote) ?? (c.kind === 'd674' ? undefined : quoteUsd.get(WMON));
  const supply = Number(c.supply ?? 10n ** 27n) / 10 ** (c.tokenDecimals ?? 18);
  const fields = { address: addr, curveProgress: st.progress, priceQuote: st.priceQ };
  if (usd) {
    fields.priceUsd = st.priceQ * usd;
    fields.mcapUsd = st.priceQ * usd * supply;
    if (st.raised != null) fields.liquidityUsd = st.raised * usd;
    Object.assign(fields, curveWindows(c, usd));
  }
  const t = getToken(addr);
  if (t && t.status === 'curve') upsertToken(fields);
}

function curveWindows(c, usd) {
  const now = Date.now();
  const w = { m5: 0, h1: 0, h24: 0 };
  const tx = { m5: { buys: 0, sells: 0 }, h1: { buys: 0, sells: 0 }, h24: { buys: 0, sells: 0 } };
  c.trades = c.trades.filter((x) => now - x.ts < 24 * 3600_000);
  for (const x of c.trades) {
    const age = now - x.ts;
    const v = x.quote * usd;
    for (const [k, ms] of [['m5', 300_000], ['h1', 3600_000], ['h24', 86_400_000]]) {
      if (age < ms) {
        w[k] += v;
        tx[k][x.buy ? 'buys' : 'sells']++;
      }
    }
  }
  return { vol: w, txns: tx };
}

// ---------- token discovery ----------
/** Contracts that received supply in the creation tx (a launcher's curve or vault) are not holders. */
async function launcherHeldFor(addr, hash) {
  const out = [];
  const receipt = hash ? await soft(rpc('eth_getTransactionReceipt', [hash])) : null;
  const recipients = new Set();
  for (const l of receipt?.logs ?? []) {
    if (l.address.toLowerCase() === addr && l.topics[0] === TOPIC.Transfer && l.topics.length === 3) recipients.add('0x' + l.topics[2].slice(26));
  }
  for (const r of recipients) {
    const code = await soft(rpc('eth_getCode', [r, 'latest']));
    if (code && code !== '0x') out.push(r);
  }
  return out;
}

/** Exclude addresses from a token's holder count, and remember them on the token across restarts. */
function excludeHolders(addr, list) {
  const t = getToken(addr);
  const add = list.filter(Boolean).map((a) => a.toLowerCase());
  tracker.exclude(addr, add);
  if (t) upsertToken({ address: addr, holderExclude: [...new Set([...(t.holderExclude ?? []), ...add])] });
}

/** After a restart, resume holder counting for every stored token from its creation block. */
async function retrackStored() {
  for (const t of allTokens()) if (ALIASES[t.launchpad]) upsertToken({ address: t.address, launchpad: ALIASES[t.launchpad] });
  for (const t of allTokens()) {
    // pre-window tokens have no creation block: replaying from a later block would miscount
    if (t.sim || !t.block || t.createdBeforeWindow || tracker.has(t.address)) continue;
    let ex = t.holderExclude;
    if (!ex) {
      ex = t.launchpad === 'nadfun' ? [NADFUN.curve, NADFUN.curveV1, NADFUN.router, t.pool].filter(Boolean) : [...(await launcherHeldFor(t.address, t.tx)), ...(t.pool ? [t.pool] : [])];
      upsertToken({ address: t.address, holderExclude: ex });
    }
    tracker.add(t.address, t.block, ex);
  }
}
async function discoverToken(addr, creationBlock, { txHash, venue } = {}) {
  addr = addr.toLowerCase();
  if (getToken(addr) || knownOld.has(addr)) return getToken(addr) ?? null;
  if (discovering.has(addr)) return discovering.get(addr);
  const p = (async () => {
    const meta = await erc20Meta(addr);
    if (!meta) {
      knownOld.add(addr);
      return null;
    }
    // Which contract launched it? The `to` of the transaction that minted the supply.
    let hash = txHash;
    if (!hash) {
      const logs = await soft(rpc('eth_getLogs', [{ address: addr, topics: [TOPIC.Transfer, '0x' + ZERO.slice(2).padStart(64, '0')], fromBlock: hex(creationBlock), toBlock: hex(creationBlock + 50) }], { wide: true }));
      hash = logs?.[0]?.transactionHash;
    }
    let launchpad = 'direct';
    let creator;
    if (hash) {
      // a node that never answered would make every launch look like a direct deploy: retry later instead
      const tx = await soft(rpc('eth_getTransactionByHash', [hash]));
      if (tx) {
        launchpad = launcherFor(tx.to);
        creator = tx.from?.toLowerCase();
      }
    }
    if (launchpad === 'nadfun') return null; // handled by the Create event
    const holderExclude = [...(await launcherHeldFor(addr, hash)), ...(venue?.pool ? [venue.pool] : [])];
    if (/^(UNI-V2|SLP|LP|.*[-_ ]LP)$/i.test(meta.symbol) || /LP Token|Liquidity|Pool Token|Uniswap V2/i.test(meta.name)) {
      knownOld.add(addr); // liquidity-pool share tokens are not launches
      return null;
    }
    // copy-paste factories: same launcher + same symbol 3+ times (counted over every known token)
    const same = allTokens().filter((x) => x.launchpad === launchpad && x.symbol === meta.symbol && !x.sim);
    const repeat = same.length + 1 >= 3;
    if (repeat) for (const x of same) if (!x.repeat) upsertToken({ address: x.address, repeat: true });
    const createdAt = await blockTimestamp(creationBlock).catch(() => tsOf(creationBlock));
    const t = upsertToken({
      address: addr,
      name: meta.name,
      symbol: meta.symbol,
      decimals: meta.decimals,
      launchpad,
      creator,
      createdAt,
      block: creationBlock,
      tx: hash,
      status: venue ? 'dex' : 'nopool',
      dex: venue?.dex,
      pool: venue?.pool,
      repeat: repeat || undefined,
      // a launcher already known to mass-deploy dead tokens: hidden from the first second, not after the next scan
      farm: isFarmToken({ address: addr, launchpad, creator, createdAt }, farms) || undefined,
      holderExclude,
    });
    tracker.add(addr, creationBlock, holderExclude);
    return t;
  })();
  discovering.set(addr, p);
  try {
    return await p;
  } finally {
    discovering.delete(addr);
  }
}

/** A pool was created for `token`. Brand-new tokens become launches; known tokens get a venue. */
/** Each not-yet-known token's first new pool in a sorted log list: [token, block, venue]. */
function firstPools(logs) {
  const out = new Map();
  for (const log of logs) {
    let ev;
    try {
      ev = decodeEventLog({ abi: ABI, data: log.data, topics: log.topics });
    } catch {
      continue;
    }
    const a = ev.args;
    const block = parseInt(log.blockNumber, 16);
    let pairs = [];
    if (ev.eventName === 'Initialize') pairs = [[a.currency0, { dex: 'Uniswap V4', pool: UNIV4_POOL_MANAGER, poolId: a.id }], [a.currency1, { dex: 'Uniswap V4', pool: UNIV4_POOL_MANAGER, poolId: a.id }]];
    else if (['PairCreated', 'PoolCreated', 'LBPairCreated'].includes(ev.eventName)) {
      const f = FACTORIES[log.address.toLowerCase()];
      if (!f) continue;
      const pool = (a.pair ?? a.pool ?? a.LBPair).toLowerCase();
      pairs = [[a.token0 ?? a.tokenX, { dex: f.dex, pool }], [a.token1 ?? a.tokenY, { dex: f.dex, pool }]];
    }
    for (const [tok, venue] of pairs) {
      const t = tok.toLowerCase();
      if (!QUOTES.has(t) && !out.has(t) && !getToken(t) && !knownOld.has(t)) out.set(t, [t, block, venue]);
    }
  }
  return [...out.values()];
}

/** Find when a token seen in a new pool was created, and add it (or mark it as older than the window). */
async function discoverFromPool(token, block, venue) {
  if (getToken(token) || knownOld.has(token)) return;
  const lo = Math.max(1, block - KEEP_HOURS * BLOCKS_PER_HOUR);
  let created;
  try {
    created = await findCreationBlock(token, lo, block);
  } catch (e) {
    if (e.transient) throw e; // rate limited or offline: not an answer, so don't mark the token as old
    created = null;
  }
  if (created == null) {
    knownOld.add(token);
    return;
  }
  await discoverToken(token, created, { venue });
}

async function onNewPool(token, block, venue) {
  token = token.toLowerCase();
  if (QUOTES.has(token)) return;
  const known = getToken(token);
  if (known) {
    if (venue.pool) excludeHolders(token, [venue.pool]);
    if (known.status === 'nopool') {
      upsertToken({ address: token, status: 'dex', dex: venue.dex, pool: venue.pool });
      recordEvent('migrated', token, { dex: venue.dex, pool: venue.pool, ts: tsOf(block) });
    }
    return;
  }
  await discoverFromPool(token, block, venue);
}

// ---------- unlisted launchpad 0xd674 ----------
const topicAddr = (t) => '0x' + t.slice(26).toLowerCase();
const word = (data, i) => BigInt('0x' + (data.slice(2 + 64 * i, 66 + 64 * i) || '0'));

async function curveCall(to, functionName) {
  const res = await rpc('eth_call', [{ to, data: encodeFunctionData({ abi: D674_CURVE, functionName }) }, 'latest'], { tries: 3 });
  return decodeFunctionResult({ abi: D674_CURVE, functionName, data: res });
}

/** The factory launched a token with its own curve. Read the curve's fixed parameters once. */
async function d674Launch(log) {
  const token = topicAddr(log.topics[1]);
  const curve = topicAddr(log.topics[2]);
  if (curves.has(token)) return;
  const t = await discoverToken(token, parseInt(log.blockNumber, 16), { txHash: log.transactionHash });
  if (!t || curves.has(token)) return;
  const [own, pair, phantom, threshold, deployer, graduated, reserves, supply] = await Promise.all([
    curveCall(curve, 'token'),
    curveCall(curve, 'pairToken'),
    curveCall(curve, 'phantomQuote'),
    curveCall(curve, 'graduationThreshold'),
    curveCall(curve, 'deployer').catch(() => null),
    curveCall(curve, 'graduated'),
    curveCall(curve, 'getReserves'),
    call(token, 'totalSupply'),
  ]);
  if (own.toLowerCase() !== token) return; // not the curve the factory named
  const quote = pair === ZERO ? WMON : pair.toLowerCase(); // zero = native MON
  const quoteDecimals = quote === WMON ? 18 : Number(await call(quote, 'decimals'));
  curves.set(token, { kind: 'd674', curve, quote, quoteDecimals, tokenDecimals: t.decimals ?? 18, phantom, threshold, supply, reserves, trades: [], seen: new Set() });
  curveOwner.set(curve, token);
  excludeHolders(token, [curve, D674.factory, D674.router]);
  const fields = { address: token, launchpad: 'unlisted-d674', curve, quoteToken: quote };
  // a relayer sends the transaction; the curve records the real deployer
  if (deployer && deployer !== ZERO) fields.creator = deployer.toLowerCase();
  // Until it graduates the curve is the market, even if someone opened a side pool. A token that has
  // graduated also starts on 'curve', so the factory's graduate event (always later) records it once.
  if (!graduated || t.status === 'nopool') fields.status = 'curve';
  upsertToken(fields);
  repriceCurve(token);
}

function d674Trade(log, token) {
  const c = curves.get(token);
  if (!c || log.data.length < 2 + 64 * 4) return;
  // the same log can arrive twice (a retried backfill or tick, a late catch-up): count it once
  const key = log.transactionHash + ':' + log.logIndex;
  if (c.seen.has(key)) return;
  c.seen.add(key);
  if (c.seen.size > 4 * c.trades.length + 500) c.seen = new Set(c.trades.map((x) => x.key));
  const buy = log.topics[0] === D674.topic.buy;
  // buys log the gross quote paid; sells log the net quote received plus the two fees
  const raw = buy ? word(log.data, 0) : word(log.data, 1) + word(log.data, 2) + word(log.data, 3);
  c.trades.push({ ts: tsOf(parseInt(log.blockNumber, 16)), quote: Number(raw) / 10 ** c.quoteDecimals, buy, key });
  dirtyCurves.add(token);
}

/** Retry launches whose curve could not be read, then fetch the trades they missed meanwhile. */
async function retryLaunches(upTo) {
  for (const log of pendingLaunches.splice(0)) {
    const token = topicAddr(log.topics[1]);
    try {
      await d674Launch(log);
    } catch {
      if ((log.tries = (log.tries ?? 0) + 1) < 30) pendingLaunches.push(log);
      continue;
    }
    const c = curves.get(token);
    if (!c) continue;
    const missed = await getLogs({ address: c.curve, topics: [D674_TRADES] }, parseInt(log.blockNumber, 16), upTo, { wide: true }).catch(() => []);
    for (const l of missed.sort(byPosition)) d674Trade(l, token);
    dirtyCurves.add(token);
  }
}

/** Re-read the reserves of curves that traded (exact, whatever fees or snipe tax applied), then reprice. */
async function refreshD674() {
  const list = [...dirtyCurves];
  dirtyCurves.clear();
  for (let i = 0; i < list.length; i += 8) {
    await Promise.all(
      list.slice(i, i + 8).map(async (token) => {
        const c = curves.get(token);
        if (!c) return;
        c.reserves = await curveCall(c.curve, 'getReserves').catch(() => c.reserves);
        repriceCurve(token);
      }),
    );
  }
}

async function d674Graduate(log) {
  const token = topicAddr(log.topics[1]);
  const block = parseInt(log.blockNumber, 16);
  if (!getToken(token)) {
    // launched before our window: still worth the alert, but its age and holders are unknown
    const meta = await erc20Meta(token);
    if (!meta) return;
    upsertToken({ address: token, name: meta.name, symbol: meta.symbol, decimals: meta.decimals, launchpad: 'unlisted-d674', createdAt: tsOf(block), status: 'curve', createdBeforeWindow: true, ageUnknown: true });
  }
  const c = curves.get(token);
  if (c?.reserves) c.reserves = [c.reserves[0], 0n];
  upsertToken({ address: token, curveProgress: 100, dex: 'Uniswap V4', pool: UNIV4_POOL_MANAGER });
  recordEvent('graduated', token, { ts: tsOf(block), dex: 'Uniswap V4', pool: UNIV4_POOL_MANAGER, tx: log.transactionHash });
  excludeHolders(token, [UNIV4_POOL_MANAGER]);
}

async function eachLimit(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) await fn(items[i++]); }));
}

// ---------- log handlers ----------
function decode(log) {
  try {
    return decodeEventLog({ abi: ABI, data: log.data, topics: log.topics });
  } catch {
    return null;
  }
}

async function handleLifecycle(log) {
  const at = log.address.toLowerCase();
  if (at === D674.factory) {
    if (log.topics[0] === D674.topic.launch) {
      return d674Launch(log).catch((e) => {
        pendingLaunches.push(log);
        throw Object.assign(e, { queued: true });
      });
    }
    if (log.topics[0] === D674.topic.graduate) return d674Graduate(log);
    return;
  }
  if (curveOwner.has(at)) {
    if (D674_TRADES.includes(log.topics[0])) d674Trade(log, curveOwner.get(at));
    return;
  }
  const ev = decode(log);
  if (!ev) return;
  const block = parseInt(log.blockNumber, 16);
  const a = ev.args;
  switch (ev.eventName) {
    case 'Create':
    case 'CurveCreate': {
      const token = a.token.toLowerCase();
      const pair = (a.pair ?? a.pool).toLowerCase();
      const createdAt = await blockTimestamp(block).catch(() => tsOf(block));
      curves.set(token, {
        quote: (a.quoteToken ?? WMON).toLowerCase(),
        initVT: a.virtualTokenReserve ?? a.virtualToken,
        initVQ: a.virtualQuoteReserve ?? a.virtualMon,
        minTR: a.minTokenReserve ?? null,
        supply: 10n ** 27n,
        sync: null,
        trades: [],
      });
      upsertToken({
        address: token,
        name: clean(a.name, 48),
        symbol: clean(a.symbol, 24),
        launchpad: 'nadfun',
        creator: a.creator.toLowerCase(),
        createdAt,
        block,
        tx: log.transactionHash,
        status: 'curve',
        curveProgress: 0,
        pool: pair,
        quoteToken: (a.quoteToken ?? WMON).toLowerCase(),
        nadVersion: ev.eventName === 'Create' ? 'V2' : 'V1',
        holderExclude: [NADFUN.curve, NADFUN.curveV1, NADFUN.router, pair],
      });
      tracker.add(token, block, [NADFUN.curve, NADFUN.curveV1, NADFUN.router, pair]);
      knownOld.delete(token);
      break;
    }
    case 'Sync': {
      const token = a.token.toLowerCase();
      const c = curves.get(token);
      if (!c) break;
      c.sync = { rQ: a.realQuoteReserve, rT: a.realTokenReserve, vQ: a.virtualQuoteReserve, vT: a.virtualTokenReserve };
      repriceCurve(token);
      break;
    }
    case 'Buy':
    case 'Sell': {
      const token = a.token.toLowerCase();
      const c = curves.get(token);
      if (!c) break;
      const quote = Number(ev.eventName === 'Buy' ? a.quoteIn : a.quoteOut) / 1e18;
      c.trades.push({ ts: tsOf(block), quote, buy: ev.eventName === 'Buy' });
      repriceCurve(token);
      break;
    }
    case 'Graduate':
    case 'CurveGraduate': {
      const token = a.token.toLowerCase();
      const pair = (a.pair ?? a.pool).toLowerCase();
      if (!getToken(token)) {
        // graduated a token launched before our window: still worth the alert
        const meta = await erc20Meta(token);
        if (!meta) break;
        // launch time unknown until nad.fun answers: age-based signals are skipped meanwhile
        upsertToken({ address: token, name: meta.name, symbol: meta.symbol, launchpad: 'nadfun', createdAt: tsOf(block), block, status: 'curve', createdBeforeWindow: true, ageUnknown: true });
      }
      const dex = ev.eventName === 'Graduate' ? 'NadSwap' : 'Capricorn';
      upsertToken({ address: token, curveProgress: 100 });
      recordEvent('graduated', token, { ts: tsOf(block), pool: pair, dex, tx: log.transactionHash });
      excludeHolders(token, [pair]);
      break;
    }
    case 'Initialize': {
      const venue = { dex: 'Uniswap V4', pool: UNIV4_POOL_MANAGER, poolId: a.id };
      await onNewPool(a.currency0, block, venue);
      await onNewPool(a.currency1, block, venue);
      break;
    }
    case 'PairCreated':
    case 'PoolCreated':
    case 'LBPairCreated': {
      const f = FACTORIES[log.address.toLowerCase()];
      if (!f) break;
      const pool = (a.pair ?? a.pool ?? a.LBPair).toLowerCase();
      knownOld.add(pool); // the pool's own LP token is not a launch
      const t0 = a.token0 ?? a.tokenX;
      const t1 = a.token1 ?? a.tokenY;
      await onNewPool(t0, block, { dex: f.dex, pool });
      await onNewPool(t1, block, { dex: f.dex, pool });
      break;
    }
  }
}

async function handleMints(logs, tries = 0) {
  // one candidate per contract per batch, first mint wins
  const seen = new Map();
  for (const l of logs) {
    if (l.topics.length !== 3) continue; // 4 topics = ERC-721
    const a = l.address.toLowerCase();
    if (seen.has(a) || getToken(a) || knownOld.has(a) || tracker.has(a)) continue;
    seen.set(a, l);
  }
  await eachLimit([...seen], 6, async ([a, l]) => {
    const block = parseInt(l.blockNumber, 16);
    let code;
    try {
      code = await rpc('eth_getCode', [a, hex(block - 1)], { wide: true });
    } catch (e) {
      retryLater('mint', l, e, tries + 1);
      return;
    }
    if (code !== '0x') {
      knownOld.add(a);
      return;
    }
    await discoverToken(a, block, { txHash: l.transactionHash }).catch((e) => {
      if (!retryLater('mint', l, e, tries + 1)) console.warn('discover failed', a, e.message);
    });
  });
}

/**
 * Flag spam. Copy-paste tokens: 3+ tokens with the same symbol from the same launcher. Bot farms: launchers
 * or wallets that mass-deploy tokens that never trade (shared/spam.js). The farm flag is cleared again when
 * a token shows real activity, so it reappears in the feed and can be pinned.
 */
function markSpam() {
  const all = allTokens();
  const groups = new Map();
  for (const t of all) {
    if (t.sim || !t.symbol || t.launchpad === 'nadfun') continue;
    const k = t.launchpad + ':' + t.symbol;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  }
  for (const list of groups.values()) if (list.length >= 3) for (const t of list) if (!t.repeat) upsertToken({ address: t.address, repeat: true });
  const found = findFarms(all);
  farms = found.farms;
  for (const t of all) {
    const f = found.flagged.has(t.address);
    if (!!t.farm !== f) upsertToken({ address: t.address, farm: f });
  }
}

/** Retry logs that failed on a transient error. A few per tick, so a backlog can't stall the head loop. */
async function retryFailed() {
  for (const r of retryQueue.splice(0, 40)) {
    if (r.kind === 'mint') {
      await handleMints([r.log], r.tries); // re-queues itself on another transient failure
      continue;
    }
    await handleLifecycle(r.log).catch((e) => {
      if (!retryLater('life', r.log, e, r.tries + 1)) console.warn('[chain] lifecycle gave up', r.log.topics[0].slice(0, 10), r.log.address, e.message);
    });
  }
}

// ---------- backfill + live loop ----------
const byPosition = (x, y) => parseInt(x.blockNumber, 16) - parseInt(y.blockNumber, 16) || parseInt(x.logIndex, 16) - parseInt(y.logIndex, 16);

async function backfill() {
  setWarming(true);
  setStatus('chain', true, 'loading history');
  // the backfill reads from both the head pool and the wide endpoint: stop at the lower of the two
  const wideHead = parseInt(await rpc('eth_blockNumber', [], { wide: true }), 16);
  head = Math.min(await blockNumber(), wideHead) - CONFIRM;
  const evFrom = head - EVENT_HOURS * BLOCKS_PER_HOUR;
  const mintFrom = head - MINT_HOURS * BLOCKS_PER_HOUR;
  const startTs = await blockTimestamp(evFrom);
  const headTs = await blockTimestamp(head);
  anchor = { block: head, ts: headTs, msPerBlock: (headTs - startTs) / (head - evFrom) };
  console.log(`[chain] head ${head}, backfilling ${EVENT_HOURS}h of launch/pool events and ${MINT_HOURS}h of chain-wide mints`);

  const t0 = Date.now();
  const life = await getLogs({ address: LIFECYCLE_ADDRESSES, topics: [LIFECYCLE_TOPICS] }, evFrom, head, { wide: true });
  life.sort(byPosition);
  // 0xd674 launches depend on nothing else in the window: read their curves in parallel first
  const launches = life.filter((l) => l.address.toLowerCase() === D674.factory && l.topics[0] === D674.topic.launch);
  await eachLimit(launches, 3, (l) => d674Launch(l).catch((e) => console.warn('[chain] d674 launch', l.transactionHash, e.message)));
  // Tokens first seen in a new pool: look them up in parallel too (bot farms launch dozens an hour). The
  // ordered pass below then finds them known and only applies pool status, exactly as it would have.
  await eachLimit(firstPools(life), 6, ([token, block, venue]) => discoverFromPool(token, block, venue).catch((e) => console.warn('[chain] pool token', token, e.message)));
  for (const l of life)
    await handleLifecycle(l).catch((e) => {
      if (!retryLater('life', l, e)) console.warn('[chain] lifecycle', l.topics[0].slice(0, 10), l.address, e.message);
    });
  console.log(`[chain] ${life.length} launch/pool events in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

  // trades on the 0xd674 curves found above (volume and buy/sell counts; reserves were just read)
  const curveAddrs = [...curveOwner.keys()];
  const trades = [];
  for (let i = 0; i < curveAddrs.length; i += 50) trades.push(...(await getLogs({ address: curveAddrs.slice(i, i + 50), topics: [D674_TRADES] }, evFrom, head, { wide: true })));
  trades.sort(byPosition);
  for (const l of trades) await handleLifecycle(l);
  dirtyCurves.clear();
  for (const token of curveOwner.values()) repriceCurve(token);
  console.log(`[chain] ${curveAddrs.length} 0xd674 curves, ${trades.length} curve trades`);

  // chain-wide mints, in parallel 100-block chunks on the head endpoints
  const t1 = Date.now();
  const chunks = [];
  for (let b = mintFrom; b <= head; b += HEAD_RANGE + 1) chunks.push([b, Math.min(b + HEAD_RANGE, head)]);
  const mints = [];
  let i = 0;
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      while (i < chunks.length) {
        const [a, b] = chunks[i++];
        const res = await rpc('eth_getLogs', [{ topics: [TOPIC.Transfer, '0x' + '0'.repeat(64)], fromBlock: hex(a), toBlock: hex(b) }]).catch(() => []);
        for (const l of res) if (l.topics.length === 3) mints.push(l);
      }
    }),
  );
  mints.sort((x, y) => parseInt(x.blockNumber, 16) - parseInt(y.blockNumber, 16));
  await handleMints(mints);
  console.log(`[chain] scanned ${chunks.length} mint chunks (${mints.length} mints) in ${((Date.now() - t1) / 1000).toFixed(1)}s`);

  cursor = head;
  await retrackStored();
  // holders: replay transfers from each token's creation up to the cursor
  const t2 = Date.now();
  // a failure here is not fatal: the background catch-up loop picks up where this stopped
  while (await tracker.catchUp(cursor).catch((e) => console.warn('[holders] replay paused:', e.message))) {}
  console.log(`[chain] holder replay for ${tracker.tokens.size} tokens in ${((Date.now() - t2) / 1000).toFixed(1)}s`);
  for (const a of tracker.tokens.keys()) if (tracker.isLive(a)) upsertToken({ address: a, holders: tracker.count(a), topHolderShare: tracker.topShare(a) });
  markSpam();
  setWarming(false);
  repairNames(60).catch((e) => console.warn("[chain] name repair:", e.message));
}

async function tick() {
  head = await blockNumber();
  const safe = head - CONFIRM;
  if (safe <= cursor) return false;
  const from = cursor + 1;
  const to = Math.min(safe, cursor + HEAD_RANGE);
  const inStep = tracker.takeInStep(from);
  // live 0xd674 curves ride along in the lifecycle query
  const liveCurves = [...curveOwner].filter(([, tok]) => getToken(tok)?.status === 'curve').map(([c]) => c);
  const knownCurves = curveOwner.size;
  let transfers = null;
  try {
    const [life, mints, tr] = await Promise.all([
      rpc('eth_getLogs', [{ address: [...LIFECYCLE_ADDRESSES, ...liveCurves], topics: [[...LIFECYCLE_TOPICS, ...D674_TRADES]], fromBlock: hex(from), toBlock: hex(to) }]),
      rpc('eth_getLogs', [{ topics: [TOPIC.Transfer, '0x' + '0'.repeat(64)], fromBlock: hex(from), toBlock: hex(to) }]),
      inStep.length ? fetchTransfers(inStep, from, to) : Promise.resolve([]),
    ]);
    transfers = tr;
    life.sort(byPosition);
    for (const l of life)
      await handleLifecycle(l).catch((e) => {
        if (!retryLater('life', l, e)) console.warn('[chain] lifecycle', l.topics[0].slice(0, 10), l.address, e.message);
      });
    // curves launched in this range were not in the query yet: fetch their first trades (often the creator's buy)
    const newCurves = [...curveOwner.keys()].slice(knownCurves);
    if (newCurves.length) {
      const first = await rpc('eth_getLogs', [{ address: newCurves, topics: [D674_TRADES], fromBlock: hex(from), toBlock: hex(to) }]);
      for (const l of first.sort(byPosition)) await handleLifecycle(l);
    }
    if (pendingLaunches.length) await retryLaunches(to);
    if (dirtyCurves.size) await refreshD674();
    await handleMints(mints);
    if (retryQueue.length) await retryFailed();
  } finally {
    tracker.release(inStep, to, transfers);
  }
  if (transfers?.length) watchDevs(transfers);
  cursor = to;
  return safe - cursor > 5; // more to do right away?
}

// Dev alerts: the creator's wallet buying, selling, or sending the token to another wallet, from the live
// Transfer logs of tracked tokens (not the history replay). Bot-farm launches and dust tokens are skipped.
const DEV_MIN_USD = 50;
function watchDevs(logs) {
  for (const m of devMoves(logs, (a) => {
    const t = getToken(a);
    if (!t?.creator || t.sim || isSpam(t)) return null;
    const venues = [NADFUN.curve, NADFUN.curveV1, NADFUN.router, NADFUN.routerV1, UNIV4_POOL_MANAGER, t.pool, curves.get(a)?.curve];
    return { creator: t.creator, venues, supply: tracker.supplyOf(a) };
  })) {
    const t = getToken(m.token);
    const cap = t.fdvUsd || t.mcapUsd || 0;
    const usd = cap && m.share ? cap * m.share : undefined;
    if (usd !== undefined && usd < DEV_MIN_USD) continue;
    pushAlert({ ...m, id: `${m.tx}:${m.kind}:${m.token}`, name: t.name, symbol: t.symbol, image: t.image, usd, ts: Date.now() });
  }
}

async function fetchTransfers(addrs, from, to) {
  const out = [];
  for (let i = 0; i < addrs.length; i += 100) {
    const res = await rpc('eth_getLogs', [{ address: addrs.slice(i, i + 100), topics: [TOPIC.Transfer], fromBlock: hex(from), toBlock: hex(to) }]);
    for (const l of res) out.push(l);
  }
  return out;
}

function prune() {
  const cutoff = Date.now() - KEEP_HOURS * 3600_000;
  for (const a of [...tracker.tokens.keys()]) {
    const t = getToken(a);
    if (!t || (t.createdAt < cutoff && !isPinned(a))) {
      tracker.remove(a);
      const c = curves.get(a);
      if (c?.curve) curveOwner.delete(c.curve);
      curves.delete(a);
    }
  }
  if (knownOld.size > 50_000) knownOld.clear();
}

export async function startChain() {
  tracker.onChange = (addr, n) => {
    if (getToken(addr)) upsertToken({ address: addr, holders: n, topHolderShare: tracker.topShare(addr) });
  };
  for (;;) {
    try {
      await backfill();
      break;
    } catch (e) {
      console.error('[chain] backfill failed, retrying in 10s:', e.message);
      setStatus('chain', false, `history load failed: ${e.message}`);
      await sleep(10_000);
    }
  }

  // holder catch-up runs beside the head loop
  (async () => {
    for (;;) {
      const worked = await tracker.catchUp(cursor).catch((e) => {
        console.warn('[holders]', e.message);
        return false;
      });
      if (!worked) await sleep(1500);
    }
  })();

  setInterval(prune, 10 * 60_000).unref();
  setInterval(markSpam, 30_000).unref();
  setInterval(() => repairNames().catch((e) => console.warn('[chain] name repair:', e.message)), 60_000).unref();
  setInterval(() => reanchor(cursor).catch(() => {}), 60_000).unref();
  // Repaint curve windows (volumes decay as time passes) every 30 s.
  setInterval(() => {
    for (const a of curves.keys()) repriceCurve(a);
  }, 30_000).unref();

  let fails = 0;
  for (;;) {
    try {
      const more = await tick();
      fails = 0;
      setStatus('chain', true, `block ${cursor.toLocaleString('en-US')}`);
      if (!more) await sleep(1200);
    } catch (e) {
      fails++;
      console.warn('[chain] tick failed:', e.message);
      if (fails >= 3) setStatus('chain', false, e.message.slice(0, 80));
      await sleep(Math.min(15_000, 1000 * fails));
    }
  }
}

export function chainInfo() {
  return { cursor, head, tracked: tracker.tokens.size, curves: curves.size, mon: monUsd(), retrying: retryQueue.length, farms: farms.size };
}

export { allTokens };
