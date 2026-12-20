import { memo, useMemo, useState } from 'react';
import { Age, Avatar, CopyAddress, Links, PadBadge, Price, StatusPill } from './bits.jsx';
import { num, usd } from '../lib/format.js';
import { useClock } from '../lib/clock.js';
import { isSpam } from '../../../shared/spam.js';

const TABS = [
  { id: 'all', label: 'All launches', test: () => true },
  { id: 'curve', label: 'On bonding curve', test: (t) => t.status === 'curve' },
  { id: 'graduated', label: 'Graduated', test: (t) => !!t.graduatedAt || t.status === 'graduated' },
  { id: 'migrated', label: 'Migrated', test: (t) => !!t.migratedAt || t.status === 'migrated' },
  { id: 'paid', label: 'DEX paid', test: (t) => !!t.dexPaidAt },
];

const PAGE = 150;

const FRESH_MS = 20_000; // a new row is highlighted for this long

/** Volume cell: "–" when nothing traded, so empty rows don't read as a column of "$0". */
const vol = (v) => (v > 0 ? usd(v) : '–');

// Rows re-render only when their token, its pinned state or the launchpad list changes. The age cell and the
// "fresh" highlight follow the clock on their own.
const Row = memo(function Row({ t, launchpads, pinned }) {
  const fresh = useClock((now) => now - t.createdAt < FRESH_MS);
  const b = t.txns?.h1?.buys ?? 0;
  const s = t.txns?.h1?.sells ?? 0;
  // No volume and no holders: drawn quietly so tokens with real activity stand out. (A lone launch buy, like
  // the copy-paste bot tokens' own first trade, does not count as activity.)
  const quiet = !(t.vol?.h1 > 0) && !(t.vol?.m5 > 0) && !(t.vol?.h24 > 0) && !(t.holders > 0);
  return (
    <tr className={`${pinned ? 'is-pinned' : ''} ${fresh ? 'is-fresh' : ''} ${quiet ? 'is-quiet' : ''}`}>
      <td className="c-token">
        <div className="tok-cell">
          <Avatar token={t} size={28} />
          <span className="tok">
            <span className="tok-name">
              {t.name || 'Unnamed'} {t.sim && <span className="tag tag-demo">Demo</span>}
            </span>
            <span className="tok-sub">
              <span className="sym">${t.symbol || '???'}</span>
              <CopyAddress address={t.address} />
            </span>
          </span>
        </div>
      </td>
      <td className="opt">
        <PadBadge id={t.launchpad} launchpads={launchpads} />
      </td>
      <td>
        <StatusPill token={t} />
        {t.dexPaidAt && <span className="tag tag-paid">Paid</span>}
      </td>
      <td className="n opt">
        <Price value={t.priceUsd} />
      </td>
      <td className="n strong">{usd(t.mcapUsd)}</td>
      <td className="n opt">{vol(t.vol?.m5)}</td>
      <td className="n">{vol(t.vol?.h1)}</td>
      <td className="n">
        {t.holders > 0 ? num(t.holders) : '–'}
        {t.holders10m > 0 && <small className="up"> +{t.holders10m}</small>}
      </td>
      <td className="n bs opt">
        {b + s > 0 ? (
          <>
            <span className="up">{b}</span>/<span className="down">{s}</span>
          </>
        ) : (
          '–'
        )}
      </td>
      <td className="n age">
        <Age ms={t.createdAt} />
      </td>
      <td>
        <Links token={t} launchpads={launchpads} />
      </td>
    </tr>
  );
});

