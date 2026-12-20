// Zero2Hero server: REST + Server-Sent Events + static site.
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { bus } from './bus.js';
import { getSettings, updateSettings, resetSettings } from './settings.js';
import { snapshot, ackHit, dismissHit, clearDismissed, reevaluateAll } from './engine.js';
import { LAUNCHPADS } from './launchpads.js';
import { simLaunch, simHit, simSmart, simEvent, setStream, streamOn } from './simulator.js';
import { startSources } from './sources/index.js';
import { isPublic, fromLocalPage, clientIp, staticPath, CSP } from './guards.js';

const PORT = Number(process.env.MONKING_PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1';
const DIST = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'web', 'dist');

const clients = new Set();
const MAX_STREAMS = 500;
const MAX_STREAMS_PER_IP = 6; // one visitor (or a script) can't take every stream slot
const streamsByIp = new Map(); // ip -> open streams
// A browser that stops reading (asleep, stalled network) would make Node buffer every message for it in
// memory. Past this much unsent data the stream is dropped; the page reconnects and reloads the state.
const MAX_UNSENT = 4 * 1024 * 1024;

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
};
const PAGE_HEADERS = { ...SECURITY_HEADERS, 'content-security-policy': CSP };

function dropStream(res) {
  if (!clients.delete(res)) return;
  const n = (streamsByIp.get(res.ip) ?? 1) - 1;
  if (n > 0) streamsByIp.set(res.ip, n);
  else streamsByIp.delete(res.ip);
}

function send(res, type, json) {
  if (res.destroyed || res.writableEnded) return dropStream(res);
  if (res.writableLength > MAX_UNSENT) {
    dropStream(res);
    res.destroy();
    return;
  }
  res.write(`event: ${type}\ndata: ${json}\n\n`);
}

// Every message also goes into a short backlog, numbered, for browsers that poll instead of streaming
// (GET /api/poll?after=N). Cloudflare quick tunnels hold streamed responses back, so those links poll.
let seq = 0;
const BOOT = randomUUID(); // tells polling browsers the server restarted, so they reload instead of skipping
const backlog = []; // { seq, at, type, json }
const POLL_MAX_BEHIND = 600;
const BACKLOG_MS = 5 * 60_000;
const BACKLOG_MAX = 5000;
const BACKLOG_BYTES = 32 * 1024 * 1024; // count alone doesn't bound memory: one 'tokens' message can be large
let backlogBytes = 0;

const pollJson = (m) => `{"seq":${m.seq},"type":${JSON.stringify(m.type)},"data":${m.json}}`;

// Each message is serialised once, however many browsers stream or poll it.
bus.on('sse', ({ type, data }) => {
  const at = Date.now();
  const json = JSON.stringify(data);
  backlog.push({ seq: ++seq, at, type, json });
  backlogBytes += json.length;
  while (backlog.length > 1 && (backlog.length > BACKLOG_MAX || backlogBytes > BACKLOG_BYTES || backlog[0].at < at - BACKLOG_MS)) backlogBytes -= backlog.shift().json.length;
  for (const res of clients) send(res, type, json);
});

/** Answer to GET /api/poll, as a JSON string: { seq, boot, messages } or { reset: true, seq, boot }. */
function pollSince(after, boot) {
  const oldest = backlog.length ? backlog[0].seq : seq + 1;
  // Another boot id means the server restarted; a gap or a long way behind means the browser was away.
  // Either way it reloads the full state, which is smaller than replaying a long backlog.
  if (boot !== BOOT || !Number.isInteger(after) || after < 0 || after > seq || after < oldest - 1 || seq - after > POLL_MAX_BEHIND) return JSON.stringify({ reset: true, seq, boot: BOOT });
  // Sequence numbers in the backlog have no gaps, so the new messages start at a known index.
  const fresh = backlog.slice(after - oldest + 1).map(pollJson);
  return `{"seq":${seq},"boot":${JSON.stringify(BOOT)},"messages":[${fresh.join(',')}]}`;
}

const TRANSPORT = process.env.MONKING_TRANSPORT; // 'sse' | 'poll' to force one
function transportFor(req) {
  if (TRANSPORT === 'sse' || TRANSPORT === 'poll') return TRANSPORT;
  // Quick tunnels and the Vercel site's /api forwarding both hold streamed responses back.
  const hosts = `${req.headers.host || ''} ${req.headers['x-forwarded-host'] || ''}`;
  return /\.(trycloudflare\.com|vercel\.app)(:\d+)?\b/i.test(hosts) ? 'poll' : 'sse';
}

