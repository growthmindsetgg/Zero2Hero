// One shared clock for "how long ago" labels. Each label subscribes on its own and re-renders only when its
// own text changes, so the rest of the page does not re-render every tick. The clock stops while the tab
// is hidden (nobody can see the labels) and catches up as soon as it is shown again.
import { useSyncExternalStore } from 'react';

const TICK_MS = 2000;
let skew = 0; // server time minus this computer's time
let now = Date.now();
let timer = null;
const listeners = new Set();

function tick() {
  now = Date.now() + skew;
  for (const l of listeners) l();
}

function run() {
  clearInterval(timer);
  timer = null;
  if (!listeners.size || document.hidden) return;
  tick();
  timer = setInterval(tick, TICK_MS);
}

if (typeof document !== 'undefined') document.addEventListener('visibilitychange', run);

function subscribe(listener) {
  listeners.add(listener);
  if (listeners.size === 1) run();
  return () => {
    listeners.delete(listener);
    if (!listeners.size) run();
  };
}

/** Use the server's clock, so ages match what the server measures. */
export function setClockSkew(ms) {
  if (ms === skew) return;
  skew = ms;
  tick();
}

/** The current time (server clock), as of the last tick. */
export const clockNow = () => now;

/**
 * `select(now)` on every tick; the component re-renders only when the result changes, so return a string,
 * number or boolean.
 */
export function useClock(select) {
  return useSyncExternalStore(subscribe, () => select(now));
}
