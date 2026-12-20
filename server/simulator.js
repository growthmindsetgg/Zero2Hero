// Demo / test injector. Every simulated token carries `sim: true` and shows a "Demo" tag in the UI,
// so it can never be mistaken for a real launch.
import { upsertToken, recordEvent, getToken } from './engine.js';
import { getSettings } from './settings.js';
import { LAUNCHPADS } from './launchpads.js';

const SYLL = ['mon', 'nad', 'purr', 'chog', 'molan', 'gm', 'zap', 'blob', 'frog', 'moyaki', 'salmon', 'ape', 'kek', 'doge', 'wif', 'pepe', 'rug', 'moon', 'bonk', 'turbo'];
const NAMES = ['King', 'Cat', 'Inu', 'Dog', 'AI', 'Coin', 'Fun', 'Wizard', 'Hat', 'Lord', 'Bro', 'Pump', 'Party', 'Club'];
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const hex = (n) => Array.from({ length: n }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');

function fakeAddress() {
  return '0x' + hex(36) + '7777'; // nad.fun-style vanity suffix, purely cosmetic
}

const padKeys = () => Object.keys(LAUNCHPADS);
const live = new Map(); // address -> growth profile

export function simLaunch(overrides = {}) {
  const a = pick(SYLL);
  const b = pick(NAMES);
  const name = `${a[0].toUpperCase()}${a.slice(1)} ${b}`;
  const symbol = (a.slice(0, 3) + b.slice(0, 2)).toUpperCase();
  const t = upsertToken({
    address: fakeAddress(),
    name,
    symbol,
    launchpad: pick(padKeys()),
    creator: '0x' + hex(40),
    createdAt: Date.now(),
    status: 'curve',
    mcapUsd: rnd(3000, 6000),
    priceUsd: rnd(0.000002, 0.00001),
    liquidityUsd: rnd(1500, 4000),
    holders: Math.floor(rnd(1, 8)),
    vol: { m5: rnd(50, 800), h1: rnd(50, 800), h24: rnd(50, 800) },
    txns: { h1: { buys: Math.floor(rnd(1, 10)), sells: Math.floor(rnd(0, 4)) } },
    curveProgress: rnd(0.5, 4),
    sim: true,
    ...overrides,
  });
  live.set(t.address, { drift: rnd(-0.02, 0.06), vol: rnd(0.3, 1.5) });
  return t;
}

/** A token sitting at `multiple` x of every enabled filter. multiple 1.2 = barely passing, 12+ = S tier. */
export function simHit(multiple = 1.3, overrides = {}) {
  const f = getSettings().filters;
  const m = multiple;
  const vol = { m5: 0, h1: 0, h24: 0 };
  vol[f.volume.window] = Math.max(f.volume.min, 1000) * m * rnd(1, 1.05);
  if (f.volume.window !== 'h24') vol.h24 = vol[f.volume.window] * 3;
  if (f.volume.window !== 'h1') vol.h1 = vol.h24 / 4;
  vol.m5 = vol.h1 / 10;
  return simLaunch({
    createdAt: Date.now() - rnd(4, 40) * 60_000,
    mcapUsd: Math.max(f.mcap.min, 1000) * m * rnd(1, 1.05),
    holders: Math.ceil(Math.max(f.holders.min, 10) * m * rnd(1, 1.05)),
    liquidityUsd: Math.max(f.liquidity.min, 1000) * m * rnd(1, 1.05),
    vol,
    txns: { h1: { buys: Math.floor(60 * m), sells: Math.floor(30 * m) } },
    curveProgress: Math.min(99, 30 + 10 * m),
    ...overrides,
  });
}

/** Fails the user's filters but trips several Zero2Hero logic signals. */
export function simSmart() {
  return simLaunch({
    createdAt: Date.now() - 12 * 60_000,
    mcapUsd: 14000,
    holders: 45,
    liquidityUsd: 6000,
    vol: { m5: 3500, h1: 9000, h24: 9000 },
    txns: { h1: { buys: 70, sells: 14 } },
    curveProgress: 76,
  });
}

function latestSim() {
  for (const a of [...live.keys()].reverse()) if (getToken(a)) return getToken(a);
  return simLaunch();
}

export function simEvent(type) {
  const t = latestSim();
  if (type === 'graduated') recordEvent('graduated', t.address, { sim: true, curveProgress: 100 });
  else if (type === 'migrated') recordEvent('migrated', t.address, { sim: true, dex: 'Uniswap V3', pool: '0x' + hex(40) });
  else if (type === 'dex_paid') recordEvent('dex_paid', t.address, { sim: true, kind: 'tokenProfile' });
  return t;
}

// Gentle random walk for simulated tokens so the feed looks alive.
setInterval(() => {
  for (const [a, p] of live) {
    const t = getToken(a);
    if (!t) {
      live.delete(a);
      continue;
    }
    const g = 1 + p.drift + rnd(-0.04, 0.04);
    const v = (t.vol.m5 ?? 0) * rnd(0.7, 1.4) * p.vol;
    upsertToken({
      address: a,
      mcapUsd: Math.max(1500, t.mcapUsd * g),
      liquidityUsd: Math.max(800, (t.liquidityUsd ?? 0) * (1 + (g - 1) / 2)),
      holders: Math.max(1, (t.holders ?? 0) + Math.floor(rnd(-1, 3 + p.drift * 60))),
      vol: { m5: v, h1: (t.vol.h1 ?? 0) + v / 12, h24: (t.vol.h24 ?? 0) + v / 12 },
      curveProgress: t.status === 'curve' ? Math.min(100, (t.curveProgress ?? 0) + Math.max(0, p.drift * 4)) : t.curveProgress,
    });
    if (Date.now() - t.createdAt > 30 * 60_000 && Math.random() < 0.05) live.delete(a);
  }
}, 5000).unref();

let streamTimer = null;
export function setStream(on) {
  clearInterval(streamTimer);
  streamTimer = on ? setInterval(() => simLaunch(), 4000) : null;
  return !!streamTimer;
}
export const streamOn = () => !!streamTimer;
