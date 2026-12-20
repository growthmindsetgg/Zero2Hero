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

/**
 * 0-100 bar under a pinned row, drawn as a heat ladder: the track is split into the D / C / B / A / S bands
 * (tinted cold to gold), the fill shows the score, and the letters under the track mark where each tier starts.
 */
export function ScoreBar({ hit, discoAt }) {
  const score = Math.max(0, Math.min(100, hit.score));
  const bands = [
    ['D', 0],
    ['C', TIER_BANDS.C],
    ['B', TIER_BANDS.B],
    ['A', TIER_BANDS.A],
    ['S', discoAt],
  ];
  const zones = { '--c': `${TIER_BANDS.C}%`, '--b': `${TIER_BANDS.B}%`, '--a': `${TIER_BANDS.A}%`, '--sx': `${discoAt}%` };
  return (
    <div className={`score tier-${hit.tier}`} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={score} aria-label={`Score ${score} of 100`}>
      <b className="score-num">{score}</b>
      <div className="score-ladder">
        <div className="score-track" style={zones}>
          <div className="score-fill" style={{ '--s': Math.max(score, 1.5) / 100 }}>
            <span className="score-shine" />
          </div>
          {bands.slice(1).map(([l, at]) => (
            <span key={l} className={`score-tick ${l === 'S' ? 'disco-tick' : ''}`} style={{ left: `${at}%` }} title={`${l} tier from ${at}`} />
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
      <span className="score-why">{scoreSummary(hit)}</span>
    </div>
  );
}
