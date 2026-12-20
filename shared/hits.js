// Pinned-hit rules, shared by the server (its own settings, for the Telegram bot later) and each browser
// (the visitor's own filters). Pure: no I/O.
import { evaluate, tierFor, S_TIER } from './filters.js';

/**
 * Re-check one token and return its next hit record.
 * `prev` is the token's current hit (or undefined). Returns { hit, changed, alert }:
 *   hit      the record to keep (undefined if the token never hit)
 *   changed  true when something a viewer would notice moved (save / re-render)
 *   alert    'hit' for a new pin, 'hit_upgrade' when it climbs a tier or beats its dismissal, else null
 */
export function nextHit(prev, token, settings, now = Date.now()) {
  const r = evaluate(token, settings, now);
  const tier = tierFor(r.score, settings.alerts.sTierAt);
  const reasons = { checks: r.checks, signals: r.signals, parts: r.parts };

  if (r.hit) {
    if (!prev) {
      const hit = { token: token.address, kind: r.kind, score: r.score, peakScore: r.score, tier, reasons, firstHitAt: now, lastHitAt: now, live: true, acked: false, dismissed: false };
      return { hit, changed: true, alert: 'hit' };
    }
    const h = { ...prev, kind: r.kind, score: r.score, tier, reasons, lastHitAt: now, live: true, peakScore: Math.max(prev.peakScore ?? 0, r.score) };
    let alert = null;
    if (prev.dismissed) {
      // A dismissed token comes back only if it gets much stronger.
      if (r.score >= (prev.dismissedScore ?? 0) + 25 || (tier === S_TIER && (prev.dismissedTier ?? 0) < S_TIER)) {
        h.dismissed = false;
        h.acked = false;
        alert = 'hit_upgrade';
      }
    } else if (tier > prev.tier) {
      h.acked = false; // climbing a tier makes it blink again even if you marked it seen
      alert = 'hit_upgrade';
    }
    const moved = prev.score !== r.score || prev.kind !== r.kind || !prev.live;
    const changed = moved || alert !== null || JSON.stringify(prev.reasons?.signals) !== JSON.stringify(r.signals);
    return { hit: h, changed, alert };
  }

  if (prev && (prev.live || prev.score !== r.score)) {
    // Stays pinned (frozen) but marked as no longer matching.
    return { hit: { ...prev, live: false, score: r.score, tier, reasons }, changed: true, alert: null };
  }
  return { hit: prev, changed: false, alert: null };
}

export const markSeen = (h) => ({ ...h, acked: true });
export const markDismissed = (h) => ({ ...h, dismissed: true, acked: true, dismissedScore: h.score, dismissedTier: h.tier });

const isRec = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
// the page reads reasons.checks / signals / parts as lists of records
function cleanReasons(r) {
  if (!isRec(r)) return undefined;
  const list = (v) => (Array.isArray(v) ? v.filter(isRec) : []);
  return { checks: list(r.checks), signals: list(r.signals), parts: list(r.parts) };
}

/**
 * Hit records read back from storage (a browser's localStorage), which may be corrupt, edited by hand or
 * written by an older version. Keeps only well-formed records, keyed by their own token address; anything
 * else is dropped instead of crashing the page on every load.
 */
export function sanitizeHits(stored, max = 500) {
  const out = new Map();
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return out;
  for (const [key, h] of Object.entries(stored)) {
    if (out.size >= max) break;
    if (!h || typeof h !== 'object' || Array.isArray(h) || h.token !== key || !/^0x[0-9a-f]{40}$/i.test(key)) continue;
    const num = (v, d) => (Number.isFinite(v) ? v : d);
    // numbers the page sorts and compares by; the next re-check recomputes score and tier anyway
    out.set(key, { ...h, score: num(h.score, 0), tier: num(h.tier, 1), firstHitAt: num(h.firstHitAt, 0), reasons: cleanReasons(h.reasons), acked: !!h.acked, dismissed: !!h.dismissed, live: !!h.live });
  }
  return out;
}
