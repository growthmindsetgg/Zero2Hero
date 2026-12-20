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
