// GET /api/cloud/buzz : activity leaders for 1h / 24h / 7d / 30d, trends, social links. Refreshed every 30 minutes.
import { buildBuzz, handler } from './core.js';
export default handler(() => buildBuzz(), { maxAge: 1800, stale: 7200 });
