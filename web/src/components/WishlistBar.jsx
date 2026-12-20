import { useEffect, useState } from 'react';
import { useSaved } from '../lib/saved.js';
import { tokensInfo } from '../lib/dexscreener.js';
import { Avatar, Price } from './bits.jsx';
import { Change } from './Change.jsx';
import { usd } from '../lib/format.js';

/** The visitor's starred tokens with live price, 1h / 24h change and volume (DexScreener, every 30 s). */
export function WishlistBar() {
  const [list, w] = useSaved('wishlist');
  const [info, setInfo] = useState({});
  const key = list.map((x) => x.address).join(',');
  useEffect(() => {
    if (!key) return;
    let stop = false;
    const run = async () => {
      if (document.hidden) return;
      try {
        const rows = await tokensInfo(key.split(','));
        if (!stop) setInfo(Object.fromEntries(rows.map((r) => [r.address, r])));
      } catch {
        /* keep the last prices */
      }
    };
    run();
    const id = setInterval(run, 30_000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [key]);

  return (
    <section className="bar wish" aria-label="Wishlist">
      <span className="bar-label">
        <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="m10 1.8 2.5 5.3 5.8.7-4.3 4 1.1 5.7L10 14.7l-5.1 2.8L6 11.8l-4.3-4 5.8-.7z" fill="currentColor" /></svg>
        Wishlist
      </span>
      {list.length ? (
        <ul className="bar-track">
          {list.map((s) => {
            const t = { ...s, ...info[s.address] };
            return (
              <li key={s.address} className="chip wish-chip">
                <Avatar token={t} size={22} />
                <a href={t.url || `https://dexscreener.com/monad/${t.address}`} target="_blank" rel="noreferrer noopener" className="chip-name">${t.symbol || '???'}</a>
                <span className="chip-price"><Price value={t.priceUsd} /></span>
                <span className="chip-sub">1h <Change value={t.change1h} className="chg" /></span>
                <span className="chip-sub">24h <Change value={t.change24} className="chg" /></span>
                <span className="chip-sub" title="Volume, last hour">vol 1h {usd(t.vol1h)}</span>
                <button type="button" className="chip-x" aria-label={`Remove ${t.symbol} from wishlist`} onClick={() => w.remove(t.address)}>×</button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="bar-empty">Star a token (search, leaderboards or trackers) to keep an eye on it here.</p>
      )}
    </section>
  );
}
