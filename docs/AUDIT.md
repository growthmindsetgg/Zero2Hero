# Zero2Hero audit, December 2026

Scope: the server (`server/`), the shared logic (`shared/`) and the web app (`web/src/`), with the focus on things that can take the public site down, leak or corrupt data, or make it useless. Severity levels:

- **fatal:** can crash the server or blank the page for every visitor.
- **high:** a real outage or data-quality failure under normal conditions.
- **medium:** a problem under load or abuse, or slow degradation.
- **low:** hardening.

`npm audit` reports 0 vulnerabilities. No keys or secrets are in the repository or its history: every data source is public and keyless.

## Summary

| # | Severity | Finding | Status |
| --- | --- | --- | --- |
| 1 | fatal | A dex id of `__proto__` from DexScreener or GeckoTerminal turns a label into an object, and React crashes for every visitor | Fixed |
| 2 | fatal | A database write error inside the 1-second flush timer crashes the server | Fixed |
| 3 | fatal | No `uncaughtException` handler. A port clash leaves a headless process writing to the database | Fixed |
| 4 | fatal | Corrupt `localStorage` (a null hit record) white-screens the page on every load, and there is no error boundary | Fixed |
| 5 | high | Bot farms flood the feed. "Hide copy-paste" can't see them because every symbol is different | Fixed |
| 6 | high | The 600-token snapshot was a day of spam, so real tokens never reached the browser | Fixed |
| 7 | high | A rate limit reported in the JSON-RPC error body counted as a permanent refusal, so tokens were dropped for good and `getLogs` ranges were halved | Fixed |
| 8 | high | Transient RPC failures were swallowed as answers: tokens marked "old" or attributed to "Direct deploy", and lifecycle logs lost | Fixed |
| 9 | high | A slow SSE client makes the server buffer unboundedly. One IP could take all 500 stream slots | Fixed |
| 10 | medium | Every `/api/state` rebuilt and serialised the whole snapshot (a cheap DoS) | Fixed |
| 11 | medium | The poll backlog was bounded by count, not bytes | Fixed |
| 12 | medium | Server pins kept tokens in memory and in every snapshot forever. Orphan hit rows. Ever-growing bookkeeping sets | Fixed |
| 13 | medium | Feed ordering: an older token whose price moved jumped to the top of the feed | Fixed |
| 14 | medium | Enrichment starvation: DexScreener and paid checks spread over ~1000 spam tokens | Fixed |
| 15 | medium | No CSP | Fixed |
| 16 | medium | DexScreener fields passed through unvalidated | Fixed |
| 17 | low | Missing built assets returned `index.html` with 200 | Fixed |
| 18 | low | No slow-loris timeouts. Bad JSON bodies gave 500 | Fixed |
| 19 | low | Images and links in the UI trusted the server's URL checks alone | Fixed (defence in depth) |
| 20 | medium | `isPublic` is a deny-list of proxy headers | Documented, unchanged |
| 21 | low | Other items left open | See the last section |

## Details

### 1. fatal: prototype keys from third-party APIs crash every page

- **What could happen:**
  - `market.js` set `dexLabel = DEX_LABEL[d.dexId] ?? d.dexId`, and `geckoterminal.js` did the same.
  - A pair whose `dexId` is `"__proto__"` or `"constructor"` produces `Object.prototype` or a function as the label. The label is streamed to every browser and rendered as a React child in `StatusPill`.
  - React throws "Objects are not valid as a React child", and without an error boundary the whole page goes blank for everyone, on every reload, until the token is pruned 48 hours later.
- **Fix:**
  - Labels are looked up with `Object.hasOwn`. GeckoTerminal ids must be strings and are cut to 48 characters.
  - The error boundary from #4 also catches anything like it.

### 2. fatal: SQLite errors crash the server from a timer

