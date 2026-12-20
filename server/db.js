// Persistence: Node's built-in SQLite (node:sqlite), no native modules needed.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DB_PATH = process.env.MONKING_DB || resolve(root, 'data', 'monking.db');
mkdirSync(dirname(DB_PATH), { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA busy_timeout = 3000; -- a second process on the same file waits briefly instead of failing at once

  CREATE TABLE IF NOT EXISTS tokens (
    address      TEXT PRIMARY KEY,
    data         TEXT NOT NULL,          -- JSON blob of the token record
    created_at   INTEGER NOT NULL,       -- unix ms
    updated_at   INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS tokens_created ON tokens(created_at DESC);

  CREATE TABLE IF NOT EXISTS events (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    type     TEXT NOT NULL,               -- graduated | migrated | dex_paid | hit | launch
    token    TEXT NOT NULL,
    data     TEXT NOT NULL,
    ts       INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS events_ts ON events(ts DESC);
  CREATE UNIQUE INDEX IF NOT EXISTS events_once ON events(type, token) WHERE type IN ('graduated','migrated','dex_paid');

  CREATE TABLE IF NOT EXISTS hits (
    token        TEXT PRIMARY KEY,
    data         TEXT NOT NULL,           -- JSON: score, reasons, firstHitAt, acked, dismissed
    updated_at   INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS kv (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

const q = {
  upsertToken: db.prepare(`INSERT INTO tokens(address, data, created_at, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(address) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`),
  recentTokens: db.prepare(`SELECT data FROM tokens WHERE created_at >= ? ORDER BY created_at DESC LIMIT ?`),
  tokenByAddress: db.prepare(`SELECT data FROM tokens WHERE address = ?`),
  insertEvent: db.prepare(`INSERT OR IGNORE INTO events(type, token, data, ts) VALUES (?, ?, ?, ?)`),
  recentEvents: db.prepare(`SELECT id, type, token, data, ts FROM events ORDER BY ts DESC LIMIT ?`),
  upsertHit: db.prepare(`INSERT INTO hits(token, data, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(token) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`),
  allHits: db.prepare(`SELECT data FROM hits`),
  deleteHit: db.prepare(`DELETE FROM hits WHERE token = ?`),
  deleteToken: db.prepare(`DELETE FROM tokens WHERE address = ?`),
  getKv: db.prepare(`SELECT value FROM kv WHERE key = ?`),
  setKv: db.prepare(`INSERT INTO kv(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`),
  // tokens still pinned are kept (engine.prune drops their hit first, once it has gone stale)
  pruneTokens: db.prepare(`DELETE FROM tokens WHERE created_at < ? AND address NOT IN (SELECT token FROM hits)`),
  pruneHits: db.prepare(`DELETE FROM hits WHERE token NOT IN (SELECT address FROM tokens)`),
  pruneEvents: db.prepare(`DELETE FROM events WHERE ts < ?`),
};

export const store = {
  saveToken(t) {
    q.upsertToken.run(t.address, JSON.stringify(t), t.createdAt, Date.now());
  },
  loadTokens(sinceMs, limit = 5000) {
    return q.recentTokens.all(sinceMs, limit).map((r) => JSON.parse(r.data));
  },
  loadToken(address) {
    const row = q.tokenByAddress.get(address);
    return row ? JSON.parse(row.data) : null;
  },
  /** Returns true if this event is new (one-shot event types are deduplicated). */
  addEvent(type, token, data, ts = Date.now()) {
    const res = q.insertEvent.run(type, token, JSON.stringify(data), ts);
    return res.changes > 0 ? Number(res.lastInsertRowid) : 0;
  },
  recentEvents(limit = 100) {
    return q.recentEvents.all(limit).map((r) => ({ id: r.id, type: r.type, token: r.token, ts: r.ts, ...JSON.parse(r.data) }));
  },
  saveHit(h) {
    q.upsertHit.run(h.token, JSON.stringify(h), Date.now());
  },
  loadHits() {
    return q.allHits.all().map((r) => JSON.parse(r.data));
  },
  deleteToken(address) {
    q.deleteToken.run(address);
  },
  deleteHit(token) {
    q.deleteHit.run(token);
  },
  getKv(key, fallback) {
    const row = q.getKv.get(key);
    return row ? JSON.parse(row.value) : fallback;
  },
  setKv(key, value) {
    q.setKv.run(key, JSON.stringify(value));
  },
  prune(olderThanMs) {
    q.pruneTokens.run(olderThanMs);
    q.pruneHits.run(); // hit rows whose token is gone would otherwise stay forever
    q.pruneEvents.run(olderThanMs);
  },
};
