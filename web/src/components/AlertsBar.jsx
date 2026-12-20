import { memo } from 'react';
import { usd, short } from '../lib/format.js';
import { Age, EXPLORER } from './bits.jsx';
import { useClock } from '../lib/clock.js';

const KIND = {
  whale: { icon: '🐋', label: 'Whale buy' },
  dev_buy: { icon: '🛠', label: 'Dev is buying' },
  dev_sell: { icon: '⚠', label: 'Dev is selling' },
  dev_transfer: { icon: '↗', label: 'Dev sent tokens' },
  hot: { icon: '🔥', label: 'Volume surge' },
};

const pct = (x) => (x >= 0.001 ? `${(x * 100).toFixed(x >= 0.1 ? 0 : 1)}% of supply` : x > 0 ? '<0.1% of supply' : '');

function text(a) {
  if (a.kind === 'whale') return `${usd(a.usd)} buy${a.buyer ? ` by ${short(a.buyer)}` : ''}`;
  if (a.kind === 'hot') return `${usd(a.vol1h)} traded in the last hour`;
  const size = [a.usd ? usd(a.usd) : '', pct(a.share ?? 0)].filter(Boolean).join(' · ');
  if (a.kind === 'dev_transfer') return `to ${short(a.to)}${size ? ` · ${size}` : ''}`;
  return size;
}

const Item = memo(function Item({ a }) {
  const k = KIND[a.kind] ?? KIND.whale;
  const href = a.tx ? `${EXPLORER}/tx/${a.tx}` : `https://dexscreener.com/monad/${a.token}`;
  return (
    <li className={`alert alert-${a.kind}`}>
      <span className="alert-ico" aria-hidden="true">{k.icon}</span>
      <b>{k.label}</b>
      <a href={href} target="_blank" rel="noreferrer noopener" className="alert-sym">${a.symbol || '???'}</a>
      <span className="alert-txt">{text(a)}</span>
      {a.ts && <span className="alert-age"><Age ms={a.ts} /></span>}
    </li>
  );
});

/** News / alerts: whale buys, dev buys / sells / transfers (live server only) and 1-hour volume surges. */
export function AlertsBar({ alerts, devLive }) {
  useClock((t) => Math.floor(t / 30_000));
  return (
    <section className="bar alerts" aria-label="Alerts" aria-live="polite">
      <span className="bar-label">
        <span className="alerts-dot" aria-hidden="true" />
        Alerts
      </span>
      {alerts.length ? (
        <ul className="bar-track">
          {alerts.slice(0, 14).map((a) => (
            <Item key={a.id} a={a} />
          ))}
        </ul>
      ) : (
        <p className="bar-empty">Whale buys ($2k+), dev moves and volume surges land here.</p>
      )}
      {!devLive && <span className="bar-hint" title="Dev buys, sells and transfers are read from the chain by the Zero2Hero server, which is offline right now.">Dev alerts paused (server offline)</span>}
    </section>
  );
}
