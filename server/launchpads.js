// Launchpad registry: display info for badges. `hue` drives the badge color in the UI (OKLCH hue angle).
// Unknown launcher contracts are registered at runtime (registerLaunchpad) so you can still filter by them.
import { bus } from './bus.js';
import { store } from './db.js';

export const LAUNCHPADS = {
  nadfun: { name: 'nad.fun', url: 'https://nad.fun/tokens/{address}', hue: 300 },
  bonad: { name: 'bonad.fun', hue: 200 },
  memetok: { name: 'MemeTok', hue: 20 },
  smth: { name: 'Something', hue: 150 },
  tokenmill: { name: 'LFJ Token Mill', hue: 50 },
  kuru: { name: 'Kuru', hue: 100 },
  direct: { name: 'Direct deploy', hue: 250 },
  'unlisted-d674': { name: 'Unlisted launchpad 0xd674', url: 'https://monadscan.com/address/0xd6747840d894697dc9e7e1c5f811036afd341b58', hue: 340, unlabelled: true },
  ...store.getKv('launchpads.extra', {}),
};

// Ids that were registered at runtime before we knew they belong to one launchpad.
export const ALIASES = { 'via-275c42f7': 'unlisted-d674', 'via-d6747840': 'unlisted-d674' };
for (const id of Object.keys(ALIASES)) delete LAUNCHPADS[id];

export function registerLaunchpad(id, info) {
  if (LAUNCHPADS[id]) return LAUNCHPADS[id];
  LAUNCHPADS[id] = info;
  store.setKv('launchpads.extra', { ...store.getKv('launchpads.extra', {}), [id]: info });
  bus.emit('sse', { type: 'launchpads', data: LAUNCHPADS });
  return info;
}