- **What could happen:**
  - `store.saveToken` and `saveHit` run inside `flush()` on a `setInterval`. `store.prune` runs on another timer.
  - Any throw kills the process: a second copy holding the database (`npm run dev` while `npm run public` is running, which the README warns about), or a full disk. A restart costs a full chain backfill.
- **Fix:**
  - Engine writes go through `dbSafe()`, which logs at most once a minute and keeps going in memory. A failed token save is retried on its next change because `lastSaved` is not updated.
  - `PRAGMA busy_timeout = 3000` makes a briefly locked database wait instead of failing.

### 3. fatal: no last-resort handlers

- **What could happen:**
  - Only `unhandledRejection` was handled. Any synchronous throw in a timer or event handler killed the server.
  - If port 8787 was taken, `listen` failed, but the process kept running its chain sources headless and wrote to the same database.
- **Fix:**
  - `uncaughtException` is now logged. Every source loop already recovers by itself, so carrying on is the better failure mode, and `scripts/public.mjs` restarts the process if it does exit.
  - `server.on('error')` exits with a clear message such as "port 8787 is already in use".

### 4. fatal: corrupt localStorage white-screens the page

- **What could happen:** `loadHits()` accepted any JSON object. A value of `null`, a string, or a record whose `reasons.parts` isn't an array, makes `App` or `HitDeck` throw during render. That happens on every load, so the visitor's page stays blank until they clear site data by hand.
- **Fix:**
  - `sanitizeHits()` in `shared/hits.js` (tested) keeps only well-formed records keyed by their own address and repairs the fields the page reads.
  - `web/src/main.jsx` now has a small error boundary with **Reload** and **Reset my saved filters and pins** buttons.
  - Corrupt settings JSON was already handled.
  - A full or blocked storage was already handled: writes are wrapped, so the radar works for that visit.

### 5. high: bot farms flood the feed

- **What could happen:**
  - On the live database (48 h, 1,084 tokens), five launcher contracts (`0x8994…6666`, `0xd3de…6666`, `0x4ec8…6666`, `0x641c…6666`, `0xe8c6…6666`) produced about 200 tokens each, about 1,000 in all.
  - Each launcher used a rotating set of deployer wallets. Each token had a unique name and symbol, a ~$380 market cap, $0 volume, 0 holders and one buy.
  - The copy-paste rule needs the same symbol 3+ times from one launcher, so it flagged none of them. The feed was more than 98% spam.
- **Fix:** new pure module `shared/spam.js`, tested in `server/spam.test.js`.
  - **Which launchers are judged:** only launchers we can't name, meaning runtime-registered "Contract 0x…" launchers and direct deploys. They are grouped both by launcher contract and by deploying wallet. nad.fun, the 0xd674 launchpad and other known pads are never judged.
  - **What makes a farm:** a group with 10 or more launches in 24 hours, of which at most 20% show traction. Traction means 5+ holders, $100+ of 24h volume, or 10+ trades.
  - **Which tokens are flagged:** a farm's tokens that have no traction get `farm: true`. The flag is recomputed every 30 s (`markSpam()` in `chain.js`) and set at once on a new token from a known farm. It clears by itself when a token gains traction, so the token reappears and can be pinned.
  - **Effect on the feed:** flagged tokens are hidden, together with copy-paste tokens, behind the existing toggle, now labelled "Show N bot / copy-paste". Tab counts exclude hidden tokens, and the empty feed explains why it is empty.
  - **Effect on pins:** the existing `hideRepeats` filter gate now also covers farm tokens, so turning it off brings them back for pins too.
  - **Data:** nothing is deleted.
  - **Check against the live database:** this flags 1,070 of 1,084 tokens. All five farm launchers are caught, plus one copy-paste launcher. What's left is 2 direct deploys, 4 tokens from a small launcher below the threshold, and 8 others.
  - **Busy real launchpads:** a busy new launchpad whose tokens actually trade is not flagged (tested).

### 6. high: the snapshot was all spam

