// The engine owns the live token set, records lifecycle events and streams token patches to browsers over SSE.
// Each browser checks tokens against its visitor's own filters (shared/hits.js). The server also keeps its own
// pinned hits, from the server's settings, and emits them on the bus as 'alert' for the Telegram bot (later).
import { bus } from './bus.js';
import { store } from './db.js';
import { getSettings } from './settings.js';
import { holderGain } from '../shared/filters.js';
import { nextHit, markSeen, markDismissed } from '../shared/hits.js';
import { isSpam } from '../shared/spam.js';

const KEEP_MS = 48 * 3600_000; // how long tokens stay in memory / the feed
const HOLDER_HISTORY_MS = 60 * 60_000;
const SNAPSHOT_TOKENS = 600;
// Copy-paste and bot-farm tokens (hidden by default) get their own, smaller share of the snapshot. Bot farms
// launch ~1000 tokens a day, so "the 600 newest" was a day of spam and pushed every real token out of it.
const SNAPSHOT_SPAM = 150;
const HIT_KEEP_MS = 7 * 24 * 3600_000; // a pinned token is kept this long after it last matched, then pruned

const tokens = new Map(); // address(lowercase) -> token
const hits = new Map(); // address -> hit
const dirty = new Set(); // tokens to re-check on the next flush (sent and saved only if they really changed)
// What each token looked like when it was last sent to browsers and last saved. Most re-checks (the 30 s age
// timer, curve repricing, DexScreener refreshes) change nothing, and then nothing is sent or written.
const lastSent = new Map(); // address -> JSON
const lastSaved = new Map(); // address -> JSON
const status = {}; // source name -> { ok, detail, at }
let warming = false; // true while backfilling history: no popups/alerts

export function setWarming(v) {
  if (warming === v) return;
  warming = v;
  bus.emit('sse', { type: 'warming', data: v });
}

/** A token record with no identity at all (no name, symbol or launchpad). */
export const isPhantom = (t) => !t.sim && !t.name && !t.symbol && !t.launchpad;

// ---- boot from disk ----
for (const t of store.loadTokens(Date.now() - KEEP_MS)) {
  if (isPhantom(t)) {
    // A record made by a stray status update (holders, prices) for a token we no longer had: no name, no
    // launchpad and a made-up age. Older versions created these; drop them.
    dbSafe(() => store.deleteToken(t.address));
    continue;
  }
  tokens.set(t.address, t);
  lastSaved.set(t.address, JSON.stringify(t));
}
for (const h of store.loadHits()) {
  // a pinned token older than the window is still in the database (store.prune keeps it): load it too
  if (!tokens.has(h.token)) {
    const t = store.loadToken(h.token);
    if (!t) continue;
    tokens.set(t.address, t);
    lastSaved.set(t.address, JSON.stringify(t));
  }
  hits.set(h.token, h);
}

// Browsers get the holder history too (at most an hour of samples): the "Holder rush" signal needs it.
// Server-side bookkeeping (when a token was last refreshed) is not sent: the page never uses it.
export function publicToken(t, now = Date.now()) {
  const { dsUpdatedAt, gtUpdatedAt, updatedAt, ...rest } = t; // eslint-disable-line no-unused-vars
  return { ...rest, holders10m: holderGain(t, 10, now) };
}

export function getToken(address) {
  return tokens.get(address?.toLowerCase());
}

export function allTokens() {
  return [...tokens.values()];
}

/**
 * Merge fields into a token. Creates it if unknown (needs name/symbol/createdAt for a nice row,
 * but missing fields are tolerated and can be filled by enrichment later).
 */
export function upsertToken(partial) {
  const address = partial.address.toLowerCase();
  const now = Date.now();
  let t = tokens.get(address);
  const isNew = !t;
  // Only a source that found the launch itself may create a token: it knows the launchpad or the token's
  // name. Status updates (holders, prices, DEX paid) for a token we don't have, e.g. one pruned after 48 h,
  // are ignored instead of making a nameless record with a made-up age.
  if (!t && !(partial.launchpad || partial.name || partial.symbol)) return undefined;
  if (!t) {
    t = { address, createdAt: partial.createdAt ?? now, status: 'curve', vol: {}, txns: {}, holderHistory: [] };
    tokens.set(address, t);
  }
  for (const [k, v] of Object.entries(partial)) {
    if (v === undefined || k === 'address') continue;
    if ((k === 'vol' || k === 'txns' || k === 'socials') && v && typeof v === 'object') t[k] = { ...t[k], ...v };
    else t[k] = v;
  }
  if (partial.holders != null) {
    const h = t.holderHistory;
    const last = h[h.length - 1];
    if (!last || last[1] !== partial.holders || now - last[0] > 60_000) h.push([now, partial.holders]);
    while (h.length && h[0][0] < now - HOLDER_HISTORY_MS) h.shift();
  }
  dirty.add(address);
  if (isNew) {
    dbSafe(() => store.addEvent('launch', address, { launchpad: t.launchpad, name: t.name, symbol: t.symbol }, t.createdAt));
    const pub = publicToken(t, now);
    lastSent.set(address, JSON.stringify(pub)); // the next flush only re-sends it if something changes
    bus.emit('sse', { type: 'launch', data: pub });
  }
  return t;
}

