import { num } from '../lib/format.js';

/** A signed percentage, green up / pink down. */
export function Change({ value, className = 'tm-chg' }) {
  if (value == null || !Number.isFinite(value)) return <span className={className}>–</span>;
  const up = value >= 0;
  return (
    <span className={`${className} ${up ? 'up' : 'down'}`}>
      {up ? '+' : ''}
      {Math.abs(value) >= 1000 ? num(value) : value.toFixed(Math.abs(value) >= 100 ? 0 : 1)}%
    </span>
  );
}