- **What could happen:** `snapshot()` sent the 600 newest tokens, which at about 1,000 farm tokens a day covered under a day. Every real token older than that never reached a browser, so hiding spam in the page alone would have left an empty feed.
- **Fix:** the snapshot takes the newest 600 unflagged tokens plus at most 150 flagged ones, so the toggle still has something to show, plus every pinned token.

### 7. high: rate limits in the JSON-RPC error body

- **What could happen:**
  - Some public endpoints refuse with a JSON-RPC error body ("rate limit exceeded", "request limit reached", `-32005`) and HTTP 200.
  - `rpc()` treated any error matching `/exceed|invalid|range/` as deterministic: no retry, and not marked transient.
  - `erc20Meta` then read "no such function", so the token went into `knownOld` and was never seen again.
  - `getLogs` read it as a range refusal and permanently halved the wide endpoint's block range.
- **Fix:**
  - Rate-limit errors, whether HTTP 429 or in the body, are now transient with no `.rpc` field.
  - Each endpoint gets a growing cooldown: 1 s, doubling up to 30 s, honouring `Retry-After`, and reset on the next success.
  - The old fixed 2-second pause also stacked badly with six parallel backfill workers. That is the "pool token … rate limited" log spam.

### 8. high: transient failures swallowed as answers

- **What could happen:**
  - `findCreationBlock(...).catch(() => null)` marked a token as "older than the window" (`knownOld`) on any timeout or 429.
  - Failed transaction lookups made a launch look like a "Direct deploy".
  - A failed receipt read dropped the launcher's curve from the holder exclusions, so counts came out wrong.
  - A lifecycle log (graduation, new pool) that failed inside `tick()` was logged and lost when the cursor moved on.
  - A chain-wide mint whose lookup failed was lost, because a token rarely mints twice.
- **Fix:**
  - These calls now rethrow transient errors (`soft()`), and only definitive answers poison a token.
  - Failed lifecycle and mint logs go into a bounded retry queue: up to 2,000 entries, 20 tries each, 40 per tick, so a backlog can't stall the head loop.
  - The 0xd674 launch logs keep their existing `pendingLaunches` retry.

### 9. high: SSE memory and slot exhaustion

- **What could happen:**
  - `res.write()` ignored backpressure. A browser that stops reading (a laptop asleep, a stalled mobile network) made Node buffer every message for it, without limit.
  - A single address could open all 500 stream slots, and then everyone else got 503.
  - Writing to a stream that had errored had no `error` listener.
  - This matters as soon as the site moves off the quick tunnel to a permanent domain, where pages stream instead of polling.
- **Fix:**
  - A stream with more than 4 MB unsent is dropped. The page reconnects and reloads the state.
  - At most 6 streams per visitor address. The address is Cloudflare's `cf-connecting-ip` when the request comes from loopback or a private network address, which is where the tunnel runs: 127.0.0.1 with `npm run public`, or the cloudflared container with docker-compose. Otherwise it is the socket address, so a client on a public address can't spoof it. Without this, under docker-compose every visitor would share the tunnel container's address, and the 7th viewer would be refused.
  - Streams are cleaned up on `close` and `error`.

### 10. medium: `/api/state` was a cheap DoS

- **What could happen:** every request sorted all tokens, ran a SQLite query and serialised a 150–600 KB snapshot. A few hundred requests a second would saturate the event loop.
- **Fix:**
  - The snapshot is built and serialised at most once a second and shared.
  - It carries the sequence number it contains, so polling pages continue from there.
  - New streams get the cached snapshot plus the backlog messages after it, so nothing is skipped or doubled.

### 11. medium: poll backlog bounded only by count

- **What could happen:** 5,000 messages within 5 minutes, but one `tokens` message after a settings change can hold every token.
- **Fix:** the backlog is also capped at 32 MB of serialised data.

### 12. medium: unbounded growth