const STATUS_FOR = { graduated: 'migrated', migrated: 'migrated' };
const FRESH_MS = 5 * 60_000; // older events are recorded quietly (no popup), e.g. during backfill

/** One-shot lifecycle events (deduplicated per token): graduated, migrated, dex_paid. */
export function recordEvent(type, address, data = {}) {
  address = address.toLowerCase();
  const t = tokens.get(address);
  const ts = data.ts ?? Date.now();
  const fields = {};
  if (type === 'graduated') fields.graduatedAt = ts;
  if (type === 'migrated') fields.migratedAt = ts;
  if (type === 'dex_paid') fields.dexPaidAt = ts;
  if (STATUS_FOR[type]) fields.status = STATUS_FOR[type];
  if (data.pool) fields.pool = data.pool;
  if (data.dex) fields.dex = data.dex;
  if (t) upsertToken({ address, ...fields });

  const payload = {
    ...data,
    name: t?.name,
    symbol: t?.symbol,
    image: t?.image,
    launchpad: t?.launchpad,
    mcapUsd: t?.mcapUsd,
    sim: t?.sim || data.sim || undefined,
  };
  // Old events (history) are stored quietly. A source that just detected a change passes fresh: true,
  // because the event's own timestamp (payment time, pool creation) can be older than the detection.
  const stale = !data.fresh && Date.now() - ts > FRESH_MS;
  const silent = !!data.silent || warming || stale;
  delete payload.silent;
  delete payload.fresh;
  const id = store.addEvent(type, address, payload, ts);
  if (!id) return false; // already recorded
  const ev = { id, type, token: address, ts, ...payload };
  bus.emit('sse', { type: 'event', data: silent ? { ...ev, silent: true } : ev });
  if (!silent) bus.emit('alert', ev);
  return true;
}

