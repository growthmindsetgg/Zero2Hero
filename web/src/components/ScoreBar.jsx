import { multiple } from '../lib/format.js';
import { TIER_BANDS } from '../../../shared/filters.js';

const NAMES = { mcap: 'market cap', volume: 'volume', holders: 'holders', liquidity: 'liquidity' };

export function scoreSummary(hit) {
  const parts = hit.reasons?.parts ?? [];
  if (!parts.length) return 'No numeric filters enabled';
  return parts
    .slice()
    .sort((a, b) => b.multiple - a.multiple)
    .map((p) => `${multiple(p.multiple) || '0×'} ${NAMES[p.key] ?? p.key}`)
    .join(', ');
}

/** Where the next rank starts, or null at S. */
function nextRank(score, bands) {
  for (const [l, at] of bands) if (score < at) return { letter: l, at, need: Math.ceil(at - score) };
  return null;
}

/**
 * 0-100 score under a pinned row, drawn as an XP bar: the track is split into the D / C / B / A / S rank bands,
 * the fill is the token's XP (its score), rank letters sit under the track where each rank starts, and the
 * caption says how much XP the token needs for the next rank. The fill moves with transform only.
 */
export function ScoreBar({ hit, sTierAt }) {
  const score = Math.max(0, Math.min(100, hit.score));
  const bands = [
    ['D', 0],
    ['C', TIER_BANDS.C],
    ['B', TIER_BANDS.B],
    ['A', TIER_BANDS.A],
    ['S', sTierAt],
  ];
  const zones = { '--c': `${TIER_BANDS.C}%`, '--b': `${TIER_BANDS.B}%`, '--a': `${TIER_BANDS.A}%`, '--sx': `${sTierAt}%` };
  const next = nextRank(score, bands.slice(1));
  return (
    <div className={`score tier-${hit.tier}`} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={score} aria-label={`Score ${score} of 100`}>
      <b className="score-num">
        {score}
        <small>XP</small>
      </b>
      <div className="score-ladder">
        <div className="score-track" style={zones}>
          <div className="score-fill" style={{ '--s': Math.max(score, 1.5) / 100 }}>
            <span className="score-shine" />
          </div>
          {bands.slice(1).map(([l, at]) => (
            <span key={l} className={`score-tick ${l === 'S' ? 's-tick' : ''}`} style={{ left: `${at}%` }} title={`${l} tier from ${at}`} />
          ))}
        </div>
        <div className="score-scale" aria-hidden="true">
          {bands.map(([l, at]) => (
            <span key={l} className={`scale-${l}`} style={{ left: `${at}%` }}>
              {l}
            </span>
          ))}
        </div>
      </div>
      <span className="score-why">
        <span className="score-next">{next ? `${next.need} XP to ${next.letter}` : 'Max rank: Hero'}</span>
        {scoreSummary(hit)}
      </span>
    </div>
  );
}
