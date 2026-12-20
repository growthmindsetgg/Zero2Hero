# Zero2Hero: Monad launch radar

Zero2Hero is a live website that lists every new token launched on Monad. Tokens that clear your filters are pinned to the top and flash until you mark them seen.

## Run it

```powershell
npm install
npm run dev
```

Open http://127.0.0.1:5173. The API server runs on port 8787, and Vite proxies `/api` to it.

For a single-process production run:

```powershell
npm run build
npm start
```

Then open http://127.0.0.1:8787.

On Windows, if PowerShell refuses `npm` ("running scripts is disabled"), use `npm.cmd` instead, or run the script with `node` directly (`node scripts/public.mjs`).

## Put it on the internet

```powershell
node scripts/public.mjs
```

This builds the site, serves it with the API on 127.0.0.1:8787, and opens a Cloudflare quick tunnel to it. The public https link is printed in a banner and saved to `data/public-url.txt`. Either part restarts by itself if it stops. Ctrl+C stops both. It needs Cloudflare's `cloudflared` (`winget install Cloudflare.cloudflared`).

- **It runs on this computer.** The site is up only while this PC is on and the script is running. Stop `npm run dev` first: both use port 8787 and the same database.
- **Permanent site: https://zero2hero-monad.vercel.app.** It stays up with this PC off: leaderboards, search, wishlist, whale alerts, the hot 1h bar and trackers switch to free Vercel cloud functions (see [docs/DEPLOY.md](docs/DEPLOY.md)); only the new-launch radar and dev alerts need the server running.
- **The link changes** every time a quick tunnel restarts. For a **permanent address**, follow [docs/DEPLOY.md](docs/DEPLOY.md): a free Vercel website (`node scripts/vercel-deploy.mjs`) that reads live data from this PC, or: either a free Cloudflare named tunnel from this PC (save its token in `data/tunnel-token.txt` and the same command uses it), or an always-on server with Docker (`docker compose up -d --build`).
- **Each visitor has their own radar.** Filters, pinned hits, Seen and Dismiss are kept in the visitor's own browser (localStorage), checked with the same rules the server uses (`shared/hits.js`). Nothing a visitor does changes anyone else's view.
- **The server is read-only to the public.** Any request that is relayed (Cloudflare adds `cf-connecting-ip`) or comes from another machine gets 403 on every change: server settings, hits and the demo. The demo buttons only show on the computer running Zero2Hero, because demo tokens appear for everyone.
- **Live updates.** Quick tunnels hold streamed responses back for tens of seconds, so pages opened through a `trycloudflare.com` link poll `/api/poll` every 2 seconds instead of streaming. Set `MONKING_TRANSPORT=sse` or `poll` to force one.

## What you see

- **On your radar** is the frozen list at the top. A token lands here when it clears your filters, when it trips enough Zero2Hero logic signals, or both. It flashes until you click **Seen**. **Dismiss** removes it. A dismissed token comes back only if its score jumps by 25 or more, or if it reaches S tier.
- **Score bar (0–100)** sits under every pinned row and shows how far past your filters the token is:
  - Each enabled minimum (market cap, volume, holders, liquidity) is scored on a log scale: 1× the threshold scores 0, and *N*× scores 100. *N* defaults to 10 and can be changed in Filters.
  - The row's score is the average of those per-metric scores.
  - Every pinned token gets a **tier** from its score, shown as a glossy letter badge on its row:

    | Tier | Score | What happens |
    | --- | --- | --- |
    | **S** | 90+ (change it in Filters, "S tier from score") | Loud siren, then a hype track (about 11 s), a full-screen 3D celebration (spinning mirror-gold S, rings, confetti, light rays), the page edge lights up and the tab title flashes "S TIER". Click or Esc closes it and fades the sound |
    | **A** | 75–89 | Fast colour sweeps, shining badge, stronger chime |
    | **B** | 55–74 | Pulses |
    | **C** | 35–54 | Gentle pulse |
    | **D** | under 35 | Slow breathe |
  - All sound is synthesised in the browser (WebAudio), so there are no audio files to download or license. Browsers only allow sound after your first click on the page, and **Sound on / Muted** in the top bar turns it all off.
  - The 3D celebration uses three.js, loaded only when the first S hit lands.
  - Flashing stays under 3 per second, and the tool respects the OS "reduce motion" setting.
