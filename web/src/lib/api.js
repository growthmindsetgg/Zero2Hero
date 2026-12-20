import { useEffect, useReducer, useRef } from 'react';
import { isSpam } from '../../../shared/spam.js';
import { getCloud } from './cloud.js';

const initial = {
  connected: false,
  loaded: false,
  stateSeq: 0, // bumps on every full state load (first connect and each reconnect)
  tokens: {}, // address -> token
  order: [], // addresses, newest first
  events: [],
  launchpads: {},
  status: {},
  warming: false, // server is catching up on chain history: no popups
  demo: false, // demo buttons allowed (only when viewing from the server's own computer)
  demoStream: false,
  clockSkew: 0,
  top: { updatedAt: 0, memes: [], tokens24: [], tokens7d: [], mcap: [], bigBuys: [] }, // chain-wide leaderboards
  alerts: [], // dev buys / sells / transfers (from the server)
  cloud: false, // the Zero2Hero server is unreachable: showing the cloud feed instead
};

const MAX_TOKENS = 1500;

/** Insert `addr` into `order` (newest first) by its token's createdAt. */
function insertByAge(order, tokens, addr) {
  const at = tokens[addr].createdAt ?? 0;
  let lo = 0;
  let hi = order.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((tokens[order[mid]]?.createdAt ?? 0) > at) lo = mid + 1;
    else hi = mid;
  }
  order.splice(lo, 0, addr);
}

/** Keep at most MAX_TOKENS, dropping the oldest copy-paste / bot-farm tokens first, then the oldest. */
function trim(order, tokens) {
  let over = order.length - MAX_TOKENS;
  if (over <= 0) return order;
  const drop = new Set();
  for (let i = order.length - 1; i >= 0 && drop.size < over; i--) if (isSpam(tokens[order[i]] ?? {})) drop.add(order[i]);
  over -= drop.size;
  for (let i = order.length - 1; i >= 0 && over > 0; i--) if (!drop.has(order[i])) {
    drop.add(order[i]);
    over--;
  }
  for (const a of drop) delete tokens[a];
  return order.filter((a) => !drop.has(a));
}

function reducer(s, a) {
  switch (a.type) {
    case 'connected':
      return { ...s, connected: a.value };
    case 'state': {
      const tokens = {};
      for (const t of a.data.tokens) tokens[t.address] = t;
      const order = a.data.tokens.slice().sort((x, y) => y.createdAt - x.createdAt).map((t) => t.address);
      return {
        ...s,
        loaded: true,
        stateSeq: s.stateSeq + 1,
        tokens,
        order,
        events: a.data.events,
        launchpads: a.data.launchpads,
        status: a.data.status,
        warming: !!a.data.warming,
        demo: !!a.data.demo,
        demoStream: a.data.demoStream,
        top: a.data.top ?? s.top,
        alerts: a.data.alerts ?? [],
        cloud: false,
        clockSkew: a.data.serverTime - Date.now(),
      };
    }
    case 'launch': {
      if (s.tokens[a.data.address]) return s;
      const tokens = { ...s.tokens, [a.data.address]: a.data };
      const order = s.order.slice();
      insertByAge(order, tokens, a.data.address);
      return { ...s, tokens, order: trim(order, tokens) };
    }
    case 'tokens': {
      const tokens = { ...s.tokens };
      let order = null;
      for (const t of a.data) {
        // A token that wasn't in the snapshot (an older one whose price just moved) goes where its age puts
        // it, not to the top of the feed.
        if (!tokens[t.address]) {
          tokens[t.address] = t;
          insertByAge((order ??= s.order.slice()), tokens, t.address);
        } else tokens[t.address] = t;
      }
      return { ...s, tokens, order: order ? trim(order, tokens) : s.order };
    }
    case 'event':
      return { ...s, events: [a.data, ...s.events].slice(0, 120) };
    case 'warming':
      return { ...s, warming: !!a.data };
    case 'status':
      return { ...s, status: a.data };
    case 'launchpads':
      return { ...s, launchpads: a.data };
    case 'demo':
      return { ...s, demoStream: a.data.stream };
    case 'top':
      return { ...s, top: a.data };
    case 'alert':
      return s.alerts.some((x) => x.id === a.data.id) ? s : { ...s, alerts: [a.data, ...s.alerts].slice(0, 40) };
    case 'cloud':
      // Server offline: leaderboards from the cloud feed; the launch radar keeps whatever it last had.
      return { ...s, loaded: true, cloud: true, top: a.data.top ?? s.top, status: { cloud: { ok: true, detail: 'server offline, cloud data' } } };
    default:
      return s;
  }
}

