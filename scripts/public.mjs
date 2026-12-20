// Puts Zero2Hero on the internet from this computer.
// Builds the site, serves it with the API on 127.0.0.1:8787, and opens a Cloudflare quick tunnel to it.
// Prints the public https link (also saved to data/public-url.txt). Restarts either part if it stops.
// Run: npm run public        (Ctrl+C stops both)
//
// Visitors through the tunnel are read-only: their filters live in their own browser (see isPublic in
// server/index.js). A quick tunnel's address changes every time the tunnel restarts.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PORT = process.env.MONKING_PORT || '8787';
const CLOUDFLARED =
  process.env.CLOUDFLARED ||
  ['C:\\Program Files (x86)\\cloudflared\\cloudflared.exe', 'C:\\Program Files\\cloudflared\\cloudflared.exe'].find((p) => existsSync(p)) ||
  'cloudflared';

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

keep('tunnel', CLOUDFLARED, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${PORT}`], {
  onLine: (line) => {
    const m = line.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
    if (!m) return;
    mkdirSync(`${ROOT}/data`, { recursive: true });
    writeFileSync(`${ROOT}/data/public-url.txt`, m[0] + '\n');
    const bar = '='.repeat(m[0].length + 24);
    console.log(`\n${bar}\n  Zero2Hero is live at  ${m[0]}\n${bar}\n`);
  },
});

const stop = () => {
  stopping = true;
  for (const p of children) p.kill();
  setTimeout(() => process.exit(0), 500);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