- **Bot farms are hidden by default.** Some launcher contracts deploy hundreds of tokens a day, each with a new name, a ~$400 pool, one buy and no holders. A launcher contract ("Contract 0x…") or a deploying wallet with 10+ launches in 24 hours, where at most 20% show any life, counts as a farm (`shared/spam.js`). Its tokens with no traction (under 5 holders, under $100 of 24h volume, under 10 trades) are hidden from the feed and can't be pinned. Tick **Show N bot / copy-paste** to see them. A farm token that gets real activity shows again by itself. The "hide copy-paste" filter setting controls both.
- **All launches** is the full feed of new tokens. Its tabs narrow it to tokens on the bonding curve, graduated, migrated, or with DEX paid, and you can filter by launchpad or search.
- **Popups** appear for graduations, migrations, DexScreener-paid profiles and new hits. Each popup has a launchpad badge and links.

## Zero2Hero logic (situational signals)

These signals fire on their own, separate from your filters. A token is pinned as a *Zero2Hero pick* when enough of them fire at once (2 by default). Each signal can be switched off and tuned in Filters.

| Signal | Fires when |
| --- | --- |
| Volume surge | Trading in the last 5 minutes runs at 1.5× or more of the hourly pace, with at least $2k traded |
| Heavy turnover | 1h volume is at least 50% of market cap, and market cap is at least $10k |
| Buyers in control | At least 65% of 1h trades are buys, across at least 40 trades |
| Holder rush | At least 30 new holders join within 10 minutes |
| Fast bonding curve | The curve is at least 70% full within 30 minutes of launch |
| Paid DexScreener early | A profile is paid within 2 hours of launch |
| Graduated fast | The token graduates within 90 minutes of launch |

## Where the data comes from

All sources are public and need no API key.

| What | Source |
| --- | --- |
| New nad.fun launches, trades, curve progress, graduations | nad.fun V2 bonding-curve events (`Create`, `Buy`, `Sell`, `Sync`, `Graduate`) read straight from Monad RPC |
| New launches, trades, curve progress and graduations on the unlisted 0xd674 launchpad | The factory's launch and graduate events, each token's own curve contract's buy and sell events, and the curve's reserves read after every trade (see below) |
| Every other new token on Monad | Chain-wide scan for ERC-20 mints from the zero address by contracts that did not exist a block earlier. The launcher is the `to` of the creating transaction: known launchpads get their name, and unknown contracts show as "Contract 0x…" so you can filter them |
| New DEX pools | Uniswap v4 `Initialize`, plus Uniswap v2/v3, PancakeSwap, Capricorn and LFJ factory events. A pool counts as a launch only when the token itself is new |
| Holders | Counted exactly by replaying each token's Transfer logs from its creation block. Curve, pool, zero and dead addresses are excluded |
| Price, market cap, volume, buys/sells for DEX-traded tokens | DexScreener, with GeckoTerminal as fallback for pools DexScreener doesn't index (common for Uniswap v4) |
| Price, market cap, volume, buys/sells for curve tokens | Computed from the curve's own events and reserves, and the MON price (USDC-quoted curves count as $1) |
| DEX paid | DexScreener `/orders` for each young token: profile, ads and boosts |
| Images and socials | nad.fun API for nad.fun tokens, and DexScreener for the rest. A token's own `tokenURI` is never fetched |
| MON price | DexScreener WMON pairs, with CoinGecko as fallback |

On start the server silently loads the last 48 hours of launch, pool and graduation events and the last 3 hours of the chain-wide token scan. Events from history are stored without popups. Change the windows with the `BACKFILL_HOURS` and `MINT_BACKFILL_HOURS` environment variables.

Run `node scripts/verify-live.mjs` to check the decoders and sources against known real answers:
- EGG's Create event
- JAMES's graduation and NadSwap pair
- paid versus unpaid
- holder counts against nad.fun's API
- the 0xd674 curve model reproducing a real buy and a real sell, to the exact amounts
- batched holder replay matching one-token-at-a-time replay
- a 0xd674 graduation, and its Uniswap v4 pool opening at exactly the curve's final price

