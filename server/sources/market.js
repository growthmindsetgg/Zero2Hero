// Market data around the chain poller:
//   - MON / LVMON USD price (DexScreener, CoinGecko fallback)
//   - DexScreener pool data for tokens that trade on a DEX
//   - DexScreener "paid" orders (token profile, ads, boosts)
//   - nad.fun metadata (image, socials). Never fetches a token's own tokenURI.
import { fetchTokens, fetchPaid } from './dexscreener.js';
import { fetchGecko } from './geckoterminal.js';
import { Limiter, getJson, sleep } from './limiter.js';
import { setQuotePrice } from './chain.js';
import { WMON, LVMON } from './monad.js';
import { allTokens, getToken, upsertToken, recordEvent, setStatus, isPinned } from '../engine.js';

const NADFUN_API = 'https://api.nad.fun';
const nadLimiter = new Limiter(9); // public limit is 10/min without a key
const PAID_FRESH_MS = 15 * 60_000; // paid longer ago than this when we first see it: record quietly
const DAY = 86_400_000;

const safeUrl = (u) => {
  try {
    const x = new URL(u);
    return x.protocol === 'https:' ? x.href : undefined;
  } catch {
    return undefined;
  }
};

// ---------- prices ----------
async function refreshPrices() {
  try {
    const m = await fetchTokens([WMON, LVMON]);
    const mon = m.get(WMON)?.priceUsd;
    const lv = m.get(LVMON)?.priceUsd;
    if (mon) setQuotePrice(WMON, mon);
    if (lv) setQuotePrice(LVMON, lv);
    else if (mon) setQuotePrice(LVMON, mon); // close enough until LVMON has a market
    if (!mon) throw new Error('no WMON price from DexScreener');
    setStatus('prices', true, `MON $${mon.toPrecision(3)}`);
  } catch (e) {
    try {
      const cg = await getJson('https://api.coingecko.com/api/v3/simple/price?ids=monad&vs_currencies=usd');
      const mon = cg?.monad?.usd;
      if (mon) {
        setQuotePrice(WMON, mon);
        setQuotePrice(LVMON, mon);
        setStatus('prices', true, `MON $${mon.toPrecision(3)} (CoinGecko)`);
        return;
      }
    } catch {}
    setStatus('prices', false, e.message);
  }
}

// ---------- DexScreener pool data ----------
const DEX_LABEL = { 'nad-fun': 'NadSwap', uniswap: 'Uniswap', pancakeswap: 'PancakeSwap', traderjoe: 'LFJ', octoswap: 'OctoSwap', 'atlantis-dex': 'Atlantis', 'monday-trade': 'Monday Trade' };

function dexCandidates() {
  const now = Date.now();
  return allTokens()
    .filter((t) => !t.sim && t.status !== 'curve' && (now - t.createdAt < 7 * DAY || isPinned(t.address)))
    // pinned first, bot-farm tokens last (hundreds a day would otherwise take most of the 90 slots per round)
    .sort((a, b) => Number(isPinned(b.address)) - Number(isPinned(a.address)) || Number(!!a.farm) - Number(!!b.farm) || (a.dsUpdatedAt ?? 0) - (b.dsUpdatedAt ?? 0));
}

let lastGecko = 0;

async function refreshDex() {
  const list = dexCandidates().slice(0, 90); // up to 3 calls per round
  const missing = [];
  for (let i = 0; i < list.length; i += 30) {
    const batch = list.slice(i, i + 30);
    const res = await fetchTokens(batch.map((t) => t.address));
    for (const t of batch) {
      const d = res.get(t.address);
      if (!d) {
        upsertToken({ address: t.address, dsUpdatedAt: Date.now() });
        missing.push(t);
        continue;
      }
      const fields = { address: t.address, ...d, marketSource: 'DexScreener', image: t.image ?? safeUrl(d.image) };
      // own keys only: a dex id like "__proto__" must not turn the label into an object (React can't render it)
      fields.dexLabel = d.dexId && Object.hasOwn(DEX_LABEL, d.dexId) ? DEX_LABEL[d.dexId] : d.dexId;
      if (t.status === 'nopool') {
        fields.status = 'dex';
        fields.dex = fields.dexLabel;
        // fresh if we had already looked and found no pool; otherwise judge by the pool's age
        recordEvent('migrated', t.address, { dex: fields.dexLabel, pool: d.pair, ts: d.pairCreatedAt || Date.now(), fresh: Date.now() - (t.dsUpdatedAt ?? 0) < 5 * 60_000 });
      }
      if (fields.socials) for (const k of Object.keys(fields.socials)) fields.socials[k] = safeUrl(fields.socials[k]);
      upsertToken(fields);
    }
  }

  // Pools DexScreener doesn't index (often Uniswap v4): ask GeckoTerminal, at most every 30 s.
  if (missing.length && Date.now() - lastGecko > 30_000) {
    lastGecko = Date.now();
    // pinned first, then tokens we know have a pool, then the rest (a pool on a DEX we don't watch)
    missing.sort((a, b) => Number(isPinned(b.address)) - Number(isPinned(a.address)) || Number(a.status === 'nopool') - Number(b.status === 'nopool') || (a.gtUpdatedAt ?? 0) - (b.gtUpdatedAt ?? 0));
    try {
      const res = await fetchGecko(missing.slice(0, 30).map((t) => t.address));
      for (const t of missing.slice(0, 30)) if (!res.has(t.address)) upsertToken({ address: t.address, gtUpdatedAt: Date.now() });
      for (const [addr, d] of res) {
        const t = getToken(addr);
        const fields = { address: addr, ...d };
        if (t?.status === 'nopool' && d.priceUsd) {
          fields.status = 'dex';
          fields.dex = d.dexLabel;
          recordEvent('migrated', addr, { dex: d.dexLabel, ts: d.pairCreatedAt || Date.now(), fresh: Date.now() - (t.gtUpdatedAt ?? 0) < 5 * 60_000 });
        }
        upsertToken(fields);
      }
      setStatus('geckoterminal', true);
    } catch (e) {
      // GeckoTerminal's free limit is shared with the leaderboards: a busy minute is retried in 30 s, not an outage.
      if (e.status === 429) setStatus('geckoterminal', true, 'busy, retrying');
      else setStatus('geckoterminal', false, e.message);
    }
  }
}

