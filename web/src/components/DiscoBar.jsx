import { useEffect, useRef, useState } from 'react';
import { usd } from '../lib/format.js';
import { Avatar } from './bits.jsx';
import { Change } from './Change.jsx';
import { Star } from './Star.jsx';

export const HOT_USD = 1000; // matches cloud/core.js: this much volume in the last hour makes a token "hot"
const GLOW_MS = 2600;
const GLOW_KEY = 'monking.glow';

/** Full-screen disco glow: neon light washes and bursts, once, over the whole page (no clicks blocked). */
export function DiscoGlow({ at }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!at) return;
    setOn(true);
    const id = setTimeout(() => setOn(false), GLOW_MS);
    return () => clearTimeout(id);
  }, [at]);
  if (!on) return null;
  return (
    <div className="disco" aria-hidden="true" key={at}>
      <span className="disco-wash" />
      <span className="disco-rays" />
      <span className="disco-burst b1" />
      <span className="disco-burst b2" />
      <span className="disco-burst b3" />
    </div>
  );
}

/**
 * High-volume bar: the tokens with the most volume in the last hour. A token newly crossing $1k/hour, or a new
 * whale buy, sets off the full-screen glow (`onGlow`), unless the visitor turned it off.
 */
export function DiscoBar({ hot, whaleIds, onGlow }) {
  const [glowOn, setGlowOn] = useState(() => localStorage.getItem(GLOW_KEY) !== 'off');
  const seenHot = useRef(null);
  const seenWhale = useRef(null);
  const list = (hot ?? []).slice(0, 8);
  const hotNow = list.filter((h) => h.vol1h >= HOT_USD);

  useEffect(() => {
    if (!hot) return;
    const ids = new Set(hotNow.map((h) => h.address));
    const fresh = seenHot.current === null ? ids.size > 0 : [...ids].some((a) => !seenHot.current.has(a));
    seenHot.current = ids;
    if (fresh && glowOn) onGlow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hot]);
  useEffect(() => {
    const ids = new Set(whaleIds);
    const fresh = seenWhale.current !== null && [...ids].some((a) => !seenWhale.current.has(a));
    seenWhale.current = ids;
    if (fresh && glowOn) onGlow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [whaleIds.join(',')]);

  return (
    <section className={`bar disco-bar ${hotNow.length ? 'is-hot' : ''}`} aria-label="High volume, last hour">
      <span className="bar-label">
        <span className="disco-orb" aria-hidden="true" />
        Hot · 1h
      </span>
      {list.length ? (
        <ul className="bar-track">
          {list.map((h, i) => {
            const isHot = h.vol1h >= HOT_USD;
            return (
              <li key={h.address} className={`chip disco-chip ${isHot ? 'hot' : ''}`} style={{ '--i': i }}>
                <Avatar token={h} size={22} />
                <a href={`https://dexscreener.com/monad/${h.address}`} target="_blank" rel="noreferrer noopener" className="chip-name">${h.symbol}</a>
                <b className="chip-vol" title="Volume, last hour">{usd(h.vol1h)}</b>
                <span className="chip-sub" title="Buys / sells, last hour">
                  <span className="up">{h.buys1h}</span>/<span className="down">{h.sells1h}</span>
                </span>
                <Change value={h.change1h} className="chg" />
                <Star token={h} size={14} />
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="bar-empty">{hot ? 'Quiet hour: no token has traded much in the last 60 minutes.' : 'Reading the last hour of trades…'}</p>
      )}
      <button
        type="button"
        className={`btn btn-ghost bar-toggle ${glowOn ? 'on' : ''}`}
        aria-pressed={glowOn}
        title={`Full-screen glow when a token passes ${usd(HOT_USD)} in an hour or a whale buys`}
        onClick={() => {
          const v = !glowOn;
          setGlowOn(v);
          localStorage.setItem(GLOW_KEY, v ? 'on' : 'off');
          if (v) onGlow();
        }}
      >
        Glow {glowOn ? 'on' : 'off'}
      </button>
    </section>
  );
}