### Launchers we found on chain

The busiest launcher right now is not in the public protocol registry, and its source code isn't published. It shows as "Unlisted launchpad 0xd674". Its factory is `0xd674…1b58`, and `0x275c…37a4` is a router that creates a token and buys it in one transaction. Zero2Hero decodes it from on-chain data:

- **Curves.** Every token gets its own curve contract, which holds the full 1B supply. Price is quote reserve ÷ token reserve, where the quote reserve is a virtual amount plus the quote raised so far.
- **Two flavours.** Curves are quoted in MON or USDC:

  | Quote | Virtual reserve | Graduates when raised reaches | Market cap at launch | Market cap at graduation |
  | --- | --- | --- | --- | --- |
  | MON | 165k MON | 410k MON | about $1.4k | about $17k |
  | USDC | $4k | $6k or $10k | $4k | $25k or more |
- **Fees.** Each trade pays 1% protocol, a 1–5% creator tax and 0.2% treasury. Zero2Hero reads the reserves after each trade, so fees and the 3-second anti-snipe tax are always accounted for.
- **Graduation.** The factory emits a graduate event, and the remaining tokens and quote seed a Uniswap v4 pool at the curve's final price. You get a "Graduated to Uniswap V4" popup, and then DexScreener or GeckoTerminal take over the pricing.
- **Creator.** Launches are sent by a relayer wallet, so the creator shown is the deployer recorded by the curve itself.
- **Other launchers.** Unknown launcher contracts appear as "Contract 0x…" and can be filtered or excluded in Filters, under Launchpads.

### Defaults fit a quiet chain

Measured in Dec 2026, Monad is quiet. About one nad.fun launch a day, nad.fun tokens start near $550 market cap and graduate near $6.4k, and new Uniswap v4 memes sit at $2–4k with pools of $2–5k. The default filters match that:
- market cap $3k
- 1h volume $500
- 25 holders
- DEX pools need at least $1k of liquidity
- tokens still on a bonding curve need at least $500 raised

The last two are "thin market" checks, and they apply to Zero2Hero picks as well as to your filters. The $500-raised check exists because bots churn some empty curves. One token showed $9.6k of daily volume with $11 raised, and USDC-quoted curves on the 0xd674 launchpad already start at a $4k market cap. You can change both checks in Filters, under "Skip thin markets".

Raise them in Filters when activity picks up.

## Layout

```
shared/           pure logic used by both the server and the browser (unit-tested)
  filters.js      filter / score / signal logic
  hits.js         pinning rules: new hit, tier upgrade, dismiss, no longer matching
  settings.js     settings defaults and validation
server/
  index.js        HTTP API + Server-Sent Events + polling + serves the built site; public requests are read-only
  engine.js       live token set, events; also pins hits from the server's own settings (for the bot)
  settings.js     the server's own settings (for the Telegram bot), changeable only from this computer
  db.js           SQLite via node:sqlite (data/monking.db)
  bus.js          'alert' events: the Telegram bot will subscribe here
  simulator.js    demo/test injector (everything it makes is tagged Demo)
  sources/        live Monad data sources
web/src/          React UI; lib/local.js keeps each visitor's filters and hits in their browser
scripts/public.mjs  puts the site on the internet through a Cloudflare tunnel
scripts/make-icons.mjs  renders favicon.ico (16/32/48 px) and apple-touch-icon.png from web/public/favicon.svg
                    (needs `npm install --no-save sharp` first; sharp is not a dependency of the site)
```

## Testing alerts

Open **Filters**, then use **Test alerts** to inject a launch, a filter hit, a B-tier hit, an S-tier hit (siren and 3D celebration), a Zero2Hero pick, a graduation, a migration, or a DEX-paid event. Demo tokens are tagged and never mixed up with real ones. You can do the same from a terminal:

```powershell
curl.exe -X POST http://127.0.0.1:8787/api/simulate -d '{\"action\":\"s_tier\"}'
```

Run the unit tests with `npm test`.

## Telegram (later)

The server still evaluates every token against its own settings and emits `alert` events on `bus`. A Telegram bot only needs to subscribe to those events and send messages. The website's filters are per visitor and live in each browser, so the bot uses the server's settings (`PUT /api/settings`, from this computer only).
