// Publishes the site to Vercel as static files, with /config.json naming the live-data server.
//   node scripts/vercel-deploy.mjs https://your-data-server.example   (default: the address in data/public-url.txt)
// Vercel only serves the page; the live data keeps coming from the Zero2Hero server (this PC or a VPS), which
// the page reads directly, so Vercel's request quota isn't spent on live updates. Needs the Vercel CLI, logged in
// (`vercel login`). The first run creates the Vercel project "zero2hero"; later runs reuse it (.vercel-site/.vercel).
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT = `${ROOT}.vercel-site`;
const PROJECT = process.env.ZERO2HERO_VERCEL_PROJECT || 'zero2hero';

const read = (f) => (existsSync(f) ? readFileSync(f, 'utf8').trim() : '');
const api = (process.argv[2] || read(`${ROOT}data/public-url.txt`).split('\n')[0]).replace(/\/+$/, '');
if (!/^https:\/\/[^/\s]+$/.test(api)) {
  console.error('[vercel] no data server address (pass one, or start node scripts/public.mjs first)');
  process.exit(1);
}

if (!process.argv.includes('--no-build')) {
  const r = spawnSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--config', 'web/vite.config.js'], { cwd: ROOT, stdio: 'inherit' });
  if (r.status) process.exit(r.status);
}

// Fresh copy of the built site; keep .vercel (the project link) between runs.
mkdirSync(OUT, { recursive: true });
for (const f of ['index.html', 'assets', 'config.json', 'vercel.json', 'favicon.svg', 'favicon.ico', 'apple-touch-icon.png', 'api', 'package.json']) rmSync(`${OUT}/${f}`, { recursive: true, force: true });
cpSync(`${ROOT}web/dist`, OUT, { recursive: true });
// The cloud feed (cloud/*.js) runs as Vercel functions at /api/cloud/*: it keeps the leaderboards, hot tokens,
// whale wallets and activity leaders live when the Zero2Hero server is off. Functions win over the /api rewrite.
mkdirSync(`${OUT}/api/cloud`, { recursive: true });
mkdirSync(`${OUT}/api/_shared`, { recursive: true });
for (const f of readdirSync(`${ROOT}cloud`).filter((f) => f.endsWith('.js')))
  writeFileSync(`${OUT}/api/cloud/${f}`, readFileSync(`${ROOT}cloud/${f}`, 'utf8').replaceAll("'../shared/", "'../_shared/"));
for (const f of ['toplists.js', 'spam.js', 'candles.js']) cpSync(`${ROOT}shared/${f}`, `${OUT}/api/_shared/${f}`);
writeFileSync(`${OUT}/package.json`, JSON.stringify({ private: true, type: 'module' }) + '\n');
// The site's permanent address (zero2hero-monad.vercel.app, a production domain of the project, so it follows
// every deploy and is public; zero2hero-puce.vercel.app works too): /api/* there is forwarded to the data server (see rewrites below), so a
// browser that can't reach the tunnel address, or still runs an old copy of the page, gets data through it.
// `api` stays the project's first address so copies of the page opened there before this change (whose policy
// allows only their own address) still connect; newer pages use whichever address they were opened from.
const FIRST = 'https://zero2hero-puce.vercel.app';
writeFileSync(`${OUT}/config.json`, JSON.stringify({ api: FIRST, direct: api, updatedAt: new Date().toISOString() }) + '\n');

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' https: data: blob:",
  "media-src 'self' blob: data:",
  // Any quick-tunnel host too: the tunnel address changes on every restart, and an open tab keeps the
  // policy it loaded with, so naming only today's address would strand it after the next restart.
  `connect-src 'self' ${api} https://*.trycloudflare.com https://api.dexscreener.com https://api.geckoterminal.com https://rpc.monad.xyz`,
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'none'",
].join('; ');
writeFileSync(
  `${OUT}/vercel.json`,
  JSON.stringify(
    {
      cleanUrls: true,
      rewrites: [{ source: '/api/:path*', destination: `${api}/api/:path*` }],
      headers: [
        {
          source: '/(.*)',
          headers: [
            { key: 'Content-Security-Policy', value: CSP },
            { key: 'X-Content-Type-Options', value: 'nosniff' },
            { key: 'Referrer-Policy', value: 'no-referrer' },
            { key: 'X-Frame-Options', value: 'DENY' },
            { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
          ],
        },
        { source: '/config.json', headers: [{ key: 'Cache-Control', value: 'no-store' }] },
        { source: '/api/((?!cloud/).*)', headers: [{ key: 'Cache-Control', value: 'no-store' }] },
        { source: '/', headers: [{ key: 'Cache-Control', value: 'no-cache' }] },
        { source: '/index.html', headers: [{ key: 'Cache-Control', value: 'no-cache' }] },
        { source: '/assets/(.*)', headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }] },
      ],
    },
    null,
    2,
  ),
);

const vercel = process.platform === 'win32' ? 'vercel.cmd' : 'vercel';
const run = (args) => spawnSync(vercel, args, { cwd: OUT, encoding: 'utf8', shell: process.platform === 'win32' });
if (!existsSync(`${OUT}/.vercel/project.json`)) {
  const l = run(['link', '--yes', '--project', PROJECT]);
  if (l.status) {
    process.stderr.write(l.stderr || '');
    console.error('[vercel] could not link the project (is the Vercel CLI logged in? run: vercel login)');
    process.exit(1);
  }
}
console.log(`[vercel] deploying, live data from ${api}`);
const r = run(['deploy', '--prod', '--yes']);
process.stderr.write(r.stderr || '');
if (r.status) {
  console.error('[vercel] deploy failed');
  process.exit(r.status || 1);
}
const url = (r.stdout.match(/https:\/\/\S+\.vercel\.app/g) || []).pop();
console.log(`[vercel] deployed ${url ?? ''}`);
