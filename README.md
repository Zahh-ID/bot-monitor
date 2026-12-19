# Root Control — Bountiful rotation

This app replaces the old statistics-only farm monitor. It manages **only `LATTICE_ROOT_ROTATION.lua`**. Every Lucifer bot still executes its own script; there is no controller bot and no cross-bot game calls.

## Local preview

```sh
npm ci
npm run dev
```

Open http://localhost:3200 and use the existing `MONITOR_TOKEN`. The original charcoal/blue palette is retained. Configuration drafts survive background polling; publish uses a revision check so another browser cannot silently overwrite an edit. Publishing changes settings, not game state. Workers acknowledge the applied revision after a safe farm transition.

Environment:

- `MONGODB_URI`: existing MongoDB connection (server only).
- `MONGODB_DB`: existing database, default `vendindex`.
- `MONITOR_TOKEN`: dashboard/admin credential.
- `ROTATION_BOT_TOKEN`: separate random bot credential, at least 24 characters. Never use the admin token in Lua.
- `ROTATION_PUBLIC_URL`: optional reachable public origin used in downloaded runners. Defaults to the origin of the download request. A localhost runner is for Lucifer on this computer; a remote VPS needs a reachable deployed origin.

The local `.env.local` contains the existing admin credential and a generated bot credential. It remains ignored. On Vercel, configure both credentials independently in the project environment before deploying this version. No DB credentials are embedded in Lua.

## Dashboard

- **Overview:** current managed workers, phase, world, inventory, applied revision and command status.
- **Farm rotation:** add/remove/enable visits; drag to reorder or use arrows; world, door, block/seed ID. Repeated worlds are allowed as separate ordered visits.
- **Bots:** enable/disable, select farm visits, per-bot settings overrides, start/pause/resume/stop work. Empty assignment means all enabled visits in global order. Indices match actual Lucifer bot indices.
- **Storage:** exact seed-ID destinations per crop, separate cutting/Grow Spray storage, and drop-grid coordinates. Observed stock is reported once after completed storage visits.
- **Settings:** seed reserves/deposit thresholds, collection, PNB routing/positions, purchases, root leases and acknowledgement waits, command polling/heartbeat. Full JSON and per-bot overrides are available; the server validates settings before publication.
- **Root claims:** held/settling batches and owners.
- **Activity:** requested/acknowledged/completed controls and workspace events.

Five PNB targets are retained. Non-full-collision crops use farm PNB unless the actual bot index exceeds the configured cutoff (default 8). Other crops/bots use home. Farm stand is X1, Y2 + worker offset × 6 by default; targets are X0 at Y−2..Y+2. If the entire footprint must remain above Y44, choose a cutoff/spacing that fits (default bot 8 stand Y44 reaches Y46). Live tile checks preserve farm soil instead of clearing an obstructed footprint.

The nine supported crops are the four starting Blast crops plus Monkshood, Climbing Hydrangea Lattice, Bamboo Platform, Corpse Flower and Flowering Garland. Intermediate crops require an explicit seed destination. Same-crop transitions retain inventory; changing crops stores outgoing seeds and cuttings before replacing IDs. Grow Spray buys only during normal storage visits, starts at 2,000 gems and continues below 200, unloading full stacks only in pack storage.

## Install the independent managed runner

1. Configure farms/storage/bots and publish.
2. Use **Download Lua runner**. It embeds the bot credential and the API origin: keep it private.
3. Stop previous rotation scripts on participating bots. Run the download separately on each bot.
4. Workers register with paused default state. Use Start/Resume from the dashboard.

The runner uses **Lucifer native `HttpClient.new()`** with URL, method, headers and JSON content. It does not call any proxy methods or change bot SOCKS. There is no PowerShell, shell curl, sidecar or `os` dependency. Native collection/action intervals remain in use. The downloaded script controls only `getBot()`; `getBots()` is used only as an index-lookup fallback.

Pause/stop stop work at an action boundary while keeping native reconnect enabled; they do not disconnect the bot. A root claim is released before pausing. Removed/reordered farms apply after finishing the current visit and inventory cleanup. Empty enabled farm lists wait without travelling. Per-bot disabled/removed workers stop work rather than accepting new root claims. A stopped prior Lua instance must stop heartbeating; a different instance cannot replace a live session (90-second stale grace).

