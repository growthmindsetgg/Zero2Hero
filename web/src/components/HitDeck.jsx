import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Age, Avatar, CopyAddress, Links, PadBadge, RANKS, RankEmblem, StatusPill } from './bits.jsx';
import { ScoreBar } from './ScoreBar.jsx';
import { multiple, num, usd } from '../lib/format.js';
import { S_TIER, tierLetter } from '../../../shared/filters.js';

const WINDOW = { m5: '5m', h1: '1h', h24: '24h' };
const KIND = { filter: 'Your filters', smart: 'Zero2Hero pick', both: 'Filters + Zero2Hero pick' };

const LEAVE_MS = 240; // Dismiss: the row folds away before it is removed

const HitRow = memo(function HitRow({ hit, token, launchpads, settings, actions }) {
  const [leaving, setLeaving] = useState(false);
  const leaveTimer = useRef(null);
  useEffect(() => () => clearTimeout(leaveTimer.current), []);
  const dismiss = () => {
    if (leaving) return;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (still) return actions.dismiss(hit.token);
    setLeaving(true);
    leaveTimer.current = setTimeout(() => actions.dismiss(hit.token), LEAVE_MS);
  };
  const vw = settings.filters.volume.window;
  const blinking = !hit.acked && hit.live;
  const part = (k) => hit.reasons?.parts?.find((p) => p.key === k);
  const mult = (k) => {
    const p = part(k);
    return p && p.multiple >= 1 ? <em className="mult">{multiple(p.multiple)}</em> : null;
  };
  const letter = tierLetter(hit.tier);
  const cls = ['hit', `tier-${hit.tier}`, blinking ? 'blink' : 'calm', hit.live ? '' : 'stale', hit.kind === 'smart' ? 'is-smart' : '', leaving ? 'is-leaving' : ''].join(' ');

  return (
    <li className={cls} id={`hit-${hit.token}`} data-token={hit.token}>
      <span className="hit-glow" aria-hidden="true" />
      <div className="hit-frame">
      <span className="fx-ring" aria-hidden="true" />
      <div className="hit-body">
        <span className="fx-flash" aria-hidden="true" />
        <span className="fx-beam" aria-hidden="true" />
        <span className="tier-plate">
          <RankEmblem letter={letter} label={`${letter} tier (${RANKS[letter]}), score ${hit.score}`} />
          <span className="rank-name" aria-hidden="true">
            {RANKS[letter]}
          </span>
        </span>
        <div className="hit-content">
        <div className="hit-main">
          <Avatar token={token} size={40} />
          <div className="hit-id">
            <div className="hit-name">
              <strong>{token.name || 'Unnamed token'}</strong>
              <span className="sym">${token.symbol || '???'}</span>
              {token.sim && <span className="tag tag-demo">Demo</span>}
            </div>
            <div className="hit-sub">
              <PadBadge id={token.launchpad} launchpads={launchpads} />
              <span className={`tag tag-kind kind-${hit.kind}`}>{KIND[hit.kind] ?? 'Pinned'}</span>
              {token.dexPaidAt && <span className="tag tag-paid">DEX paid</span>}
              <StatusPill token={token} />
              <CopyAddress address={token.address} />
            </div>
          </div>

          <dl className="hit-stats">
            <div>
              <dt>Market cap</dt>
              <dd>
                {usd(token.mcapUsd)} {mult('mcap')}
              </dd>
            </div>
            <div>
              <dt>Volume {WINDOW[vw] ?? vw}</dt>
              <dd>
                {usd(token.vol?.[vw])} {mult('volume')}
              </dd>
            </div>
            <div>
              <dt>Holders</dt>
              <dd>
                {num(token.holders)} {mult('holders')}
                {token.holders10m > 0 && <small className="up">+{token.holders10m}</small>}
              </dd>
            </div>
            <div>
              <dt>Age</dt>
              <dd>
                <Age ms={token.createdAt} />
              </dd>
            </div>
          </dl>

          <div className="hit-actions">
            {blinking ? (
              <button type="button" className="btn btn-seen" onClick={() => actions.ack(hit.token)} title="Stop the blinking, keep it pinned">
                Seen
              </button>
            ) : (
              <span className={`seen-note ${hit.live ? 'is-seen' : ''}`}>{hit.live ? 'Seen' : 'No longer matching'}</span>
            )}
            <button type="button" className="btn btn-ghost" onClick={dismiss} title="Remove from the pinned list">
              Dismiss
            </button>
            <Links token={token} launchpads={launchpads} />
          </div>
        </div>

        {hit.reasons?.signals?.length > 0 && (
          <ul className="signals" aria-label="Zero2Hero logic signals">
            {hit.reasons.signals.map((s) => (
              <li key={s.key} title={s.reason}>
                <b>{s.label}</b> {s.reason}
              </li>
            ))}
          </ul>
        )}

        <ScoreBar hit={hit} sTierAt={settings.alerts.sTierAt} />
        </div>
      </div>
      </div>
    </li>
  );
});

