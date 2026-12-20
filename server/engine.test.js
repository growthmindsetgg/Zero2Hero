import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.MONKING_DB = ':memory:';
const { bus } = await import('./bus.js');
const { upsertToken, recordEvent } = await import('./engine.js');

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
