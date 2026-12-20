import { useId } from 'react';

/**
 * Zero2Hero mark: a faceted purple gem rising out of a radar ring. The ring is the "zero" (and the radar that
 * spots launches), the gem is the hero it finds, and the spark at the top right is the moment it breaks out.
 * Facets are lit from the top left (lilac table, deep purple pavilion), with a cyan edge light on the left and
 * a pink one on the right, so it reads as a glossy 3D object at any size.
 *
 * `animated` adds a rotating radar sweep and a twinkling spark (boot screen). Ids are per instance (useId),
 * because the header, the boot screen and the celebration can all render a mark at once.
 */
export function Mark({ size = 32, className = '', animated = false }) {
  const id = useId().replace(/:/g, '');
  const u = (n) => `url(#${id}-${n})`;
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} className={`mark ${animated ? 'mark-animated' : ''} ${className}`} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={`${id}-ring`} x1="4" y1="28" x2="28" y2="6" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#6E54FF" />
          <stop offset="0.55" stopColor="#85E6FF" />
          <stop offset="1" stopColor="#FF8EE4" />
        </linearGradient>
        <radialGradient id={`${id}-sweep`} cx="16" cy="17" r="13" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#85E6FF" stopOpacity="0" />
          <stop offset="1" stopColor="#85E6FF" stopOpacity="0.45" />
        </radialGradient>
        <linearGradient id={`${id}-table`} x1="11" y1="9.5" x2="21" y2="15" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#FFFFFF" />
          <stop offset="0.45" stopColor="#DDD7FE" />
          <stop offset="1" stopColor="#A898FF" />
        </linearGradient>
        <linearGradient id={`${id}-pav`} x1="8" y1="14" x2="22" y2="27" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#8B74FF" />
          <stop offset="0.5" stopColor="#6E54FF" />
          <stop offset="1" stopColor="#2A0F86" />
        </linearGradient>
        <linearGradient id={`${id}-spark`} x1="23" y1="2" x2="30" y2="10" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#FFE3B0" />
          <stop offset="0.5" stopColor="#FFAE45" />
          <stop offset="1" stopColor="#FF8EE4" />
        </linearGradient>
      </defs>

      {/* radar: faint inner ring, sweep wedge, outer ring broken open at the top right */}
      <circle className="mark-inner" cx="16" cy="17" r="8.6" fill="none" stroke="#85E6FF" strokeOpacity="0.28" strokeWidth="0.9" />
      <path className="mark-sweep" d="M16 17 L16 4 A13 13 0 0 1 27.26 10.5 Z" fill={u('sweep')} />
      <path className="mark-ring" d="M24.36 7.04 A13 13 0 1 1 18.6 4.26" fill="none" stroke={u('ring')} strokeWidth="2" strokeLinecap="round" />

      {/* the gem: crown (three facets) over a pavilion (three facets) meeting at the culet */}
      <g className="mark-gem" strokeLinejoin="round">
        <path d="M7.4 14.4 L11.2 9.6 L13.4 14.4 Z" fill="#9A87FF" />
        <path d="M11.2 9.6 L20.8 9.6 L18.6 14.4 L13.4 14.4 Z" fill={u('table')} />
        <path d="M20.8 9.6 L24.6 14.4 L18.6 14.4 Z" fill="#C4B8FF" />
        <path d="M7.4 14.4 L13.4 14.4 L16 26.6 Z" fill={u('pav')} />
        <path d="M13.4 14.4 L18.6 14.4 L16 26.6 Z" fill="#6E54FF" />
        <path d="M18.6 14.4 L24.6 14.4 L16 26.6 Z" fill="#3B1CB0" />
        {/* edge lights: cyan from the left, pink from the right */}
        <path d="M7.4 14.4 L16 26.6" stroke="#85E6FF" strokeWidth="0.8" strokeLinecap="round" fill="none" />
        <path d="M24.6 14.4 L16 26.6" stroke="#FF8EE4" strokeWidth="0.8" strokeLinecap="round" fill="none" />
        <path d="M7.4 14.4 L24.6 14.4" stroke="#FFFFFF" strokeOpacity="0.55" strokeWidth="0.5" fill="none" />
        {/* specular glint */}
        <path d="M12.6 10.6 L15.4 10.6 L14.2 12.4 Z" fill="#FFFFFF" />
      </g>

      {/* the breakout spark */}
      <path className="mark-spark" d="M26.6 1.6 L27.7 4.6 L30.7 5.7 L27.7 6.8 L26.6 9.8 L25.5 6.8 L22.5 5.7 L25.5 4.6 Z" fill={u('spark')} />
    </svg>
  );
}

/**
 * Mark plus wordmark. The wordmark is real text so it stays readable to screen readers and search; the "2" is
 * the hinge of the journey and gets the neon gradient.
 */
export function Logo({ as: Tag = 'span', size = 32 }) {
  return (
    <span className="logo">
      <Mark size={size} />
      <Tag className="wordmark">
        Zero<span className="wm-2">2</span>
        <span className="wm-hero">Hero</span>
      </Tag>
    </span>
  );
}
