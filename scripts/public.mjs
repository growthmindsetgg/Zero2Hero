// Puts Zero2Hero on the internet from this computer.
// Builds the site, serves it with the API on 127.0.0.1:8787, and opens a Cloudflare quick tunnel to it.
// Prints the public https link (also saved to data/public-url.txt). Restarts either part if it stops.
// Run: npm run public        (Ctrl+C stops both)
//
// Visitors through the tunnel are read-only: their filters live in their own browser (see isPublic in
// server/index.js).
//
// Two kinds of tunnel:
//   quick tunnel (default)  a random https://….trycloudflare.com address that changes on every restart.
//   named tunnel            your own permanent domain. Create a tunnel in the Cloudflare dashboard (Zero Trust >
//                           Networks > Tunnels), point its public hostname at http://127.0.0.1:8787, and put its
//                           token in data/tunnel-token.txt (or the ZERO2HERO_TUNNEL_TOKEN environment variable).
//                           Optionally put the address in data/domain.txt or ZERO2HERO_PUBLIC_URL for the banner.
//                           See docs/DEPLOY.md.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PORT = process.env.MONKING_PORT || '8787';
const CLOUDFLARED =
  process.env.CLOUDFLARED ||
  ['C:\\Program Files (x86)\\cloudflared\\cloudflared.exe', 'C:\\Program Files\\cloudflared\\cloudflared.exe', join(homedir(), 'tools', 'cloudflared', 'cloudflared.exe')].find((p) => existsSync(p)) ||
  'cloudflared';

const readData = (name) => {
  try {
    return readFileSync(`${ROOT}/data/${name}`, 'utf8').trim();
  } catch {
    return '';
  }
};
// A named tunnel's token is a secret: it is passed to cloudflared in its environment, never on the command line.
const TUNNEL_TOKEN = process.env.ZERO2HERO_TUNNEL_TOKEN || readData('tunnel-token.txt');
const FIXED_URL = process.env.ZERO2HERO_PUBLIC_URL || readData('domain.txt'); // e.g. https://zero2hero.example.com

function banner(url) {
  const bar = '='.repeat(url.length + 24);
  console.log(`\n${bar}\n  Zero2Hero is live at  ${url}\n${bar}\n`);
}

// The Vercel copy of the site (scripts/vercel-deploy.mjs) needs to know this server's address. Once it has been
// deployed (or with ZERO2HERO_VERCEL=1), re-publish it whenever the address changes.
const VERCEL_ON = process.env.ZERO2HERO_VERCEL === '1' || (process.env.ZERO2HERO_VERCEL !== '0' && existsSync(`${ROOT}.vercel-site/.vercel/project.json`));
let vercelFor = '';
function publishToVercel(url) {
  if (!VERCEL_ON || !/^https:\/\//.test(url) || url === vercelFor) return;
  vercelFor = url;
  const p = spawn(process.execPath, ['scripts/vercel-deploy.mjs', url, '--no-build'], { cwd: ROOT, stdio: 'inherit' });
  p.on('exit', (code) => {
    if (code) vercelFor = ''; // try again with the next address
  });
}

if (!process.argv.includes('--no-build')) {
  const r = spawnSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--config', 'web/vite.config.js'], { cwd: ROOT, stdio: 'inherit' });
  if (r.status) process.exit(r.status);
}

let stopping = false;
const children = new Set();

/** Run a process and restart it when it exits, backing off if it keeps failing fast. */
function keep(name, cmd, args, { env, onLine } = {}) {
  let delay = 1000;
  const start = () => {
    const startedAt = Date.now();
    const p = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    children.add(p);
    for (const [stream, out] of [[p.stdout, process.stdout], [p.stderr, process.stderr]]) {
      let buf = '';
      stream.on('data', (d) => {
        out.write(d);
        if (!onLine) return;
        buf += d;
        const lines = buf.split('\n');
        buf = lines.pop();
        lines.forEach(onLine);
      });
    }
    p.on('error', (e) => console.error(`[public] could not start ${name}: ${e.message}`));
    p.on('exit', (code) => {
      children.delete(p);
      if (stopping) return;
      delay = Date.now() - startedAt > 60_000 ? 1000 : Math.min(delay * 2, 30_000);
      console.error(`[public] ${name} stopped (code ${code}), restarting in ${delay / 1000}s`);
      setTimeout(start, delay);
    });
  };
  start();
}

keep('server', process.execPath, ['server/index.js'], { env: { HOST: '127.0.0.1', MONKING_PORT: PORT } });

if (TUNNEL_TOKEN) {
  // Named tunnel: the hostname and its target (http://127.0.0.1:PORT) are set in the Cloudflare dashboard.
  let announced = false;
  keep('tunnel', CLOUDFLARED, ['tunnel', '--no-autoupdate', 'run'], {
    env: { TUNNEL_TOKEN },
    onLine: (line) => {
      if (announced || !/Registered tunnel connection/.test(line)) return;
      announced = true;
      banner(FIXED_URL || 'your Cloudflare tunnel hostname (named tunnel connected)');
      if (FIXED_URL) publishToVercel(FIXED_URL);
    },
  });
} else {
  keep('tunnel', CLOUDFLARED, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${PORT}`], {
    onLine: (line) => {
      const m = line.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
      if (!m) return;
      mkdirSync(`${ROOT}/data`, { recursive: true });
      writeFileSync(`${ROOT}/data/public-url.txt`, m[0] + '\n');
      banner(m[0]);
      publishToVercel(m[0]);
    },
  });
}

const stop = () => {
  stopping = true;
  for (const p of children) p.kill();
  setTimeout(() => process.exit(0), 500);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
