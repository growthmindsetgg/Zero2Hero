import { memo, useState } from 'react';
import { Avatar, PadBadge, Age, links } from './bits.jsx';
import { usd, num } from '../lib/format.js';
import { useClock } from '../lib/clock.js';
import { useSaved } from '../lib/saved.js';
import { Star } from './Star.jsx';
import { Change } from './Change.jsx';

const SHOW = 10;
const HOT_MS = 60 * 60_000; // a big buy in the last hour glows

// What each leaderboard ranks by: the big figure on the card.
const TABS = [
  { id: 'memes', label: 'Memes · 24h', title: 'Top memes · last 24h', note: 'Memes bought most in the last 24 hours, any launchpad, any age, at least $100 bought. A single buy of $2k+ beeps.', figure: (m) => m.boughtUsd, unit: 'bought 24h', empty: 'No meme has $100+ bought in the last 24 hours yet.' },
  { id: 'tokens24', label: 'Tokens · 24h', title: 'Top tokens · last 24h', note: 'Every Monad token (stablecoins aside) by USD bought in the last 24 hours.', figure: (m) => m.boughtUsd, unit: 'bought 24h', empty: 'No token data yet.' },
  { id: 'tokens7d', label: 'Tokens · 7 days', title: 'Top tokens · last 7 days', note: 'Monad tokens by USD bought over the last 7 days (daily volume × share of buys).', figure: (m) => m.bought7dUsd, unit: 'bought 7d', empty: 'Adding up the last 7 days, back in a few minutes.' },
  { id: 'mcap', label: 'Market cap', title: 'Largest by market cap', note: 'The biggest tokens on Monad by market cap: their supply on Monad × price, with at least $2k of liquidity behind them.', figure: (m) => m.capUsd, unit: 'cap on Monad', empty: 'No market data yet.' },
];

const MemeCard = memo(function MemeCard({ m, launchpads, now, tab }) {
  const l = links(m, launchpads);
  const big = m.bigBuy;
  const hot = big && now - big.ts < HOT_MS;
  const total = (m.buys ?? 0) + (m.sells ?? 0);
  const share = total ? Math.round((m.buys / total) * 100) : null;
  return (
    <li className={`tm-card ${m.rank <= 3 ? `tm-top tm-top-${m.rank}` : ''} ${hot ? 'tm-hot' : ''}`}>
      <span className="tm-rank" aria-label={`Rank ${m.rank}`}>
        {m.rank}
      </span>
      <Avatar token={m} size={34} />
      <span className="tm-star"><Star token={m} /></span>
      <div className="tm-id">
        <a className="tm-name" href={l.dex} target="_blank" rel="noreferrer noopener" title={m.name}>
          {m.name || 'Unnamed'}
        </a>
        <span className="tm-sub">
          <span className="sym">${m.symbol || '???'}</span>
          {m.launchpad && <PadBadge id={m.launchpad} launchpads={launchpads} />}
          {m.createdAt && (
            <span className="tm-age" title="Age of its oldest pool">
              <Age ms={m.createdAt} />
            </span>
          )}
        </span>
      </div>
      <div className="tm-bought" title={tab.id === 'mcap' ? 'Market cap (or fully diluted value when no market cap is reported)' : 'Estimated USD bought (volume × share of trades that were buys)'}>
        <b>{usd(tab.figure(m))}</b>
        <small>{tab.unit}</small>
      </div>
      <dl className="tm-stats">
        <div>
          <dt>Buys</dt>
          <dd>
            <span className="up">{num(m.buys)}</span>
            {share != null && <small> {share}%</small>}
          </dd>
        </div>
        {m.buyers != null && (
          <div>
            <dt>Buyers</dt>
            <dd>{num(m.buyers)}</dd>
          </div>
        )}
        {tab.id === 'mcap' ? (
          <div>
            <dt>Bought 24h</dt>
            <dd>{usd(m.boughtUsd)}</dd>
          </div>
        ) : (
          <div>
            <dt>MC</dt>
            <dd>{usd(m.mcapUsd)}</dd>
          </div>
        )}
        <div>
          <dt>24h</dt>
          <dd>
            <Change value={m.change24} />
          </dd>
        </div>
      </dl>
      {big && (
        <span className="tm-big" title={`Single buy of ${usd(big.usd, { compact: false })}`}>
          Big buy {usd(big.usd)} · <Age ms={big.ts} /> ago
        </span>
      )}
    </li>
  );
});

/** Chain-wide leaderboards: memes and tokens by USD bought (24h, 7 days) and by market cap. */
export function TopMemes({ top, launchpads }) {
  const [all, setAll] = useState(false);
  const [tabId, setTabId] = useState('memes');
  const now = useClock((t) => Math.floor(t / 30_000) * 30_000); // re-render every 30 s at most
  const tab = TABS.find((t) => t.id === tabId) ?? TABS[0];
  const [wish] = useSaved('wishlist');
  const [onlyWish, setOnlyWish] = useState(false);
  const wished = new Set(wish.map((w) => w.address));
  const memes = (top?.[tab.id] ?? []).filter((m) => !onlyWish || wished.has(m.address));
  const shown = all ? memes : memes.slice(0, SHOW);
  return (
    <section className="tm" aria-labelledby="tm-title">
      <div className="tm-head">
        <h2 id="tm-title">
          <span className="tm-flame" aria-hidden="true" />
          {tab.title}
        </h2>
        <div className="tabs tm-tabs" role="tablist" aria-label="Leaderboard">
          {TABS.map((t) => (
            <button key={t.id} role="tab" type="button" aria-selected={t.id === tab.id} className={t.id === tab.id ? 'on' : ''} onClick={() => setTabId(t.id)}>
              {t.label} <span className="count">{(top?.[t.id] ?? []).length}</span>
            </button>
          ))}
        </div>
        <button type="button" className={`btn btn-ghost tm-wish ${onlyWish ? 'on' : ''}`} aria-pressed={onlyWish} onClick={() => setOnlyWish((v) => !v)} title="Show only tokens in your wishlist">
          ★ Wishlist only
        </button>
        <p className="tm-note">{tab.note}</p>
        {memes.length > SHOW && (
          <button type="button" className="btn btn-ghost tm-more" onClick={() => setAll((v) => !v)}>
            {all ? 'Show top 10' : `Show all ${memes.length}`}
          </button>
        )}
      </div>
      {memes.length ? (
        <ol className="tm-list">
          {shown.map((m) => (
            <MemeCard key={m.address} m={m} launchpads={launchpads} now={now} tab={tab} />
          ))}
        </ol>
      ) : (
        <p className="tm-empty">{onlyWish ? 'None of your wishlist tokens are on this list.' : top?.updatedAt ? tab.empty : 'Loading the leaderboards…'}</p>
      )}
    </section>
  );
}
