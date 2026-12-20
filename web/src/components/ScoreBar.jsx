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

/** 0-100 bar under a pinned row. Ticks mark where the C / B / A / S tiers start. */
export function ScoreBar({ hit, discoAt }) {
  const score = Math.max(0, Math.min(100, hit.score));
  return (
    <div className={`score tier-${hit.tier}`} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={score} aria-label={`Score ${score} of 100`}>
      <div className="score-track">
        <div className="score-fill" style={{ '--s': Math.max(score, 1.5) / 100 }}>
          <span className="score-shine" />
        </div>
        {[['C', TIER_BANDS.C], ['B', TIER_BANDS.B], ['A', TIER_BANDS.A], ['S', discoAt]].map(([l, at]) => (
          <span key={l} className={`score-tick ${l === 'S' ? 'disco-tick' : ''}`} style={{ left: `${at}%` }} title={`${l} tier from ${at}`} />
        ))}
      </div>
      <div className="score-meta">
        <b className="score-num">{score}</b>
        <span className="score-why">{scoreSummary(hit)}</span>
      </div>
    </div>
  );
}
