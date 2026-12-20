import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLive } from './lib/api.js';
import { useLocalHits, useLocalSettings } from './lib/local.js';
import { chime, setSound, playSTier, stopShow } from './lib/sound.js';
import { STierCelebration } from './components/STierCelebration.jsx';
import { S_TIER, TIER, tierLetter } from '../../shared/filters.js';
import { setClockSkew } from './lib/clock.js';
import { HitDeck } from './components/HitDeck.jsx';
import { Feed } from './components/Feed.jsx';
import { Toasts } from './components/Toasts.jsx';
import { SettingsDrawer } from './components/SettingsDrawer.jsx';
import { num, usd } from './lib/format.js';
import { TopMemes } from './components/TopMemes.jsx';
import { Logo, Mark } from './components/Logo.jsx';
import { useCloud } from './lib/cloud.js';
import { useBuzzCandles } from './lib/candles.js';
import { SearchBar } from './components/SearchBar.jsx';
import { WishlistBar } from './components/WishlistBar.jsx';
import { AlertsBar } from './components/AlertsBar.jsx';
import { DiscoBar, DiscoGlow, HOT_USD } from './components/DiscoBar.jsx';
import { Trackers } from './components/Trackers.jsx';
import { short } from './lib/format.js';

let toastSeq = 0;


const DEV_DETAIL = {
  dev_buy: (ev) => `Dev bought${ev.usd ? ` ${usd(ev.usd)}` : ''}`,
  dev_sell: (ev) => `Dev sold${ev.usd ? ` ${usd(ev.usd)}` : ''}`,
  dev_transfer: (ev) => `Dev sent tokens to ${short(ev.to)}${ev.usd ? ` (${usd(ev.usd)})` : ''}`,
};
const BIG_FRESH_MS = 15 * 60_000; // a whale buy younger than this can set off the glow

function SourceStatus({ status, connected, cloud }) {
  if (cloud)
    return (
      <span className="live live-warn" title="The Zero2Hero server (the live launch radar) is offline. Leaderboards, alerts, hot tokens and trackers keep running from the cloud.">
        <span className="dot" aria-hidden="true" />
        Cloud mode
      </span>
    );
  const entries = Object.entries(status);
  const bad = entries.filter(([, s]) => !s.ok);
  const chain = status.chain;
  let label = 'Connecting';
  let cls = 'warn';
  if (connected) {
    if (!entries.length) {
      label = 'Live feed not started';
      cls = 'warn';
    } else if (bad.length) {
      label = `${bad.map(([k]) => k).join(', ')} having trouble`;
      cls = 'bad';
    } else {
      label = chain?.detail ? `Live, ${chain.detail}` : 'Live';
      cls = 'ok';
    }
  }
  return (
    <span className={`live live-${cls}`} title={entries.map(([k, s]) => `${k}: ${s.ok ? 'ok' : 'error'}${s.detail ? ` (${s.detail})` : ''}`).join('\n') || 'No data sources reporting yet'}>
      <span className="dot" aria-hidden="true" />
      {label}
    </span>
  );
}

/** Neon page-edge glow while an S-tier hit is waiting to be seen. */
function STierAmbient({ on }) {
  if (!on) return null;
  return (
    <div className="ambient" aria-hidden="true">
      <span className="edge" />
    </div>
  );
}

