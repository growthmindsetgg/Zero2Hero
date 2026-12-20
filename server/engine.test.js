import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.MONKING_DB = ':memory:';
const { bus } = await import('./bus.js');
const { upsertToken, recordEvent, getToken, isPhantom } = await import('./engine.js');

function capture() {
  const alerts = [];
  const sse = [];
  const a = (e) => alerts.push(e);
  const s = (m) => m.type === 'event' && sse.push(m.data);
  bus.on('alert', a);
  bus.on('sse', s);
  return { alerts, sse, stop: () => (bus.off('alert', a), bus.off('sse', s)) };
}

const addr = (n) => '0x' + String(n).padStart(40, '0');

test('payment made 8 min ago but just detected still alerts (fresh)', () => {
  const t = addr(1);
  upsertToken({ address: t, name: 'A', symbol: 'A', createdAt: Date.now() - 3600_000 });
  const c = capture();
  recordEvent('dex_paid', t, { ts: Date.now() - 8 * 60_000, fresh: true });
  c.stop();
  assert.equal(c.alerts.length, 1);
  assert.equal(c.sse[0].silent, undefined);
});

test('same old payment on a first check (not fresh) is stored quietly', () => {
  const t = addr(2);
  upsertToken({ address: t, name: 'B', symbol: 'B', createdAt: Date.now() - 3600_000 });
  const c = capture();
  recordEvent('dex_paid', t, { ts: Date.now() - 8 * 60_000 });
  c.stop();
  assert.equal(c.alerts.length, 0);
  assert.equal(c.sse[0].silent, true);
});

test('one-shot events are recorded once', () => {
  const t = addr(3);
  upsertToken({ address: t, name: 'C', symbol: 'C', createdAt: Date.now() });
  assert.equal(recordEvent('graduated', t, { dex: 'NadSwap' }), true);
  assert.equal(recordEvent('graduated', t, { dex: 'NadSwap' }), false);
});

test('status details shown to visitors drop file paths', async () => {
  const { setStatus, getStatus } = await import('./engine.js');
  setStatus('test', false, String.raw`ENOENT: open 'C:\Users\someone\MonKing\data\x.db' and /home/someone/y`);
  assert.equal(getStatus().test.detail, "ENOENT: open '[path]' and [path]");
  setStatus('test', true, 'block 128,047,892');
  assert.equal(getStatus().test.detail, 'block 128,047,892');
});

test('tokens are sent to browsers only when something they show has changed', async () => {
  const { reevaluateAll } = await import('./engine.js');
  const sent = [];
  const s = (m) => m.type === 'tokens' && sent.push(...m.data.map((t) => t.address));
  const t = addr(4);
  upsertToken({ address: t, name: 'D', symbol: 'D', createdAt: Date.now(), mcapUsd: 1000 });
  reevaluateAll(); // first flush sends whatever is new
  bus.on('sse', s);
  reevaluateAll(); // nothing changed: nothing sent
  upsertToken({ address: t, mcapUsd: 1000, dsUpdatedAt: Date.now() }); // same numbers, only bookkeeping
  reevaluateAll();
  assert.deepEqual(sent, []);
  upsertToken({ address: t, mcapUsd: 1500 });
  reevaluateAll();
  bus.off('sse', s);
  assert.deepEqual(sent, [t]);
});

test('server bookkeeping fields are not sent to browsers', async () => {
  const { publicToken } = await import('./engine.js');
  const p = publicToken({ address: addr(5), createdAt: 0, dsUpdatedAt: 1, gtUpdatedAt: 2, updatedAt: 3, holders: 10, holderHistory: [] });
  assert.equal('dsUpdatedAt' in p || 'gtUpdatedAt' in p || 'updatedAt' in p, false);
  assert.equal(p.holders10m, 0);
});

test('the snapshot keeps real tokens even when bot farms launch far more', async () => {
  const { snapshot } = await import('./engine.js');
  const now = Date.now();
  const real = addr(900);
  upsertToken({ address: real, name: 'Real', symbol: 'REAL', createdAt: now - 3 * 3600_000 });
  for (let i = 0; i < 800; i++) upsertToken({ address: addr(1000 + i), name: 'Bot', symbol: `B${i}`, createdAt: now - i * 1000, farm: true });
  const s = snapshot();
  assert.ok(s.tokens.some((t) => t.address === real));
  assert.ok(s.tokens.filter((t) => t.farm).length <= 150);
});

test('pruning drops old tokens, and pins that have gone stale with them', async () => {
  const { prune, getToken, isPinned, reevaluateAll } = await import('./engine.js');
  const { updateSettings } = await import('./settings.js');
  updateSettings({ smart: { enabled: false }, filters: { mcap: { enabled: true, min: 100 }, volume: { enabled: false }, holders: { enabled: false }, poolLiquidity: { enabled: false }, curveRaised: { enabled: false } } });
  const now = Date.now();
  const old = addr(2001);
  const oldPinned = addr(2002);
  upsertToken({ address: old, name: 'Old', symbol: 'OLD', createdAt: now - 50 * 3600_000, mcapUsd: 1 });
  upsertToken({ address: oldPinned, name: 'Pin', symbol: 'PIN', createdAt: now - 50 * 3600_000, mcapUsd: 5000 });
  reevaluateAll();
  assert.equal(isPinned(oldPinned), true);
  prune(now);
  assert.equal(getToken(old), undefined);
  assert.ok(getToken(oldPinned)); // pinned and matched just now: kept
  prune(now + 8 * 24 * 3600_000); // a week later without matching: gone, pin included
  assert.equal(getToken(oldPinned), undefined);
  assert.equal(isPinned(oldPinned), false);
});

test('a status update for a token we do not have does not create a nameless token', () => {
  const t = addr(901);
  assert.equal(upsertToken({ address: t, holders: 12, topHolderShare: 0.4 }), undefined);
  assert.equal(upsertToken({ address: t, dsUpdatedAt: Date.now() }), undefined);
  assert.equal(getToken(t), undefined);
});

test('a source that found the launch can still create the token', () => {
  const t = addr(902);
  upsertToken({ address: t, launchpad: 'nadfun', createdAt: Date.now() - 60_000 });
  assert.equal(getToken(t).launchpad, 'nadfun');
  upsertToken({ address: t, holders: 3 }); // later status updates apply to it
  assert.equal(getToken(t).holders, 3);
});

test('records with no name, symbol or launchpad count as phantoms', () => {
  assert.equal(isPhantom({ address: addr(903), status: 'curve', holders: 0 }), true);
  assert.equal(isPhantom({ address: addr(904), symbol: 'X' }), false);
  assert.equal(isPhantom({ address: addr(905), launchpad: 'direct' }), false);
  assert.equal(isPhantom({ address: addr(906), sim: true }), false);
});
