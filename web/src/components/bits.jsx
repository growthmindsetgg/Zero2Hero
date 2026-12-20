import { memo, useState } from 'react';
import { age, hueOf, price as fmtPrice, short } from '../lib/format.js';
import { useClock } from '../lib/clock.js';

export const EXPLORER = 'https://monadscan.com';

/**
 * Token names, images and links come from chain data and third-party APIs. Only plain https URLs are ever
 * used as a link or image (never javascript:, data: or http:), whatever the server sent.
 */
export function safeUrl(u) {
  if (typeof u !== 'string' || u.length > 2048) return null;
  try {
    const x = new URL(u);
    return x.protocol === 'https:' ? x.href : null;
  } catch {
    return null;
  }
}

export function links(t, launchpads) {
  const pad = launchpads?.[t.launchpad];
  const a = encodeURIComponent(t.address);
  return {
    pad: typeof pad?.url === 'string' ? safeUrl(pad.url.replace('{address}', a)) : null,
    dex: `https://dexscreener.com/monad/${a}`,
    explorer: `${EXPLORER}/token/${a}`,
  };
}

export const Avatar = memo(function Avatar({ token, size = 32 }) {
  const [broken, setBroken] = useState(false);
  const hue = hueOf(token.address);
  const src = safeUrl(token.image);
  if (src && !broken) {
    return <img className="avatar" src={src} width={size} height={size} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} />;
  }
  return (
    <span className="avatar avatar-id" style={{ '--h': hue, width: size, height: size, fontSize: size * 0.42 }} aria-hidden="true">
      {String(token.symbol || token.name || '?').slice(0, 1).toUpperCase()}
    </span>
  );
});

/** "12s", "4m", "3h 5m": re-renders on its own as time passes, only when the text changes. */
export function Age({ ms }) {
  return useClock((now) => age(ms, now));
}

export function PadBadge({ id, launchpads }) {
  const pad = launchpads?.[id];
  if (!id) return null;
  return (
    <span className="pad" style={{ '--h': pad?.hue ?? 260 }} title={`Launched on ${pad?.name ?? id}`}>
      {pad?.name ?? id}
    </span>
  );
}

export function Price({ value }) {
  const p = fmtPrice(value);
  if (typeof p === 'string') return <>{p}</>;
  return (
    <>
      $0.0<sub>{p.zeros}</sub>
      {p.digits}
    </>
  );
}

export function CopyAddress({ address }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="addr"
      title="Copy contract address"
      onClick={(e) => {
        e.stopPropagation();
        navigator.clipboard?.writeText(address);
        setDone(true);
        setTimeout(() => setDone(false), 1200);
      }}
    >
      {done ? 'Copied' : short(address)}
    </button>
  );
}

export function Links({ token, launchpads }) {
  const l = links(token, launchpads);
  return (
    <span className="links">
      {l.pad && (
        <a href={l.pad} target="_blank" rel="noreferrer" title="Open on launchpad">
          Pad
        </a>
      )}
      <a href={l.dex} target="_blank" rel="noreferrer" title="Open on DexScreener">
        Dex
      </a>
      <a href={l.explorer} target="_blank" rel="noreferrer" title="Open in explorer">
        Scan
      </a>
    </span>
  );
}

export function StatusPill({ token }) {
  if (token.status === 'nopool') return <span className="status st-nopool" title="Deployed, but not tradable on any DEX yet">No pool yet</span>;
  if (token.status === 'migrated' && token.graduatedAt) return <span className="status st-graduated">Graduated{token.dex ? ` to ${token.dex}` : ''}</span>;
  if (token.status === 'migrated') return <span className="status st-migrated">Migrated{token.dex ? ` to ${token.dex}` : ''}</span>;
  if (token.status === 'graduated') return <span className="status st-graduated">Graduated</span>;
  if (token.status === 'dex') return <span className="status st-dex">{token.dex || token.dexLabel || 'DEX pool'}</span>;
  const p = Math.max(0, Math.min(100, token.curveProgress ?? 0));
  return (
    <span className="status st-curve" title={`Bonding curve ${p.toFixed(1)}% full`}>
      <span className="curve" style={{ '--p': p / 100 }} />
      {p >= 1 ? Math.round(p) : p.toFixed(1)}%
    </span>
  );
}

/** Rank names for the tier letters: the Zero2Hero journey, from Rookie (D) up to Hero (S). */
export const RANKS = { D: 'Rookie', C: 'Rising', B: 'Contender', A: 'Elite', S: 'Hero' };

/** Glossy hexagonal rank emblem for a tier letter. Purely decorative unless `label` is set. */
export function RankEmblem({ letter, className = '', label }) {
  return (
    <span className={`emblem em-${letter} ${className}`} title={label} aria-label={label} aria-hidden={label ? undefined : true} role={label ? 'img' : undefined}>
      <span className="em-letter">{letter}</span>
    </span>
  );
}
