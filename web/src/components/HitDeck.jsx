import { memo, useMemo, useState } from 'react';
import { Avatar, CopyAddress, Links, PadBadge, StatusPill } from './bits.jsx';
import { ScoreBar } from './ScoreBar.jsx';
import { age, multiple, num, usd } from '../lib/format.js';
import { S_TIER, tierLetter } from '../../../shared/filters.js';

const KIND = { filter: 'Your filters', smart: 'Zero2Hero pick', both: 'Filters + Zero2Hero pick' };

const HitRow = memo(function HitRow({ hit, token, now, launchpads, settings, actions }) {
  const vw = settings.filters.volume.window;
  const blinking = !hit.acked && hit.live;
  const part = (k) => hit.reasons?.parts?.find((p) => p.key === k);
  const mult = (k) => {
    const p = part(k);
    return p && p.multiple >= 1 ? <em className="mult">{multiple(p.multiple)}</em> : null;
  };
  const cls = ['hit', `tier-${hit.tier}`, blinking ? 'blink' : 'calm', hit.live ? '' : 'stale', hit.kind === 'smart' ? 'is-smart' : ''].join(' ');

  return (
    <li className={cls} id={`hit-${hit.token}`} data-token={hit.token}>
      <span className="hit-glow" aria-hidden="true" />
      <div className="hit-frame">
      <span className="fx-ring" aria-hidden="true" />
      <div className="hit-body">
        <span className="fx-flash" aria-hidden="true" />
        <span className="fx-beam" aria-hidden="true" />
        <div className="hit-main">
          <span className={`tier-badge tb-${tierLetter(hit.tier)}`} title={`${tierLetter(hit.tier)} tier`} aria-label={`${tierLetter(hit.tier)} tier`}>
            {tierLetter(hit.tier)}
          </span>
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
              <dt>Volume {vw}</dt>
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
              <dd>{age(token.createdAt, now)}</dd>
            </div>
          </dl>

          <div className="hit-actions">
            {blinking ? (
              <button type="button" className="btn btn-seen" onClick={() => actions.ack(hit.token)} title="Stop the blinking, keep it pinned">
                Seen
              </button>
            ) : (
              <span className="seen-note">{hit.live ? 'Seen' : 'No longer matching'}</span>
            )}
            <button type="button" className="btn btn-ghost" onClick={() => actions.dismiss(hit.token)} title="Remove from the pinned list">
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

        <ScoreBar hit={hit} discoAt={settings.alerts.discoAt} />
      </div>
      </div>
    </li>
  );
});

export function HitDeck({ hits, actions, tokens, now, launchpads, settings, onOpenSettings }) {
  const [showDismissed, setShowDismissed] = useState(false);
  const all = Object.values(hits).filter((h) => tokens[h.token]);
  const dismissed = all.filter((h) => h.dismissed);
  const list = useMemo(() => {
    return all
      .filter((h) => !h.dismissed)
      .sort((a, b) => Number(b.live) - Number(a.live) || b.tier - a.tier || b.firstHitAt - a.firstHitAt);
  }, [hits, tokens]); // eslint-disable-line react-hooks/exhaustive-deps
  const unacked = list.filter((h) => !h.acked && h.live);
  const disco = unacked.some((h) => h.tier === S_TIER);
  const f = settings.filters;

  const summary = [
    f.mcap.enabled && `Market cap ${usd(f.mcap.min)}${f.mcap.max > 0 ? ` to ${usd(f.mcap.max)}` : '+'}`,
    f.volume.enabled && `Volume ${f.volume.window} ${usd(f.volume.min)}+`,
    f.holders.enabled && `${num(f.holders.min)}+ holders`,
    f.liquidity.enabled && `Liquidity ${usd(f.liquidity.min)}+`,
  ].filter(Boolean);

  return (
    <section className={`deck ${disco ? 'deck-disco' : ''} ${unacked.length ? 'deck-live' : ''}`} aria-labelledby="deck-title">
      <header className="deck-head">
        <h2 id="deck-title">
          On your radar <span className="count">{list.length}</span>
        </h2>
        <p className="deck-filters">
          {summary.length ? summary.join(f.match === 'all' ? ', and ' : ', or ') : 'No filters enabled'}
          {settings.smart.enabled && <>, plus Zero2Hero picks</>}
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
          <p>Nothing has cleared your filters yet. Tokens that do will pin here and flash until you mark them seen.</p>
        </div>
      ) : (
        <ol className="hits">
          {list.map((h) => (
            <HitRow key={h.token} hit={h} token={tokens[h.token]} now={now} launchpads={launchpads} settings={settings} actions={actions} />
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
