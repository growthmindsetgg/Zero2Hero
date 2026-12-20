// Request guards for the HTTP server, kept apart from index.js so they can be tested without starting it.
import { join, normalize, sep } from 'node:path';

// A request is public unless it comes straight from this computer. Anything relayed by a proxy or tunnel
// (Cloudflare adds cf-connecting-ip / cf-ray) counts as public even though it arrives on 127.0.0.1.
// Public visitors can read everything but change nothing on the server: their filters live in their browser.
//
// This is a deny-list: it relies on the relay adding one of these headers. cloudflared always does. A
// different reverse proxy in front of this server must add X-Forwarded-For (or Forwarded / X-Real-IP), or
// its visitors would count as local. See docs/AUDIT.md.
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
export function fromLocalPage(req) {
  if (!LOCAL_NAMES.has(hostOf(req.headers.host || ''))) return false;
  const origin = req.headers.origin;
  return origin === undefined || LOCAL_NAMES.has(hostOf(origin));
}

/**
 * Who is asking, for per-visitor limits. Through a tunnel every request arrives from the tunnel's own address
 * (127.0.0.1 with `npm run public`, the cloudflared container's private address with docker-compose), so the
 * visitor's address is Cloudflare's cf-connecting-ip. It is only trusted from loopback or a private network
 * address, where the tunnel runs; a request from a public address is counted by its own socket address,
 * whatever headers it sends. (This only decides per-visitor limits, never what a request may change.)
 */
const PRIVATE = /^(?:::ffff:)?(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)|^(?:::1$|f[cd][0-9a-f]{2}:)/i;
export function clientIp(req) {
  const remote = req.socket.remoteAddress || '?';
  if (!PRIVATE.test(remote)) return remote;
  const cf = req.headers['cf-connecting-ip'];
  return typeof cf === 'string' && cf.length <= 64 ? cf : remote;
}

/**
 * Map a URL path to a file inside `root`, or null when it is malformed or points outside (path traversal:
 * "..", encoded "%2e%2e", backslashes on Windows, NUL bytes).
 */
export function staticPath(root, pathname) {
  let p;
  try {
    p = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (p.includes('\0')) return null;
  if (p === '/') p = '/index.html';
  const file = normalize(join(root, p));
  return file.startsWith(root + sep) ? file : null;
}

// Content Security Policy for the page. React escapes text, and every link and image URL is checked to be
// https (bits.jsx), but this is the backstop: no inline or third-party scripts, no plugins, no framing, and
// the page can only talk to this server. Images may come from any https host (token logos live on many).
// Inline style attributes are allowed because the UI sets CSS variables with them (style={{ '--h': … }}).
export const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' https: data: blob:",
  "media-src 'self' blob: data:",
  // DexScreener (token search, wishlist prices), the Monad RPC (watched wallets) and the cloud feed (trackers).
  "connect-src 'self' https://api.dexscreener.com https://api.geckoterminal.com https://rpc.monad.xyz https://zero2hero-monad.vercel.app",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'none'",
].join('; ');
