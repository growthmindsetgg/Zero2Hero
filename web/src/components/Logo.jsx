import { useId } from 'react';

/**
 * Zero2Hero mark: a cold steel "0" that breaks open at the top right, and a streak that rises out of it
 * through the gap, warming from teal to gold and ending in a gold star. The colours are the tier ladder,
 * D (cold) to S (gold), so the mark tells the same story as the radar.
 */
export function Mark({ size = 32, className = '' }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} className={`mark ${className}`} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={`${id}-zero`} x1="5" y1="9" x2="23" y2="27" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#b9c6ea" />
          <stop offset="1" stopColor="#5a6a94" />
        </linearGradient>
        <linearGradient id={`${id}-rise`} x1="9.5" y1="22.5" x2="23" y2="9" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#2ec4b6" />
          <stop offset="0.55" stopColor="#ff7a45" />
          <stop offset="1" stopColor="#ffc233" />
        </linearGradient>
      </defs>
      <path className="mark-zero" d="M22.86 16.44A9 9 0 1 1 15.56 9.14" fill="none" stroke={`url(#${id}-zero)`} strokeWidth="3.6" strokeLinecap="round" />
      <path className="mark-rise" d="M9.5 22.5 22 10" fill="none" stroke={`url(#${id}-rise)`} strokeWidth="3.6" strokeLinecap="round" />
      <path className="mark-star" d="M25 1.2 26.6 5.4 30.8 7 26.6 8.6 25 12.8 23.4 8.6 19.2 7 23.4 5.4Z" fill="#ffc233" />
    </svg>
  );
}

/** Mark plus wordmark. The wordmark is real text so it stays readable to screen readers and search. */
export function Logo({ as: Tag = 'span', size = 32 }) {
  return (
    <span className="logo">
      <Mark size={size} />
      <Tag className="wordmark">Zero2Hero</Tag>
    </span>
  );
}