// ---------- DEX paid ----------
const paidChecked = new Map(); // addr -> last check ms

function nextPaidCandidate() {
  const now = Date.now();
  let best = null;
  let bestKey = Infinity;
  for (const t of allTokens()) {
    if (t.sim || t.dexPaidAt) continue;
    const young = now - t.createdAt < 3 * DAY;
    if (!young && !isPinned(t.address)) continue;
    const last = paidChecked.get(t.address) ?? 0;
    // pinned and graduated tokens are rechecked more often
    // bot-farm tokens rarely: hundreds of them would otherwise crowd real tokens out of the ~50 checks a minute
    const every = isPinned(t.address) ? 60_000 : t.farm ? 30 * 60_000 : t.status === 'curve' || t.status === 'nopool' ? 10 * 60_000 : 3 * 60_000;
    if (now - last < every) continue;
    if (last < bestKey) {
      best = t;
      bestKey = last;
    }
  }
  return best;
}

async function paidLoop() {
  for (;;) {
    const t = nextPaidCandidate();
    if (!t) {
      await sleep(5000);
      continue;
    }
    const checkedBefore = paidChecked.has(t.address);
    paidChecked.set(t.address, Date.now());
    try {
      const p = await fetchPaid(t.address);
      if (p) {
        const ts = Number(p.ts) || Date.now();
        upsertToken({ address: t.address, dexPaidAt: ts, dexOrders: p.all });
        // Unpaid on our previous check and paid now: that is news, whatever the payment timestamp says.
        // On the first check after start-up, only a recent payment pops up.
        const fresh = checkedBefore || Date.now() - ts <= PAID_FRESH_MS;
        recordEvent('dex_paid', t.address, { ts, kind: p.kind === 'tokenProfile' ? 'Token profile' : p.kind, fresh, silent: !fresh });
      }
      setStatus('dexscreener', true);
    } catch (e) {
      setStatus('dexscreener', false, `paid check: ${e.message}`);
      await sleep(e.status === 429 ? 30_000 : 3000);
    }
  }
}

// ---------- nad.fun metadata ----------
const nadDone = new Set();
const nadFails = new Map(); // addr -> failed lookups
async function nadLoop() {
  for (;;) {
    const t = allTokens()
      .filter((x) => x.launchpad === 'nadfun' && !x.sim && !nadDone.has(x.address))
      .sort((a, b) => Number(isPinned(b.address)) - Number(isPinned(a.address)) || b.createdAt - a.createdAt)[0];
    if (!t) {
      await sleep(5000);
      continue;
    }
    await nadLimiter.take();
    try {
      const r = await getJson(`${NADFUN_API}/token/${t.address}`);
      const info = r?.token_info;
      nadDone.add(t.address);
      if (info) {
        const fields = {
          address: t.address,
          image: safeUrl(info.image_uri),
          description: typeof info.description === 'string' ? info.description.slice(0, 280) : undefined,
          socials: { twitter: safeUrl(info.twitter), telegram: safeUrl(info.telegram), website: safeUrl(info.website) },
          nsfw: info.is_nsfw || undefined,
        };
        if (t.createdBeforeWindow && info.created_at) {
          fields.createdAt = info.created_at * 1000;
          fields.ageUnknown = false;
        }
        upsertToken(fields);
      }
      // Launched before our replay window: we can't count holders ourselves, so ask nad.fun.
      if (t.createdBeforeWindow) {
        await nadLimiter.take();
        const m = await getJson(`${NADFUN_API}/trade/market/${t.address}`).catch(() => null);
        const n = m?.market_info?.holder_count;
        if (Number.isFinite(n)) upsertToken({ address: t.address, holders: n });
      }
      setStatus('nad.fun', true);
    } catch (e) {
      if (e.status === 404) nadDone.add(t.address);
      else {
        const fails = (nadFails.get(t.address) ?? 0) + 1;
        nadFails.set(t.address, fails);
        if (fails >= 5) nadDone.add(t.address); // give up on this token rather than retry it forever
      }
      setStatus('nad.fun', e.status === 404, e.status === 404 ? undefined : e.message);
      if (e.status === 429) await sleep(30_000);
    }
  }
}

// Forget bookkeeping for tokens the engine has pruned, so these sets don't grow for as long as the server runs.
function pruneBookkeeping() {
  for (const a of paidChecked.keys()) if (!getToken(a)) paidChecked.delete(a);
  for (const a of nadDone) if (!getToken(a)) nadDone.delete(a);
  for (const a of nadFails.keys()) if (!getToken(a) || nadDone.has(a)) nadFails.delete(a);
}

export async function startMarket() {
  setInterval(pruneBookkeeping, 10 * 60_000).unref();
  await refreshPrices();
  setInterval(refreshPrices, 60_000).unref();
  (async () => {
    for (;;) {
      try {
        await refreshDex();
        setStatus('dexscreener', true);
      } catch (e) {
        setStatus('dexscreener', false, e.message);
      }
      await sleep(15_000);
    }
  })();
  paidLoop();
  nadLoop();
}

export { getToken };