- **What could happen:**
  - The engine never pruned tokens with a server-side pin, so pins accumulated in memory, in holder tracking and in every snapshot.
  - `store.prune` deleted those tokens from SQLite but left their hit rows, so after a restart the pins vanished anyway.
  - `paidChecked` and `nadDone` in `market.js` only grew. `nadLoop` retried a token that kept failing with non-404 errors forever.
- **Fix:**
  - A pinned token is kept until it hasn't matched for 7 days, the same as browsers. Then it is pruned with its hit.
  - SQLite keeps pinned tokens and deletes orphan hits. Old pinned tokens are reloaded at boot.
  - Bookkeeping sets are pruned with the tokens, and nad.fun lookups give up after 5 failures.

### 13. medium: feed ordering

- **What could happen:** in the page's reducer, a `tokens` update for an address not yet in the list was put at the top. Older tokens outside the snapshot jumped to the top of "All launches" whenever their price ticked, and so did launches streamed during backfill.
- **Fix:**
  - Tokens are inserted by `createdAt`.
  - When the page's token cap (1,500) is reached, the oldest spam tokens are dropped first.

### 14. medium: enrichment starvation

- **What could happen:**
  - DexScreener refresh handles 90 tokens per 15 s, and the paid check about 50 a minute. Both were shared round-robin with about 1,000 farm tokens.
  - A real token's price, volume and DEX-paid status could lag by many minutes, which also delays signals.
- **Fix:**
  - Farm tokens sort last for DexScreener refreshes.
  - Farm tokens are checked for payments every 30 minutes instead of every 3–10.

### 15. medium: no Content Security Policy

- **What could happen:** no backstop if any injection ever got through.
- **Fix:** HTML responses send:

  ```
  default-src 'self'
  script-src 'self'
  style-src 'self' 'unsafe-inline' https://fonts.googleapis.com
  font-src 'self' https://fonts.gstatic.com data:
  img-src 'self' https: data: blob:
  media-src 'self' blob: data:
  connect-src 'self'
  worker-src 'self' blob:
  object-src 'none'
  base-uri 'none'
  frame-ancestors 'none'
  form-action 'none'
  ```

  - Inline style attributes are needed for the CSS variables the UI sets. Images stay open to any https host because token logos live on many.
  - Every response also gets `Cross-Origin-Resource-Policy: same-origin`.
  - Checked in a browser, including the three.js S-tier celebration: no violations.
  - **Note for the redesign:** new third-party scripts, fonts or connections must be added to `CSP` in `server/guards.js`.

### 16. medium: unvalidated DexScreener fields

- **What could happen:** `marketCap`, `dexId`, social links and payment fields were copied as-is into token records that every visitor receives, so objects, NaN or huge strings could get through.
- **Fix:**
  - Numbers must be finite. Labels are short strings.
  - Social links are limited to known types and lengths. Links were already filtered to https.

### 17. low: missing assets returned the page

- **What could happen:** after a rebuild, a tab still open from before lazy-loads an old three.js chunk name. It got `index.html` with 200, which then failed as a confusing module error.
- **Fix:**
  - Missing `/assets/*` and other paths with a file extension now get 404. Unknown routes still get the page.
  - `HEAD` sends no body.

### 18. low: request handling

- **What could happen:** there were no explicit header and body timeouts, so slow-loris connections could hold sockets. Invalid JSON or an oversized body gave a 500 with a logged stack trace.
- **Fix:**
  - `headersTimeout` is 15 s and `requestTimeout` is 30 s. Streams are not affected.
  - Bodies over 64 KB get 413, and the size is checked from `Content-Length` first. Invalid JSON gets 400.

### 19. low: URL handling in the UI

- **What could happen:** the server already keeps only https image and social URLs. Token names are escaped by React and cleaned of control and bidi characters. The page used `token.image` and the launchpad link as received.
- **Fix:**
  - `safeUrl()` in `bits.jsx` only ever uses `https:` URLs as `src` or `href`, never `javascript:` or `data:`.
  - Addresses are URL-encoded in links.
  - Avatars load with `referrerPolicy="no-referrer"`.