setInterval(() => {
  for (const res of clients) send(res, 'ping', String(Date.now()));
}, 15_000).unref();

function json(res, code, body, extra) {
  const s = typeof body === 'string' ? body : JSON.stringify(body); // a string is already JSON
  res.writeHead(code, { ...SECURITY_HEADERS, 'content-type': 'application/json', 'cache-control': 'no-store', ...extra });
  res.end(s);
}

// The site can also be served from another address (the Vercel copy, see docs/DEPLOY.md), which reads the
// live data from here. Only the read-only GET endpoints are shared, without cookies or credentials: they
// hold the same public data every visitor already sees. Every change still requires a page on this computer.
const READ_CORS = { 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin' };

const badRequest = (msg) => Object.assign(new Error(msg), { status: 400 });
async function readBody(req) {
  if (Number(req.headers['content-length']) > 64 * 1024) throw Object.assign(new Error('body too large'), { status: 413 });
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > 64 * 1024) throw Object.assign(new Error('body too large'), { status: 413 });
    chunks.push(c);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw badRequest('body is not JSON');
  }
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.json': 'application/json' };

async function serveStatic(req, res, pathname) {
  const file = staticPath(DIST, pathname);
  if (!file) return json(res, 400, { error: 'bad path' });
  const head = req.method === 'HEAD';
  const isAsset = pathname.startsWith('/assets/');
  let body = null;
  try {
    const st = await stat(file);
    if (st.isFile()) body = await readFile(file);
  } catch {}
  if (body) {
    // Built assets have content hashes in their names, so they can be cached for good; index.html must not be.
    const type = MIME[extname(file)] || 'application/octet-stream';
    const cache = isAsset ? 'public, max-age=31536000, immutable' : 'no-cache';
    res.writeHead(200, { ...(type === MIME['.html'] ? PAGE_HEADERS : SECURITY_HEADERS), 'content-type': type, 'cache-control': cache });
    return res.end(head ? undefined : body);
  }
  // A missing built asset is a real 404: a tab still open from before a rebuild asks for old chunk names
  // (three.js loads lazily), and getting the HTML page back as "JavaScript" fails in a confusing way.
  if (isAsset || extname(pathname)) return json(res, 404, { error: 'not found' });
  try {
    const page = await readFile(join(DIST, 'index.html'));
    res.writeHead(200, { ...PAGE_HEADERS, 'content-type': MIME['.html'], 'cache-control': 'no-cache' });
    res.end(head ? undefined : page);
  } catch {
    res.writeHead(404, { ...SECURITY_HEADERS, 'content-type': 'text/plain' });
    res.end('Website not built yet. Run "npm run dev" for development or "npm run build" then "npm start".');
  }
}

// The snapshot (hundreds of tokens) is the most expensive thing the server makes: build and serialise it at most
// once a second, however many visitors load the page or reconnect at once. `seq` is the last message it
// already contains, so polling browsers continue from there and streams replay what came after it.
const SNAPSHOT_MS = 1000;
let snapCache = null; // { at, seq, json }
function cachedSnapshot() {
  const now = Date.now();
  if (!snapCache || now - snapCache.at > SNAPSHOT_MS) snapCache = { at: now, seq, json: JSON.stringify(snapshot()) };
  return snapCache;
}

// `demo` tells the page whether it may show the demo buttons: only on this computer, since demo tokens go
// into everyone's feed.
function state(req) {
  const snap = cachedSnapshot();
  const extra = { seq: snap.seq, boot: BOOT, transport: transportFor(req), launchpads: LAUNCHPADS, demo: !isPublic(req), demoStream: streamOn() };
  return { seq: snap.seq, json: snap.json.slice(0, -1) + ',' + JSON.stringify(extra).slice(1) };
}

