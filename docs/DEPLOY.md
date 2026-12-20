# Putting Zero2Hero on a permanent domain

Zero2Hero is a server that runs all the time: it reads the Monad chain every few seconds, keeps a SQLite
database and streams updates to visitors. Serverless hosts (Vercel, Netlify, Cloudflare Pages) only run
short-lived functions, so they can't host it. Use one of these two setups instead.

| | A. Named tunnel on your PC | B. Small always-on server (VPS) |
| --- | --- | --- |
| Cost | Free (plus the domain, about $10 a year) | About $4–6 a month (plus the domain) |
| Up when | Your PC is on and the script runs | 24/7 |
| HTTPS | Cloudflare, automatic | Cloudflare, automatic |
| Ports to open | None | None |

Both need **a domain on a free Cloudflare account**: buy one at Cloudflare Registrar (Domains > Register), or
add a domain you already own (Add a site, then change its nameservers at your registrar to the two Cloudflare
shows you). Cloudflare then handles DNS and SSL for you.

## Vercel website (permanent free address, no domain needed)

Vercel can't run the Zero2Hero server, but it can serve the website itself at a permanent
address: **https://zero2hero-monad.vercel.app** (also zero2hero-puce.vercel.app). The live data keeps coming
from the Zero2Hero server (this PC or a VPS). The page reads it directly, so Vercel's free request quota isn't
spent on live updates. If a network blocks the tunnel address, the page switches to the site's own `/api/*`,
which Vercel forwards to the server.

1. Install and log in to the Vercel CLI once: `npm i -g vercel` then `vercel login`.
2. With the server running (`node scripts/public.mjs`), publish the site:

   ```powershell
   node scripts/vercel-deploy.mjs
   ```

   It builds the site, adds `config.json` with the server's current address, and deploys it as the Vercel
   project `zero2hero` (set `ZERO2HERO_VERCEL_PROJECT` for another name).
3. From then on, `node scripts/public.mjs` re-publishes `config.json` to Vercel by itself whenever the tunnel
   address changes, so the Vercel address always works. Open pages find the new address after a few failed
   requests. Set `ZERO2HERO_VERCEL=0` to turn this off.

### With the PC off: cloud mode (free, automatic)

The Vercel deploy also publishes two free Vercel functions (`cloud/`, served at `/api/cloud/feed` and
`/api/cloud/buzz`). They read GeckoTerminal and DexScreener themselves and are cached at Vercel's edge, so all
visitors share a handful of upstream calls (every 2 minutes for the feed, every 30 minutes for the buzz board).
When the page can't reach the Zero2Hero server for a few tries, it switches to **cloud mode** by itself and
switches back when the server returns.

| | Server on | PC off (cloud mode) |
|---|---|---|
| Leaderboards (memes / tokens 24h, 7 days, market cap) | yes | yes |
| Token search, wishlist | yes | yes (DexScreener, from the browser) |
| Hot · 1h bar and disco glow, whale-buy alerts | yes | yes |
| Trackers: whale wallets, watched wallets, meme buzz 1h/24h/7d/30d | yes | yes |
| New-launch radar, tiers, S-tier siren, holder counts | yes | no (needs the server's chain indexer) |
| Dev alerts (dev buying / selling / sending tokens) | yes | no (needs the server's chain indexer) |

No API keys are needed. X / Twitter mention counts are not available: X has no free API for reading them.
For the full radar 24/7, run the server on a VPS (setup B below) and point Vercel at it with
`node scripts/vercel-deploy.mjs https://your-server-address`.

### Your own domain on the Vercel site

1. Buy a domain at any registrar (Cloudflare Registrar, Namecheap, Porkbun...).
2. Vercel dashboard > project **zero2hero** > **Settings > Domains** > add `zero2hero.yourdomain.com` (or the
   bare domain).
3. At the registrar's DNS, add the record Vercel shows: for a subdomain a `CNAME` to `cname.vercel-dns.com`;
   for the bare domain an `A` record to `76.76.21.21`. Vercel issues the HTTPS certificate by itself within
   minutes.
4. Pages on the new domain work straight away (the page uses the address it was opened from).

## Create the tunnel (both setups)

1. In the Cloudflare dashboard open **Zero Trust > Networks > Tunnels > Create a tunnel**, pick **Cloudflared**
   and name it `zero2hero`.
2. Cloudflare shows an install command containing a long **token** (it starts with `eyJ`). Copy only the token.
   Treat it like a password.
3. Under **Public hostnames**, add one: subdomain (for example `app` or leave empty), your domain, type
   **HTTP**, and the URL:
   - setup A: `127.0.0.1:8787`
   - setup B: `app:8787`

   Cloudflare creates the DNS record and the certificate automatically.

## A. Named tunnel on your PC

1. Save the token in `data/tunnel-token.txt` (one line, nothing else). `data/` is never committed to git.
2. Optionally save your address in `data/domain.txt`, for example `https://zero2hero.example.com`, so the
   startup banner shows it.
3. Start it as usual:

   ```powershell
   node scripts/public.mjs
   ```

   With a token present it runs your named tunnel instead of a random trycloudflare link. Delete
   `data/tunnel-token.txt` to go back to quick tunnels.

**Start it automatically when Windows starts** (runs in the background, logs to `data/live.log`). In PowerShell,
from the project folder:

```powershell
schtasks /Create /TN "Zero2Hero live" /SC ONLOGON /RL LIMITED /TR "\"$PWD\scripts\start-live.cmd\""
```

Remove it with `schtasks /Delete /TN "Zero2Hero live" /F`. Also set Windows not to sleep while plugged in
(Settings > System > Power), or the site goes down when the PC sleeps.

## B. Small always-on server (VPS)

Any Linux VPS with 1 GB of RAM works (Hetzner, DigitalOcean, Vultr, Oracle's free tier…).

1. Install Docker (`curl -fsSL https://get.docker.com | sh`).
2. Get the code: `git clone https://github.com/growthmindsetgg/Zero2Hero.git && cd Zero2Hero`
3. Create a file named `.env` containing `TUNNEL_TOKEN=` followed by your token.
4. Start it: `docker compose up -d --build`

It restarts on its own after crashes and reboots. Update later with
`git pull && docker compose up -d --build`. The database lives in the `zero2hero-data` Docker volume.

## Checks after going live

- Open your domain: the page title is "Zero2Hero · Monad launch radar".
- Visitors can't change anything: `curl -X POST https://your.domain/api/simulate -d "{}"` must answer 403.
- Settings, filters and pinned hits are kept in each visitor's own browser.

## Notes

- Test alerts (the demo buttons) only work on the computer running Zero2Hero itself. Through a domain, every
  visitor is read-only by design.
- Cloudflare compresses responses and adds HTTPS; no extra configuration is needed in the app.
- Environment variables: `MONKING_PORT` (default 8787), `HOST` (default 127.0.0.1; the Docker image uses
  0.0.0.0), `BACKFILL_HOURS` / `MINT_BACKFILL_HOURS` (history loaded at start), `MONKING_TRANSPORT`
  (`sse` or `poll`), `ZERO2HERO_TUNNEL_TOKEN` and `ZERO2HERO_PUBLIC_URL` (named tunnel, setup A).
