// The server's own settings, persisted in SQLite. The website keeps each visitor's filters in their own
// browser; these are the owner's, which the server evaluates for alerts (the Telegram bot, later, reads them).
// They can be changed only from this computer (see isPublic in index.js).
import { store } from './db.js';
import { DEFAULT_SETTINGS, applySettings } from '../shared/settings.js';

export { DEFAULT_SETTINGS };

let current = applySettings(DEFAULT_SETTINGS, store.getKv('settings', {}));

export function getSettings() {
  return current;
}

export function updateSettings(patch) {
  current = applySettings(current, patch);
  store.setKv('settings', current);
  return current;
}

export function resetSettings() {
  current = structuredClone(DEFAULT_SETTINGS);
  store.setKv('settings', current);
  return current;
}