/** Live connection to the server. `onEvent` receives lifecycle events (graduated, migrated, DEX paid) for popups. */
export function useLive(onEvent) {
  const [state, dispatch] = useReducer(reducer, initial);
  const eventRef = useRef(onEvent);
  eventRef.current = onEvent;
  const readyRef = useRef(false);

  useEffect(() => {
    let stopped = false;
    let es;
    let timer;
    let watchdog;

    const handlers = {
      state: (data) => {
        dispatch({ type: 'state', data });
        readyRef.current = true;
      },
      event: (ev) => {
        dispatch({ type: 'event', data: ev });
        if (readyRef.current && !ev.silent) eventRef.current?.(ev);
      },
    };
    for (const t of ['launch', 'tokens', 'status', 'warming', 'demo', 'launchpads', 'top']) handlers[t] = (data) => dispatch({ type: t, data });
    // A single big buy on a top meme: a popup and a beep (no stored event, it is listed in the top memes).
    handlers.bigbuy = (b) => {
      if (readyRef.current) eventRef.current?.({ ...b, type: 'big_buy' });
    };
    // Dev bought / sold / sent tokens: listed in the alerts bar, and a popup.
    handlers.alert = (a) => {
      dispatch({ type: 'alert', data: a });
      if (readyRef.current) eventRef.current?.({ ...a, type: a.kind });
    };

    // Cloud mode: after a few failed tries to reach the server (it's off), show the cloud feed, refreshed every
    // 2 minutes, while still trying the server every 15 s. Only on the Vercel site (it has /config.json).
    let fails = 0;
    let cloudTimer = null;
    const cloud = async () => {
      try {
        const feed = await getCloud('/api/cloud/feed');
        if (!stopped && fails >= CLOUD_AFTER) dispatch({ type: 'cloud', data: feed });
      } catch {
        /* the cloud feed is busy too: try again next round */
      }
    };
    const serverDown = () => {
      fails++;
      if (fails >= CLOUD_AFTER && hasConfig && !cloudTimer) {
        cloud();
        cloudTimer = setInterval(cloud, 120_000);
      }
    };
    const serverUp = () => {
      fails = 0;
      clearInterval(cloudTimer);
      cloudTimer = null;
    };
    const handle = (type, data) => handlers[type]?.(data);
    const later = (fn, ms) => {
      clearTimeout(timer);
      if (!stopped) timer = setTimeout(fn, ms);
    };

    // Server-Sent Events: instant. The server pings every 15 s; if the stream goes quiet (a proxy kept a dead
    // socket open), reconnect.
    const kick = () => {
      clearTimeout(watchdog);
      watchdog = setTimeout(() => {
        dispatch({ type: 'connected', value: false });
        es?.close();
        stream();
      }, 40_000);
    };
    const stream = () => {
      es = new EventSource(base + '/api/stream');
      kick();
      es.addEventListener('ping', kick);
      es.onopen = () => dispatch({ type: 'connected', value: true });
      es.onerror = () => {
        dispatch({ type: 'connected', value: false });
        es.close();
        clearTimeout(watchdog);
        later(start, 2000);
      };
      for (const type of Object.keys(handlers))
        es.addEventListener(type, (e) => {
          kick();
          handle(type, JSON.parse(e.data));
        });
    };

    // Polling: for links that hold streamed responses back (Cloudflare quick tunnels). Asks for everything
    // the server sent since the last answer, every couple of seconds.
    let pollFails = 0;
    const poll = (after, boot) => async () => {
      try {
        const r = await get(`/api/poll?after=${after}&boot=${encodeURIComponent(boot)}`);
        pollFails = 0;
        if (r.reset) return later(start, 0); // missed too much, or the server restarted: reload everything
        for (const m of r.messages) handle(m.type, m.data);
        dispatch({ type: 'connected', value: true });
        later(poll(r.seq, boot), document.hidden ? POLL_HIDDEN_MS : POLL_MS);
      } catch {
        dispatch({ type: 'connected', value: false });
        // a few misses in a row: the server may be gone, start over (which falls back to the cloud feed)
        if (++pollFails >= 5) {
          pollFails = 0;
          return later(start, 0);
        }
        later(poll(after, boot), 3000);
      }
    };

    // The first answer says which way this link should get updates.
    const start = async () => {
      try {
        const st = await get('/api/state');
        if (stopped) return;
        serverUp();
        if (st.transport === 'poll') {
          handle('state', st);
          dispatch({ type: 'connected', value: true });
          later(poll(st.seq, st.boot), POLL_MS);
        } else stream();
      } catch {
        dispatch({ type: 'connected', value: false });
        serverDown();
        later(start, fails >= CLOUD_AFTER ? 15_000 : 2000);
      }
    };
    start();

    return () => {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(watchdog);
      clearInterval(cloudTimer);
      es?.close();
    };
  }, []);

  return state;
}

