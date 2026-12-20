// Live data sources. Set MONKING_OFFLINE=1 to run the site on demo data only.
import { startChain } from './chain.js';
import { startMarket } from './market.js';
import { startTopMemes } from './topmemes.js';

export async function startSources() {
  if (process.env.MONKING_OFFLINE === '1') {
    console.log('[sources] offline mode: live Monad sources disabled');
    return;
  }
  await startMarket(); // prices first so curve tokens get USD values during the backfill
  startTopMemes();
  startChain().catch((e) => console.error('[chain] stopped:', e));
}