export default function App() {
  const [toasts, setToasts] = useState([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [celebration, setCelebration] = useState(null);
  const { settings, save: saveSettings, reset: resetSettings } = useLocalSettings();
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const tokensRef = useRef({});

  const pushToast = useCallback((t) => {
    setToasts((list) => [{ id: ++toastSeq, ...t }, ...list].slice(0, 4));
  }, []);

  // Graduated / migrated / DEX paid, from the server.
  const onEvent = useCallback(
    (ev) => {
      if (ev.type === 'big_buy') {
        const token = { address: ev.token, name: ev.name, symbol: ev.symbol, image: ev.image };
        pushToast({ variant: 'big_buy', address: ev.token, token, name: ev.name, symbol: ev.symbol, detail: `${usd(ev.usd)} bought in one go`, ttl: 16000 });
        chime('big_buy');
        return;
      }
      if (DEV_DETAIL[ev.type]) {
        const token = tokensRef.current[ev.token] ?? { address: ev.token, name: ev.name, symbol: ev.symbol, image: ev.image };
        pushToast({ variant: ev.type, address: ev.token, token, name: ev.name, symbol: ev.symbol, detail: DEV_DETAIL[ev.type](ev), ttl: 14000 });
        chime('big_buy');
        return;
      }
      if (ev.type === 'launch' || !settingsRef.current.alerts.popups[ev.type]) return;
      const token = tokensRef.current[ev.token];
      const detail = ev.type === 'migrated' && ev.dex ? `to ${ev.dex}` : ev.type === 'dex_paid' && ev.kind ? ev.kind : null;
      pushToast({ variant: ev.type, address: ev.token, token, name: ev.name, symbol: ev.symbol, launchpad: ev.launchpad, detail, ttl: 14000 });
      chime(ev.type);
    },
    [pushToast],
  );

  // A token cleared this visitor's filters, or climbed a tier.
  const onHit = useCallback(
    ({ kind, hit: h }) => {
      const token = tokensRef.current[h.token];
      const sTier = h.tier === S_TIER;
      const variant = sTier ? 's_tier' : kind === 'hit_upgrade' ? 'hit_upgrade' : h.kind === 'smart' ? 'smart' : 'hit';
      pushToast({ variant, address: h.token, token, pinned: true, detail: `${tierLetter(h.tier)} tier, score ${h.score}`, ttl: sTier ? 25000 : 14000 });
      if (sTier) {
        // S tier: loud siren, hype music and the full-screen 3D celebration
        const seconds = playSTier();
        setCelebration({ token, score: h.score, seconds, at: Date.now() });
      } else {
        chime(h.tier === TIER.A ? 'hot' : 'hit');
      }
    },
    [pushToast],
  );

  const live = useLive(onEvent);
  tokensRef.current = live.tokens;
  // The cloud feed runs whether or not the server is up: hot tokens, whales, activity leaders, 7-day list.
  const feed = useCloud('/api/cloud/feed', 120_000);
  const buzz = useBuzzCandles(useCloud('/api/cloud/buzz', 30 * 60_000));
  const [glowAt, setGlowAt] = useState(0);
  const glow = useCallback(() => setGlowAt(Date.now()), []);
  const top = useMemo(() => {
    // Until the server's own leaderboards are in (a few minutes after it restarts), use the cloud feed's.
    const t = live.top.updatedAt || !feed?.top ? live.top : feed.top;
    // The server's 7-day list is empty for a few minutes after it restarts (and absent in cloud mode).
    return !t.tokens7d?.length && buzz?.tokens7d?.length ? { ...t, tokens7d: buzz.tokens7d } : t;
  }, [live.top, feed, buzz]);
  const bigBuys = useMemo(() => {
    const m = new Map();
    for (const b of [...(live.top.bigBuys ?? []), ...(feed?.top?.bigBuys ?? [])]) if (!m.has(b.id)) m.set(b.id, b);
    return [...m.values()].sort((a, b) => b.ts - a.ts);
  }, [live.top, feed]);
  const alerts = useMemo(() => {
    const whale = bigBuys.map((b) => ({ ...b, kind: 'whale' }));
    const hot = (feed?.hot ?? []).filter((h) => h.vol1h >= HOT_USD).map((h) => ({ ...h, id: `hot:${h.address}`, kind: 'hot', token: h.address, ts: feed.updatedAt }));
    return [...live.alerts, ...whale, ...hot].sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0));
  }, [live.alerts, bigBuys, feed]);
  const freshWhales = bigBuys.filter((b) => Date.now() - b.ts < BIG_FRESH_MS).map((b) => b.id);
  const { hits, actions } = useLocalHits({ tokens: live.tokens, stateSeq: live.stateSeq, warming: live.warming, settings, clockSkew: live.clockSkew, onAlert: onHit });

  useEffect(() => {
    setSound(settings.alerts.sound);
  }, [settings]);

  // Ages ("4m") use the server's clock. They tick on their own (lib/clock.js), so the page does not re-render
  // every couple of seconds.
  useEffect(() => setClockSkew(live.clockSkew), [live.clockSkew]);

  // Popup for every new launch, if the user asked for it.
  const lastOrder = useRef(null);
  useEffect(() => {
    if (!live.loaded) return;
    if (lastOrder.current && settings.alerts.popups.launch && live.order[0] && live.order[0] !== lastOrder.current) {
      const t = live.tokens[live.order[0]];
      pushToast({ variant: 'launch', address: t.address, token: t, detail: 'New launch', ttl: 6000 });
    }
    lastOrder.current = live.order[0];
  }, [live.order, live.loaded, settings, live.tokens, pushToast]);

  const unacked = Object.values(hits).filter((h) => !h.acked && h.live && !h.dismissed && live.tokens[h.token]);
  const sTierWaiting = unacked.some((h) => h.tier === S_TIER);

  // Tab title flashes while something is waiting for you.
  useEffect(() => {
    if (!unacked.length) {
      document.title = 'Zero2Hero · Monad launch radar';
      return;
    }
    let flip = false;
    const tick = () => {
      flip = !flip;
      document.title = flip ? `(${unacked.length}) ${sTierWaiting ? 'S TIER' : 'New hit'} · Zero2Hero` : 'Zero2Hero · Monad launch radar';
    };
    tick();
    const id = setInterval(tick, 900);
    return () => clearInterval(id);
  }, [unacked.length, sTierWaiting]);

  const closeToast = useCallback((id) => setToasts((l) => l.filter((t) => t.id !== id)), []);
  const closeCelebration = useCallback(() => {
    stopShow();
    setCelebration(null);
  }, []);

  if (!live.loaded) {
    return (
      <div className="boot" role="status">
        <span className="boot-halo" aria-hidden="true">
          <Mark size={88} className="boot-mark" animated />
        </span>
        <p className="boot-name">
          Zero<span className="wm-2">2</span>
          <span className="wm-hero">Hero</span>
        </p>
        <p className="boot-msg">{live.connected ? 'Loading the latest Monad launches' : 'Connecting to the live feed'}</p>
      </div>
    );
  }

  return (
    <div className={`app ${sTierWaiting ? 'is-s-tier' : ''}`}>
      <STierAmbient on={sTierWaiting} />
      <header className="top">
        <div className="brand">
          <Logo as="h1" size={30} />
          <span className="brand-sub">Monad launch radar</span>
        </div>
        <SourceStatus status={live.status} connected={live.connected} cloud={live.cloud} />
        <SearchBar tokens={live.tokens} />
        <div className="top-stats">
          <span className="stat-tracked">
            <b>{num(live.order.length)}</b> tokens tracked
          </span>
          <span className={`stat-waiting ${unacked.length ? 'is-on' : ''}`} title={`${unacked.length} waiting for you`}>
            <b>{unacked.length}</b> <span className="stat-label">waiting for you</span>
          </span>
        </div>
        <div className="top-actions">
          <button
            type="button"
            className={`btn btn-icon ${settings.alerts.sound ? '' : 'muted'}`}
            aria-pressed={settings.alerts.sound}
            title={settings.alerts.sound ? 'Sound on, click to mute' : 'Muted, click to turn sound on'}
            aria-label="Alert sound"
            onClick={() => saveSettings({ alerts: { ...settings.alerts, sound: !settings.alerts.sound } })}
          >
            <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true" className="ico">
              <path d="M3 7.5h3l4-3.5v12l-4-3.5H3z" fill="currentColor" />
              {settings.alerts.sound ? (
                <path d="M13 7a4 4 0 0 1 0 6M15.2 4.8a7 7 0 0 1 0 10.4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              ) : (
                <path d="m13 7.5 5 5m0-5-5 5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              )}
            </svg>
            <span className="btn-label">{settings.alerts.sound ? 'Sound on' : 'Muted'}</span>
          </button>
          <button type="button" className="btn btn-primary" onClick={() => setSettingsOpen(true)}>
            Filters
          </button>
        </div>
      </header>

      <main>
        {live.cloud && (
          <p className="cloud-note" role="status">
            <b>Cloud mode.</b> The live launch radar is paused because the Zero2Hero server is offline. Leaderboards, whale alerts, hot tokens and trackers keep updating from the cloud.
          </p>
        )}
        <div className="bars">
          <WishlistBar />
          <AlertsBar alerts={alerts} devLive={!live.cloud && live.connected} />
          <DiscoBar hot={feed?.hot} whaleIds={freshWhales} onGlow={glow} />
        </div>
        {!live.cloud && <HitDeck hits={hits} actions={actions} tokens={live.tokens} launchpads={live.launchpads} settings={settings} onOpenSettings={() => setSettingsOpen(true)} />}
        <TopMemes top={top} launchpads={live.launchpads} />
        <Trackers feed={feed} buzz={buzz} />
        {!live.cloud && <Feed tokens={live.tokens} order={live.order} hits={hits} launchpads={live.launchpads} />}
      </main>

      <Toasts toasts={toasts} launchpads={live.launchpads} onClose={closeToast} />
      <STierCelebration show={celebration} onClose={closeCelebration} />
      <DiscoGlow at={glowAt} />
      <SettingsDrawer
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onSave={saveSettings}
        onReset={resetSettings}
        launchpads={live.launchpads}
        demo={live.demo}
        demoStream={live.demoStream}
      />
    </div>
  );
}