export function HitDeck({ hits, actions, tokens, launchpads, settings, onOpenSettings }) {
  const [showDismissed, setShowDismissed] = useState(false);
  const all = Object.values(hits).filter((h) => tokens[h.token]);
  const dismissed = all.filter((h) => h.dismissed);
  const list = useMemo(() => {
    return all
      .filter((h) => !h.dismissed)
      .sort((a, b) => Number(b.live) - Number(a.live) || b.tier - a.tier || b.firstHitAt - a.firstHitAt);
  }, [hits, tokens]); // eslint-disable-line react-hooks/exhaustive-deps
  const unacked = list.filter((h) => !h.acked && h.live);
  const sTierWaiting = unacked.some((h) => h.tier === S_TIER);
  const f = settings.filters;

  const summary = [
    f.mcap.enabled && `Market cap ${usd(f.mcap.min)}${f.mcap.max > 0 ? ` to ${usd(f.mcap.max)}` : '+'}`,
    f.volume.enabled && `Volume ${WINDOW[f.volume.window] ?? f.volume.window} ${usd(f.volume.min)}+`,
    f.holders.enabled && `${num(f.holders.min)}+ holders`,
    f.liquidity.enabled && `Liquidity ${usd(f.liquidity.min)}+`,
  ].filter(Boolean);

  return (
    <section className={`deck ${sTierWaiting ? 'deck-s-tier' : ''} ${unacked.length ? 'deck-live' : ''}`} aria-labelledby="deck-title">
      <header className="deck-head">
        <h2 id="deck-title">
          On your radar <span className="count">{list.length}</span>
          {unacked.length > 0 && <span className="deck-new">{unacked.length} new</span>}
        </h2>
        <p className="deck-filters">
          <span className="deck-filters-label">Pinning tokens with</span>
          {summary.length ? (
            summary.map((s, i) => (
              <span key={s} className="crit">
                {i > 0 && <span className="crit-join">{f.match === 'all' ? 'and' : 'or'}</span>}
                <span className="chip">{s}</span>
              </span>
            ))
          ) : (
            <span className="chip chip-off">no filters</span>
          )}
          {settings.smart.enabled && (
            <span className="crit">
              <span className="crit-join">or</span>
              <span className="chip chip-smart">Zero2Hero picks</span>
            </span>
          )}
          <button type="button" className="link" onClick={onOpenSettings}>
            Edit filters
          </button>
        </p>
        <div className="deck-tools">
          {unacked.length > 1 && (
            <button type="button" className="btn btn-ghost" onClick={() => actions.ackAll(unacked.map((h) => h.token))}>
              Mark all seen
            </button>
          )}
          {dismissed.length > 0 && (
            <button type="button" className="btn btn-ghost" onClick={() => setShowDismissed((v) => !v)}>
              {showDismissed ? 'Hide dismissed' : `Dismissed ${dismissed.length}`}
            </button>
          )}
        </div>
      </header>

      {list.length === 0 ? (
        <div className="deck-empty">
          <div className="empty-ladder" aria-hidden="true">
            <span className="journey-end">Zero</span>
            {['D', 'C', 'B', 'A', 'S'].map((l) => (
              <span key={l} className="ladder-step">
                <RankEmblem letter={l} />
                <span className="ladder-rank">{RANKS[l]}</span>
              </span>
            ))}
            <span className="journey-end journey-hero">Hero</span>
          </div>
          <div>
            <p className="empty-title">No contenders on your radar yet</p>
            <p className="empty-text">
              When a new launch clears your filters it pins here and climbs the ranks from D (Rookie) to S (Hero) as it beats them, flashing until you mark it seen. An S tier hit sounds the siren.
            </p>
          </div>
          <button type="button" className="btn btn-ghost" onClick={onOpenSettings}>
            Edit filters
          </button>
        </div>
      ) : (
        <ol className="hits">
          {list.map((h) => (
            <HitRow key={h.token} hit={h} token={tokens[h.token]} launchpads={launchpads} settings={settings} actions={actions} />
          ))}
        </ol>
      )}

      {showDismissed && dismissed.length > 0 && (
        <div className="dismissed">
          <ul>
            {dismissed.map((h) => (
              <li key={h.token}>
                {tokens[h.token]?.name} <span className="sym">${tokens[h.token]?.symbol}</span> scored {h.score}
              </li>
            ))}
          </ul>
          <button type="button" className="btn btn-ghost" onClick={actions.clearDismissed}>
            Forget dismissed
          </button>
        </div>
      )}
    </section>
  );
}
