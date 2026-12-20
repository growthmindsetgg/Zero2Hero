// One process-wide event bus.
//   'sse'   -> { type, data } messages fanned out to every open browser (see index.js)
//   'alert' -> { type: 'hit' | 'hit_upgrade' | 'graduated' | 'migrated' | 'dex_paid', token, ... }
// The Telegram bot will subscribe to 'alert' later; nothing else needs to change.
import { EventEmitter } from 'node:events';

export const bus = new EventEmitter();
bus.setMaxListeners(100);
