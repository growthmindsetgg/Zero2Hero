// Each visitor's own filters, pinned hits and dismissals, kept in their browser (localStorage).
// The server streams every token to everyone; this checks them against this visitor's filters with the same
// rules the server uses (shared/hits.js), so a public visitor can never change anyone else's radar.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_SETTINGS, applySettings } from '../../../shared/settings.js';
import { nextHit, markSeen, markDismissed, sanitizeHits } from '../../../shared/hits.js';

const SETTINGS_KEY = 'monking.settings.v1';
const HITS_KEY = 'monking.hits.v1';
const FORGET_AFTER_MS = 7 * 24 * 3600_000; // pins of tokens the server stopped sending are forgotten after a week
const MAX_HITS = 500;
const RECHECK_MS = 30_000; // age-based signals change with time alone
const RECHECK_WINDOW_MS = 3 * 3600_000;

function read(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v ? JSON.parse(v) : fallback;
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage full or blocked (private mode): the radar still works for this visit
  }
}

const loadSettings = () => applySettings(DEFAULT_SETTINGS, read(SETTINGS_KEY, {}));

/** This visitor's filters. `save` takes a full or partial settings object. */
export function useLocalSettings() {
  const [settings, setSettings] = useState(loadSettings);

  const save = useCallback((patch) => {
    setSettings((cur) => {
      const next = applySettings(cur, patch);
      write(SETTINGS_KEY, next);
      return next;
    });
  }, []);

  const reset = useCallback(() => {
    const next = structuredClone(DEFAULT_SETTINGS);
    write(SETTINGS_KEY, next);
    setSettings(next);
  }, []);

  // Keep several open tabs in step.
  useEffect(() => {
    const onStorage = (e) => e.key === SETTINGS_KEY && setSettings(loadSettings());
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  return { settings, save, reset };
}

// Stored hits can be corrupt (hand-edited, an older version, a half-written value): bad records are dropped.
const loadHits = () => sanitizeHits(read(HITS_KEY, {}), MAX_HITS);

/**
 * Pinned hits for this visitor. Re-checks a token whenever the server sends a new version of it, every token
 * when the filters change, and young tokens every 30 s. `onAlert({ kind: 'hit' | 'hit_upgrade', hit })` fires
 * for new pins, except on the first load, after a filter change and while the server is catching up.
 */
export function useLocalHits({ tokens, stateSeq, warming, settings, clockSkew, onAlert }) {
  const hitsRef = useRef(null);
  if (hitsRef.current === null) hitsRef.current = loadHits();
  const [version, setVersion] = useState(0);

  const live = useRef({});
  live.current = { tokens, warming, settings, clockSkew, onAlert };
  const seen = useRef({ tokens: null, settings: null, seq: 0 });
  const saveTimer = useRef(null);

  const flush = useCallback(() => {
    clearTimeout(saveTimer.current);
    saveTimer.current = null;
    write(HITS_KEY, Object.fromEntries(hitsRef.current));
  }, []);

  const changed = useCallback(() => {
    setVersion((v) => v + 1);
    if (!saveTimer.current) saveTimer.current = setTimeout(flush, 1000);
  }, [flush]);

  const check = useCallback(
    (list, quiet) => {
      const { settings: s, clockSkew: skew } = live.current;
      const now = Date.now() + skew;
      const alerts = [];
      let any = false;
      for (const t of list) {
        const prev = hitsRef.current.get(t.address);
        const r = nextHit(prev, t, s, now);
        if (!r.hit) continue;
        hitsRef.current.set(t.address, r.hit);
        if (r.changed) any = true;
        if (r.alert && !r.hit.dismissed && !quiet) alerts.push({ kind: r.alert, hit: r.hit });
      }
      if (any) changed();
      for (const a of alerts) live.current.onAlert?.(a);
    },
    [changed],
  );

  // Forget old pins once the first full token list has arrived.
  useEffect(() => {
    if (stateSeq !== 1) return;
    const now = Date.now();
    const keep = [...hitsRef.current.values()]
      .filter((h) => tokens[h.token] || now - (h.lastHitAt ?? h.firstHitAt ?? 0) < FORGET_AFTER_MS)
      .sort((a, b) => (b.lastHitAt ?? 0) - (a.lastHitAt ?? 0))
      .slice(0, MAX_HITS);
    if (keep.length !== hitsRef.current.size) {
      hitsRef.current = new Map(keep.map((h) => [h.token, h]));
      changed();
    }
  }, [stateSeq]); // eslint-disable-line react-hooks/exhaustive-deps

  // Re-check what changed.
  useEffect(() => {
    if (!stateSeq) return;
    const prev = seen.current;
    const firstLoad = prev.seq === 0;
    const all = firstLoad || prev.seq !== stateSeq || prev.settings !== settings || !prev.tokens;
    const quiet = firstLoad || (prev.settings !== null && prev.settings !== settings) || warming;
    let list;
    if (all) list = Object.values(tokens);
    else {
      list = [];
      for (const a in tokens) if (tokens[a] !== prev.tokens[a]) list.push(tokens[a]);
    }
    seen.current = { tokens, settings, seq: stateSeq };
    if (list.length) check(list, quiet);
  }, [tokens, stateSeq, settings, warming, check]);

  // Age-based signals (fast curve, fast graduation, young-token filter) need re-checks without new data.
  useEffect(() => {
    const id = setInterval(() => {
      const { tokens: all, warming: w } = live.current;
      const cutoff = Date.now() - RECHECK_WINDOW_MS;
      check(Object.values(all).filter((t) => t.createdAt >= cutoff || hitsRef.current.has(t.address)), w);
    }, RECHECK_MS);
    return () => clearInterval(id);
  }, [check]);

  // Save before the page goes away, and follow other open tabs.
  useEffect(() => {
    const onHide = () => saveTimer.current && flush();
    const onStorage = (e) => {
      if (e.key !== HITS_KEY) return;
      hitsRef.current = loadHits();
      setVersion((v) => v + 1);
    };
    window.addEventListener('pagehide', onHide);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('pagehide', onHide);
      window.removeEventListener('storage', onStorage);
      onHide();
    };
  }, [flush]);

  const update = useCallback(
    (addrs, fn) => {
      let any = false;
      for (const a of addrs) {
        const h = hitsRef.current.get(a);
        if (!h) continue;
        hitsRef.current.set(a, fn(h));
        any = true;
      }
      if (any) changed();
    },
    [changed],
  );

  const actions = useMemo(
    () => ({
      ack: (addr) => update([addr], markSeen),
      ackAll: (addrs) => update(addrs, markSeen),
      dismiss: (addr) => update([addr], markDismissed),
      clearDismissed: () => {
        let any = false;
        for (const [a, h] of hitsRef.current) if (h.dismissed) {
          hitsRef.current.delete(a);
          any = true;
        }
        if (any) changed();
      },
    }),
    [update, changed],
  );

  const hits = useMemo(() => Object.fromEntries(hitsRef.current), [version]); // eslint-disable-line react-hooks/exhaustive-deps
  return { hits, actions };
}