// Status details are shown to every visitor and can carry raw error text: drop file paths, keep it short.
const cleanDetail = (d) =>
  d == null
    ? d
    : String(d)
        .replace(/[A-Za-z]:[\\/][^\s'"]*/g, '[path]')
        .replace(/\/(?:Users|home|root|tmp)\/[^\s'"]*/g, '[path]')
        .slice(0, 120);

export function setStatus(source, ok, detail) {
  detail = cleanDetail(detail);
  const prev = status[source];
  status[source] = { ok, detail, at: Date.now() };
  if (!prev || prev.ok !== ok || prev.detail !== detail) bus.emit('sse', { type: 'status', data: status });
}

export function getStatus() {
  return status;
}

// ---- hits ----

// A database error (disk full, locked by a second copy of the server) must not take the server down or stop the
// live feed: log it (once a minute at most) and keep going in memory. The next change retries the write.
let lastDbError = 0;
function dbSafe(fn) {
  try {
    fn();
    return true;
  } catch (e) {
    if (Date.now() - lastDbError > 60_000) {
      lastDbError = Date.now();
      console.error('[db] write failed:', e.message);
    }
    return false;
  }
}

function saveHit(h) {
  hits.set(h.token, h);
  dbSafe(() => store.saveHit(h));
}

function evaluateToken(t, settings, now, quiet = false) {
  const prev = hits.get(t.address);
  const { hit, changed, alert } = nextHit(prev, t, settings, now);
  if (!hit) return;
  if (changed) saveHit(hit);
  else hits.set(t.address, hit);
  if (alert && !hit.dismissed && !quiet) {
    bus.emit('alert', { type: alert, token: t.address, ts: now, score: hit.score, kind: hit.kind, name: t.name, symbol: t.symbol, launchpad: t.launchpad, reasons: hit.reasons });
  }
}

export function isPinned(address) {
  const h = hits.get(address?.toLowerCase());
  return !!h && !h.dismissed;
}

export function ackHit(address) {
  const h = hits.get(address?.toLowerCase());
  if (!h) return null;
  const next = markSeen(h);
  saveHit(next);
  return next;
}

export function dismissHit(address) {
  const h = hits.get(address?.toLowerCase());
  if (!h) return null;
  const next = markDismissed(h);
  saveHit(next);
  return next;
}

export function clearDismissed() {
  for (const h of hits.values()) if (h.dismissed) {
    hits.delete(h.token);
    dbSafe(() => store.deleteHit(h.token));
  }
}

/** Re-evaluate every token (called when settings change). */
export function reevaluateAll() {
  for (const a of tokens.keys()) dirty.add(a);
  flush(true);
}

// ---- batching loop ----

function flush(quiet = false) {
  const now = Date.now();
  const settings = getSettings();
  const changed = [];
  for (const a of dirty) {
    const t = tokens.get(a);
    if (!t) continue;
    evaluateToken(t, settings, now, quiet || warming);
    const saved = JSON.stringify(t);
    if (lastSaved.get(a) !== saved && dbSafe(() => store.saveToken(t))) lastSaved.set(a, saved);
    const pub = publicToken(t, now);
    const sent = JSON.stringify(pub);
    if (lastSent.get(a) !== sent) {
      changed.push(pub);
      lastSent.set(a, sent);
    }
  }
  dirty.clear();
  if (changed.length) bus.emit('sse', { type: 'tokens', data: changed });
}

setInterval(() => flush(), 1000).unref();

// Time-based signals (age windows) and "holders in the last 10 min" change with time alone, so young and
// pinned tokens are re-checked every 30 s. Browsers only hear about the ones whose numbers actually moved.
setInterval(() => {
  const cutoff = Date.now() - 3 * 3600_000;
  for (const t of tokens.values()) if (t.createdAt >= cutoff || hits.has(t.address)) dirty.add(t.address);
}, 30_000).unref();

// Prune old tokens. A pinned token outlives the window until it has not matched for HIT_KEEP_MS, so
// pins can't keep tokens (and their holder tracking) in memory, and in every snapshot, forever.
export function prune(now = Date.now()) {
  const cutoff = now - KEEP_MS;
  for (const [a, t] of tokens) {
    if (t.createdAt >= cutoff) continue;
    const h = hits.get(a);
    if (h && (h.lastHitAt ?? h.firstHitAt ?? 0) >= now - HIT_KEEP_MS) continue;
    tokens.delete(a);
    lastSent.delete(a);
    lastSaved.delete(a);
    dirty.delete(a);
    if (h) {
      hits.delete(a);
      dbSafe(() => store.deleteHit(a));
    }
  }
  dbSafe(() => store.prune(cutoff - 24 * 3600_000));
}
setInterval(() => prune(), 10 * 60_000).unref();

// The top-memes module imports this file, so it registers its getter here instead of being imported.
let topGetter = null;
export const setTopMemesGetter = (fn) => (topGetter = fn);
const getTopMemesSafe = () => topGetter?.() ?? { updatedAt: 0, memes: [], bigBuys: [] };

// Recent alerts (dev buys / sells / transfers), kept so a page opened later still sees the last few.
const alerts = [];
export function pushAlert(a) {
  alerts.unshift(a);
  alerts.length = Math.min(alerts.length, 40);
  bus.emit('sse', { type: 'alert', data: a });
}

export function snapshot() {
  const sorted = [...tokens.values()].sort((a, b) => b.createdAt - a.createdAt);
  const list = [];
  let real = 0;
  let spam = 0;
  for (const t of sorted) {
    if (isSpam(t) ? spam++ < SNAPSHOT_SPAM : real++ < SNAPSHOT_TOKENS) list.push(t);
    if (real >= SNAPSHOT_TOKENS && spam >= SNAPSHOT_SPAM) break;
  }
  // Make sure every pinned token is included even if it is older than the feed window.
  const inList = new Set(list.map((t) => t.address));
  for (const a of hits.keys()) if (!inList.has(a) && tokens.has(a)) list.push(tokens.get(a));
  const now = Date.now();
  return {
    tokens: list.map((t) => publicToken(t, now)),
    warming,
    events: store.recentEvents(80).filter((e) => e.type !== 'launch'),
    status,
    top: getTopMemesSafe(),
    alerts,
    serverTime: now,
  };
}