export function Feed({ tokens, order, hits, launchpads }) {
  const [tab, setTab] = useState('all');
  const [pad, setPad] = useState('');
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [showRepeats, setShowRepeats] = useState(false);

  // Tab counts match what the tabs show: hidden copy-paste and bot-farm tokens aren't counted.
  const counts = useMemo(() => {
    const c = {};
    for (const T of TABS) c[T.id] = 0;
    for (const a of order) {
      const t = tokens[a];
      if (!t || (!showRepeats && isSpam(t))) continue;
      for (const T of TABS) if (T.test(t)) c[T.id]++;
    }
    return c;
  }, [tokens, order, showRepeats]);

  const rows = useMemo(() => {
    const T = TABS.find((x) => x.id === tab);
    const needle = q.trim().toLowerCase();
    const out = [];
    for (const a of order) {
      const t = tokens[a];
      if (!t || !T.test(t)) continue;
      if (pad && t.launchpad !== pad) continue;
      if (!showRepeats && isSpam(t)) continue;
      if (needle && !(t.name?.toLowerCase().includes(needle) || t.symbol?.toLowerCase().includes(needle) || t.address.includes(needle))) continue;
      out.push(t);
    }
    if (tab === 'graduated') out.sort((x, y) => (y.graduatedAt ?? 0) - (x.graduatedAt ?? 0));
    if (tab === 'migrated') out.sort((x, y) => (y.migratedAt ?? 0) - (x.migratedAt ?? 0));
    if (tab === 'paid') out.sort((x, y) => (y.dexPaidAt ?? 0) - (x.dexPaidAt ?? 0));
    return out;
  }, [tokens, order, tab, pad, q, showRepeats]);
  const repeats = useMemo(() => order.reduce((n, a) => n + (tokens[a] && isSpam(tokens[a]) ? 1 : 0), 0), [tokens, order]);

  const padIds = Object.keys(launchpads);

  return (
    <section className="feed" aria-labelledby="feed-title">
      <h2 id="feed-title" className="sr-only">
        All launches
      </h2>
      <div className="feed-bar">
        <div className="tabs" role="tablist">
          {TABS.map((T) => (
            <button key={T.id} role="tab" type="button" aria-selected={tab === T.id} className={tab === T.id ? 'on' : ''} onClick={() => setTab(T.id)}>
              {T.label} <span className="count">{num(counts[T.id])}</span>
            </button>
          ))}
        </div>
        <div className="feed-tools">
          {padIds.length > 1 && (
            <select value={pad} onChange={(e) => setPad(e.target.value)} aria-label="Launchpad">
              <option value="">Every launchpad</option>
              {padIds.map((id) => (
                <option key={id} value={id}>
                  {launchpads[id].name}
                </option>
              ))}
            </select>
          )}
          {repeats > 0 && (
            <label className="repeat-toggle" title="Copy-paste tokens (same launcher and symbol 3 or more times) and bot farms (a contract or wallet mass-deploying tokens nobody trades). A farm token that gets real holders or volume shows again by itself.">
              <input type="checkbox" checked={showRepeats} onChange={(e) => setShowRepeats(e.target.checked)} /> Show {repeats} bot / copy-paste
            </label>
          )}
          <input type="search" placeholder="Name, symbol or address" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search tokens" />
        </div>
      </div>

      <div className="table-wrap">
        <table className="feed-table">
          <colgroup>
            <col className="col-token" />
            <col className="col-pad" />
            <col className="col-stage" />
            <col className="col-price" />
            <col className="col-num" />
            <col className="col-num" />
            <col className="col-num" />
            <col className="col-holders" />
            <col className="col-bs" />
            <col className="col-age" />
            <col className="col-links" />
          </colgroup>
          <thead>
            <tr>
              <th>Token</th>
              <th className="opt">Launchpad</th>
              <th>Stage</th>
              <th className="n opt">Price</th>
              <th className="n">Market cap</th>
              <th className="n opt">Vol 5m</th>
              <th className="n">Vol 1h</th>
              <th className="n">Holders</th>
              <th className="n opt">Buys/sells 1h</th>
              <th className="n">Age</th>
              <th>Open</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, limit).map((t) => (
              <Row key={t.address} t={t} launchpads={launchpads} pinned={!!hits[t.address] && !hits[t.address].dismissed} />
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <p className="feed-empty">{order.length ? (!showRepeats && repeats > 0 && tab === 'all' && !pad && !q.trim() ? `Only bot-farm and copy-paste launches right now. Tick "Show ${repeats} bot / copy-paste" to see them.` : 'No tokens match this view. Clear the search or pick another tab.') : 'Waiting for the first launch. New tokens appear here the moment they are deployed.'}</p>}
        {rows.length > limit && (
          <button type="button" className="btn btn-ghost more" onClick={() => setLimit((l) => l + PAGE)}>
            Show {Math.min(PAGE, rows.length - limit)} more of {rows.length - limit}
          </button>
        )}
      </div>
    </section>
  );
}
