import { useSaved } from '../lib/saved.js';

/** Add / remove a token from this browser's wishlist. */
export function Star({ token, size = 16 }) {
  const [, w] = useSaved('wishlist');
  const on = w.has(token.address);
  return (
    <button
      type="button"
      className={`star ${on ? 'on' : ''}`}
      aria-pressed={on}
      aria-label={on ? `Remove ${token.symbol || 'token'} from wishlist` : `Add ${token.symbol || 'token'} to wishlist`}
      title={on ? 'In your wishlist (click to remove)' : 'Add to wishlist'}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        w.toggle(token);
      }}
    >
      <svg viewBox="0 0 20 20" width={size} height={size} aria-hidden="true">
        <path d="m10 1.8 2.5 5.3 5.8.7-4.3 4 1.1 5.7L10 14.7l-5.1 2.8L6 11.8l-4.3-4 5.8-.7z" fill={on ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
    </button>
  );
}