### 20. medium: `isPublic` is a deny-list (documented, unchanged)

- **What could happen:**
  - The public read-only rule treats a request as local only if it arrives on loopback without any proxy header (`cf-connecting-ip`, `cf-ray`, `x-forwarded-for`, `forwarded`, `x-real-ip`).
  - cloudflared always adds them, and headers can't be removed by visitors. A remote request with spoofed headers is public anyway because it isn't on loopback.
  - A different reverse proxy on the same machine that adds none of these headers would make its visitors local. They could then change server settings and run the demo.
  - Writes also need a local `Host` and `Origin` (`fromLocalPage`), which blocks other websites and DNS rebinding, and no CORS headers are sent.
- **Docker (PR 4):** the container runs with `HOST=0.0.0.0`. Requests from cloudflared arrive from the tunnel container's private address. That address isn't loopback, so they are public (read-only), as intended. So is anything reaching the published port, and docker-compose publishes none. Local changes (server settings, demo) can only be made from inside the container, for example with `docker exec` and a `node -e "fetch(...)"` call to 127.0.0.1.
- **Status:** behaviour unchanged. The guards moved to `server/guards.js` with tests, and the comment there says any other proxy must add `X-Forwarded-For`. For a permanent deployment, the safest setup is to keep cloudflared (named tunnel) in front.

### 21. Left open

- **Holder tracking load.** Every tracked token, spam included, is replayed for exact holder counts. The head loop asks for Transfer logs in chunks of 100 addresses, so about 1,000 farm tokens add about 10 `eth_getLogs` calls per tick. That is within the endpoints' limits with the new cooldowns, but it is the largest RPC cost. Holders are the main traction signal, so farm tokens are still tracked. A future option is to track them only every Nth tick.
- **Catching up after a long outage.** After the internet comes back, the head loop catches up 100 blocks per tick, about 18 minutes for a day offline. Events found meanwhile are stored quietly, so there's no flood of stale popups.
- **Launchpad registry growth.** `launchpads.extra` gains one entry per unknown launcher contract and is never pruned. That is a few dozen so far.
- **`/api/poll` and `/api/state` have no per-address rate limit.** They are cheap now (cached and sliced), and Cloudflare sits in front. If the site gets abusive traffic, add a limit keyed on `clientIp()`.
- **HSTS.** Not sent by the app. Cloudflare terminates TLS, so turn on HSTS there when the permanent domain is set up.
- **Bundle size.** The main bundle is 281 KB (88 KB gzipped), mostly React. three.js (about 750 KB) is already loaded only when the first S-tier hit lands. No change needed.

## Tests

`npm test` runs 48 tests, all passing. New ones:

- **`server/spam.test.js`:**
  - a unique-symbol mass launcher is flagged;
  - a live token from it is not;
  - the flag clears with traction;
  - known pads are never judged;
  - a busy trading launcher is not a farm;
  - the window and the minimum count apply;
  - direct-deploy wallets are judged;
  - demo tokens are ignored;
  - a new token from a known farm is flagged at once;
  - the filter gate covers farm tokens.
- **`server/guards.test.js`:**
  - public and local detection;
  - local-page origin and host checks;
  - visitor address;
  - path traversal variants (`..`, `%2e%2e`, `%5c`, NUL, malformed escapes).
- **`server/hits.test.js`:** corrupt and odd saved hits.
- **`server/engine.test.js`:**
  - the snapshot keeps real tokens under a flood;
  - pruning stale pins.

`npm run build` succeeds. The server was also run on a test port against a copy of the live database (offline) and live with a short backfill. Checked there:

- security headers, CSP, 404s and traversal;
- read-only 403s for relayed and cross-site writes;
- the per-address stream cap;
- the corrupt-storage recovery;
- the bot toggle;
- the S-tier celebration.
