import { useEffect, useReducer, useRef } from 'react';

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
};

const MAX_TOKENS = 1500;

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
        clockSkew: a.data.serverTime - Date.now(),
      };
    }
    case 'launch': {
      if (s.tokens[a.data.address]) return s;
      const order = [a.data.address, ...s.order];
      const tokens = { ...s.tokens, [a.data.address]: a.data };
      if (order.length > MAX_TOKENS) {
        for (const addr of order.splice(MAX_TOKENS)) delete tokens[addr];
      }
      return { ...s, tokens, order };
    }
    case 'tokens': {
      const tokens = { ...s.tokens };
      let order = s.order;
      for (const t of a.data) {
        if (!tokens[t.address]) order = [t.address, ...order];
        tokens[t.address] = t;
      }
      return { ...s, tokens, order };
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
    for (const t of ['launch', 'tokens', 'status', 'warming', 'demo', 'launchpads']) handlers[t] = (data) => dispatch({ type: t, data });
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
      es = new EventSource('/api/stream');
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
    const poll = (after, boot) => async () => {
      try {
        const r = await get(`/api/poll?after=${after}&boot=${encodeURIComponent(boot)}`);
        if (r.reset) return later(start, 0); // missed too much, or the server restarted: reload everything
        for (const m of r.messages) handle(m.type, m.data);
        dispatch({ type: 'connected', value: true });
        later(poll(r.seq, boot), document.hidden ? POLL_HIDDEN_MS : POLL_MS);
      } catch {
        dispatch({ type: 'connected', value: false });
        later(poll(after, boot), 3000);
      }
    };

    // The first answer says which way this link should get updates.
    const start = async () => {
      try {
        const st = await get('/api/state');
        if (stopped) return;
        if (st.transport === 'poll') {
          handle('state', st);
          dispatch({ type: 'connected', value: true });
          later(poll(st.seq, st.boot), POLL_MS);
        } else stream();
      } catch {
        dispatch({ type: 'connected', value: false });
        later(start, 2000);
      }
    };
    start();

    return () => {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(watchdog);
      es?.close();
    };
  }, []);

  return state;
}

const POLL_MS = 2000;
const POLL_HIDDEN_MS = 5000;

async function get(path) {
  const r = await fetch(path, { cache: 'no-store' });
  if (!r.ok) throw new Error(r.statusText);
  return r.json();
}

async function call(method, path, body) {
  const r = await fetch(path, {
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