const server = http.createServer(async (req, res) => {
  try {
    let url;
    try {
      url = new URL(req.url, 'http://x');
    } catch {
      return json(res, 400, { error: 'bad url' });
    }
    const path = url.pathname;
    if (path === '/api/stream' && req.method === 'GET') {
      const ip = clientIp(req);
      if (clients.size >= MAX_STREAMS) return json(res, 503, { error: 'too many viewers right now, try again in a minute' });
      if ((streamsByIp.get(ip) ?? 0) >= MAX_STREAMS_PER_IP) return json(res, 429, { error: 'too many open tabs from your address' });
      res.writeHead(200, { ...SECURITY_HEADERS, ...READ_CORS, 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
      let st = state(req);
      // The cached snapshot can be up to a second old: send it, then the messages that came after it.
      if (backlog.length && st.seq < backlog[0].seq - 1) {
        snapCache = null; // the backlog no longer reaches back that far (very busy second): build a fresh one
        st = state(req);
      }
      res.ip = ip;
      res.on('error', () => dropStream(res));
      res.on('close', () => dropStream(res));
      send(res, 'state', st.json);
      for (const m of backlog) if (m.seq > st.seq) send(res, m.type, m.json);
      clients.add(res);
      streamsByIp.set(ip, (streamsByIp.get(ip) ?? 0) + 1);
      return;
    }
    if (path === '/api/state' && req.method === 'GET') return json(res, 200, state(req).json, READ_CORS);
    if (path === '/api/poll' && req.method === 'GET') return json(res, 200, pollSince(Number(url.searchParams.get('after')), url.searchParams.get('boot')), READ_CORS);
    if (path === '/api/settings' && req.method === 'GET') return json(res, 200, getSettings());

    // Everything below changes the server. Only allowed from this computer.
    if (path.startsWith('/api/') && req.method !== 'GET') {
      if (isPublic(req)) return json(res, 403, { error: 'read-only: filters are kept in your browser' });
      if (!fromLocalPage(req)) return json(res, 403, { error: 'changes must come from a Zero2Hero page on this computer' });
    }

    // The server's own settings (for the Telegram bot later). The website's filters live in each browser.
    if (path === '/api/settings' && req.method === 'PUT') {
      const s = updateSettings(await readBody(req));
      reevaluateAll();
      return json(res, 200, s);
    }
    if (path === '/api/settings/reset' && req.method === 'POST') {
      const s = resetSettings();
      reevaluateAll();
      return json(res, 200, s);
    }

    let m = path.match(/^\/api\/hits\/(0x[0-9a-fA-F]{40})\/(ack|dismiss)$/);
    if (m && req.method === 'POST') {
      const h = m[2] === 'ack' ? ackHit(m[1]) : dismissHit(m[1]);
      return h ? json(res, 200, h) : json(res, 404, { error: 'no such hit' });
    }
    if (path === '/api/hits/clear-dismissed' && req.method === 'POST') {
      clearDismissed();
      return json(res, 200, { ok: true });
    }

    if (path === '/api/simulate' && req.method === 'POST') {
      const { action } = Object(await readBody(req)); // a body of `null` or `5` is just an unknown action
      let t = null;
      switch (action) {
        case 'launch': t = simLaunch(); break;
        case 'hit': t = simHit(1.3); break;
        case 'hot': t = simHit(4); break;
        case 's_tier':
        case 'disco': t = simHit(14); break; // 'disco' is the old name, kept for scripts
        case 'smart': t = simSmart(); break;
        case 'graduated':
        case 'migrated':
        case 'dex_paid': t = simEvent(action); break;
        case 'stream-on': setStream(true); break;
        case 'stream-off': setStream(false); break;
        default: return json(res, 400, { error: 'unknown action' });
      }
      bus.emit('sse', { type: 'demo', data: { stream: streamOn() } });
      return json(res, 200, { ok: true, token: t?.address, stream: streamOn() });
    }

    if (path.startsWith('/api/')) return json(res, 404, { error: 'not found' });
    if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'method not allowed' });
    return await serveStatic(req, res, path);
  } catch (err) {
    if (err.status === 400 || err.status === 413) return res.headersSent ? res.end() : json(res, err.status, { error: err.message });
    console.error(err);
    if (!res.headersSent) return json(res, 500, { error: 'server error' });
    res.end();
  }
});

// Slow clients: a request must send its headers within 15 s and its body within 30 s (slow-loris). Streams
// are unaffected: these limits cover receiving the request, not how long the response stays open.
server.headersTimeout = 15_000;
server.requestTimeout = 30_000;
server.keepAliveTimeout = 10_000;

// A stray failed promise or exception must not take the server down: a restart costs a full chain backfill.
// Every source loop recovers by itself, so logging and carrying on is the better failure mode here.
process.on('unhandledRejection', (e) => console.error('[unhandled rejection]', e));
process.on('uncaughtException', (e) => console.error('[uncaught exception]', e));

// Failing to listen (port taken: another copy is running) is fatal: exit rather than run the chain sources
// headless, writing to the same database as the copy that owns the port.
server.on('error', (e) => {
  console.error(`[server] ${e.code === 'EADDRINUSE' ? `port ${PORT} is already in use` : e.message}`);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`Zero2Hero server on http://${HOST}:${PORT}`);
  startSources().catch((e) => console.error('sources failed to start', e));
});