## API and root ownership

- `GET /api/control`: authenticated dashboard state.
- `POST /api/control`: `{action:"save_config",revision,config}` or `{action:"command",command:"start|pause|resume|stop",targets:"all"|[indices]}`.
- `GET /api/control/runner`: authenticated private Lua download.
- `POST /api/worker`: bot credential, protocol `bountiful-root-rotation/v1`, operation `register|sync|claim|renew|release`.
- Old `/api/ingest` and `/api/stats` return 410; legacy scripts cannot add reports to the new monitor.

MongoDB holds one unique claim document per generation/world/root-row/five-column batch. Conditional single-document updates grant exactly one owner; no process-local lock table is used. Renew/release require the current session and claim token. Expired owners cannot renew; expired leases and released claims settle before reassignment. TTL is garbage collection only, never the ownership test. Partial or losing claims cause the Lua worker to skip root punches, with retry backoff.

Lua checks ownership before root hits and **rereads the tile after the HTTP/command checkpoint**, including after pause/resume. It waits for native/ping-aware root updates and never intentionally hits soil. Claims are released before storage/home travel or changing visits. Root work fails closed when the API cannot verify ownership; other work can continue with the last applied configuration.

Home PNB retains unfinished work across reconnects and blocked stands; it returns to the farm only after the PNB job completes. The home main door may be used as a standing/walking tile when solid ground and all five target cells are safe; it is never a punch/place target. Blocked homes rescan once per second without farm/home bouncing, and crop outputs anywhere in the home are collected before leaving. Runner startup prints its version (`2026-12-20.3`) and that native HTTP retry limits are active.

Farm pickups collect immediately within range 10, use current object IDs rather than stale snapshots before moving, and stop movement attempts when inventory cannot collect the target. Plot access and readiness are rechecked before path dispatch.

HTTP retries are limited per bot. Forced configuration/storage syncs respect the configured command-poll interval (minimum 3 seconds); pending storage reports are queued by world. New root-batch claims are limited to one per second, while valid owned-batch permits are reused. Transport/service failures apply a shared 5/10/20/40/60-second backoff across all operations. Registration conflicts honor the server's remaining session grace (up to 90 seconds). A lost claim reply retries the same idempotency key before requesting another batch. These limits do not add sleeps between normal harvest/place/punch actions.

**Limit:** the Growtopia server does not validate this API's claim tokens. The coordinator cannot retract in-flight punches or prevent unmanaged scripts from punching. Settling, fresh tile checks and native acknowledgement waits reduce those risks; this has not yet been verified inside live Lucifer. Do not run old racing scripts alongside managed workers.

## Data isolation and authorized reset

New collections: `root_rotation_config`, `root_rotation_bots`, `root_rotation_claims`, `root_rotation_commands`, `root_rotation_events`, `root_rotation_storage`. Existing vend-index collections are never read or modified by this control plane.

The requested old-data reset removed 16 `farm_monitor_bots` records and 23 `farm_monitor_observations` records; old history was empty. New dashboard edits remain preserved. The reset script uses an exact collection allowlist, never `dropDatabase()` or a wildcard:

```powershell
$env:RESET_MONITOR_DATA='YES'
npm run reset:monitor
```

Default clears only the three old monitor collections. Explicit `--all` also clears the six new control collections; stop workers/restart the app when performing a complete reset. A new generation invalidates prior sessions/claims. Do not run a full reset while workers are actively punching.

## Verification

```sh
npm test
```

```powershell
$env:RUN_MONGO_TESTS='1'
npm run test:control
```

```sh
python tests/control_client_test.py
python tests/managed_rotation_test.py
npm run build
```

Real Mongo tests use unique temporary collections and remove only those test collections. They cover 14-way claim races, independent batches, retries, stale/foreign tokens, expiry/settling, pause, session replacement, concurrent dashboard commands, optimistic config updates and generation resets. Lua tests cover native transport without proxy changes, typed seed mappings, commands, leases, reordered/removed farms and actual rotation root-punch guards. No live game actions are executed by tests.

Canonical source: `../../automation/harvestpnb/LATTICE_ROOT_ROTATION.lua`. `npm run sync:lua` copies it into the private runner bundle. The previously modified `lua/HARVEST_PNB.lua` is preserved as an unused legacy file; it is not shown, downloaded, or managed by this app.