const POLL_MS = 2000;
const CLOUD_AFTER = 3; // failed tries to reach the server before the cloud feed takes over
const POLL_HIDDEN_MS = 5000;

// Where the live data comes from. Normally the server that served this page (''). The Vercel copy of the site
// ships a /config.json with two ways in: `direct` (the data server's own address, fastest) and `api` (the Vercel
// site itself, which forwards /api/* to the data server, for networks that block the data server's address).
// Direct first; every 3 failures in a row switch to the other way and read the file again, in case it moved.
let base = '';
let hasConfig = false; // this is the Vercel copy of the site (it has a cloud feed to fall back on)
let failures = 0;
let viaProxy = false;
const origin = (u) => (typeof u === 'string' && /^https:\/\/[^/\s]+$/.test(u.replace(/\/+$/, '')) ? u.replace(/\/+$/, '') : '');
async function resolveBase() {
  try {
    const r = await fetch('/config.json', { cache: 'no-store' });
    if (!r.ok) return;
    const { api, direct } = await r.json();
    hasConfig = true;
    const d = origin(direct);
    const a = api ? location.origin : ''; // the Vercel site forwards /api/*, on any of its addresses
    base = (viaProxy ? a : d) || a || d || base;
  } catch {
    /* served by the data server itself: keep '' */
  }
}
const ready = resolveBase();
async function noteFailure() {
  if (++failures % 3 === 0) {
    viaProxy = !viaProxy;
    await resolveBase();
  }
}

async function get(path) {
  await ready;
  let r;
  try {
    // A time limit, so a network that silently drops the tunnel's traffic counts as a failure (and switches route).
    r = await fetch(base + path, { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
  } catch (e) {
    await noteFailure();
    throw e;
  }
  if (!r.ok) await noteFailure();
  else failures = 0;
  if (!r.ok) throw new Error(r.statusText);
  return r.json();
}

async function call(method, path, body) {
  await ready;
  const r = await fetch(base + path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
  return r.json();
}

// Filters, pinned hits and dismissals live in the visitor's browser (lib/local.js). The only server write
// left is the demo, which the server allows from its own computer only.
export const api = {
  simulate: (action) => call('POST', '/api/simulate', { action }),
};
