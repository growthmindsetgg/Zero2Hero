// Zero2Hero server: REST + Server-Sent Events + static site.
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { bus } from './bus.js';
import { getSettings, updateSettings, resetSettings } from './settings.js';
import { snapshot, ackHit, dismissHit, clearDismissed, reevaluateAll } from './engine.js';
import { LAUNCHPADS } from './launchpads.js';
import { simLaunch, simHit, simSmart, simEvent, setStream, streamOn } from './simulator.js';
import { startSources } from './sources/index.js';

const PORT = Number(process.env.MONKING_PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1';
const DIST = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'web', 'dist');

const clients = new Set();
const MAX_STREAMS = 500;

// A request is public unless it comes straight from this computer. Anything relayed by a proxy or tunnel
// (Cloudflare adds cf-connecting-ip / cf-ray) counts as public even though it arrives on 127.0.0.1.
// Public visitors can read everything but change nothing on the server: their filters live in their browser.
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const PROXY_HEADERS = ['cf-connecting-ip', 'cf-ray', 'x-forwarded-for', 'forwarded', 'x-real-ip'];
export function isPublic(req) {
  if (!LOOPBACK.has(req.socket.remoteAddress)) return true;
  return PROXY_HEADERS.some((h) => req.headers[h] !== undefined);
}

// Changes must also come from a Zero2Hero page on this computer, not from another website open in the
// owner's browser (which can send requests to 127.0.0.1 too) or a rebound DNS name.
const LOCAL_NAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);
const hostOf = (v) => {
  try {
    return new URL(v.includes('://') ? v : `http://${v}`).hostname;
  } catch {
    return null;
  }
};
function fromLocalPage(req) {
  if (!LOCAL_NAMES.has(hostOf(req.headers.host || ''))) return false;
  const origin = req.headers.origin;
  return origin === undefined || LOCAL_NAMES.has(hostOf(origin));
}

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'cross-origin-opener-policy': 'same-origin',
};

function send(res, type, data, json = JSON.stringify(data)) {
  res.write(`event: ${type}\ndata: ${json}\n\n`);
}

// Every message also goes into a short backlog, numbered, for browsers that poll instead of streaming
// (GET /api/poll?after=N). Cloudflare quick tunnels hold streamed responses back, so those links poll.
let seq = 0;
const BOOT = randomUUID(); // tells polling browsers the server restarted, so they reload instead of skipping
const backlog = [];
const POLL_MAX_BEHIND = 600;
const BACKLOG_MS = 5 * 60_000;
const BACKLOG_MAX = 5000;

// Each message is serialised once, however many browsers stream or poll it.
bus.on('sse', ({ type, data }) => {
  const at = Date.now();
  const json = JSON.stringify(data);
  backlog.push({ seq: ++seq, at, json: `{"seq":${seq},"type":${JSON.stringify(type)},"data":${json}}` });
  while (backlog.length > BACKLOG_MAX || backlog[0].at < at - BACKLOG_MS) backlog.shift();
  for (const res of clients) send(res, type, data, json);
});

/** Answer to GET /api/poll, as a JSON string: { seq, boot, messages } or { reset: true, seq, boot }. */
function pollSince(after, boot) {
  const oldest = backlog.length ? backlog[0].seq : seq + 1;
  // Another boot id means the server restarted; a gap or a long way behind means the browser was away.
  // Either way it reloads the full state, which is smaller than replaying a long backlog.
  if (boot !== BOOT || !Number.isInteger(after) || after < 0 || after > seq || after < oldest - 1 || seq - after > POLL_MAX_BEHIND) return JSON.stringify({ reset: true, seq, boot: BOOT });
  // Sequence numbers in the backlog have no gaps, so the new messages start at a known index.
  const fresh = backlog.slice(after - oldest + 1).map((m) => m.json);
  return `{"seq":${seq},"boot":${JSON.stringify(BOOT)},"messages":[${fresh.join(',')}]}`;
}

const TRANSPORT = process.env.MONKING_TRANSPORT; // 'sse' | 'poll' to force one
function transportFor(req) {
  if (TRANSPORT === 'sse' || TRANSPORT === 'poll') return TRANSPORT;
  return /\.trycloudflare\.com(:\d+)?$/i.test(req.headers.host || '') ? 'poll' : 'sse';
}

setInterval(() => {
  for (const res of clients) send(res, 'ping', Date.now());
}, 15_000).unref();

function json(res, code, body) {
  const s = typeof body === 'string' ? body : JSON.stringify(body); // a string is already JSON
  res.writeHead(code, { ...SECURITY_HEADERS, 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(s);
}

async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > 64 * 1024) throw new Error('body too large');
    chunks.push(c);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.json': 'application/json' };

async function serveStatic(res, pathname) {
  let p;
  try {
    p = decodeURIComponent(pathname);
  } catch {
    return json(res, 400, { error: 'bad path' });
  }
  if (p.includes(String.fromCharCode(0))) return json(res, 400, { error: 'bad path' });
  if (p === '/') p = '/index.html';
  const file = normalize(join(DIST, p));
  if (!file.startsWith(DIST + sep)) return json(res, 403, { error: 'forbidden' });
  try {
    const st = await stat(file);
    if (!st.isFile()) throw new Error('not a file');
    // Built assets have content hashes in their names, so they can be cached for good; index.html must not be.
    const cache = p.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
    res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': MIME[extname(file)] || 'application/octet-stream', 'cache-control': cache });
    res.end(await readFile(file));
  } catch {
    try {
      res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': MIME['.html'], 'cache-control': 'no-cache' });
      res.end(await readFile(join(DIST, 'index.html')));
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('Website not built yet. Run "npm run dev" for development or "npm run build" then "npm start".');
    }
  }
}

// `demo` tells the page whether it may show the demo buttons: only on this computer, since demo tokens go
// into everyone's feed.
function state(req) {
  return { ...snapshot(), seq, boot: BOOT, transport: transportFor(req), launchpads: LAUNCHPADS, demo: !isPublic(req), demoStream: streamOn() };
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
    if (path === '/api/stream') {
      if (clients.size >= MAX_STREAMS) return json(res, 503, { error: 'too many viewers right now, try again in a minute' });
      res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
      send(res, 'state', state(req));
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (path === '/api/state' && req.method === 'GET') return json(res, 200, state(req));
    if (path === '/api/poll' && req.method === 'GET') return json(res, 200, pollSince(Number(url.searchParams.get('after')), url.searchParams.get('boot')));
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
      const { action } = await readBody(req);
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
    return await serveStatic(res, path);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) return json(res, 500, { error: 'server error' });
    res.end();
  }
});

// A stray failed promise must not take the server down: a restart costs a full chain backfill.
process.on('unhandledRejection', (e) => console.error('[unhandled]', e));

server.listen(PORT, HOST, () => {
  console.log(`Zero2Hero server on http://${HOST}:${PORT}`);
  startSources().catch((e) => console.error('sources failed to start', e));
});
