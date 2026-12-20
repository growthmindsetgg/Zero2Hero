// GET /api/cloud/feed : leaderboards, hot tokens (1h), big buys, whale wallets. Refreshed at most every 2 minutes.
import { buildFeed, handler } from './core.js';
export default handler(() => buildFeed(), { maxAge: 120, stale: 900 });
