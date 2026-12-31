# Root Control — Bountiful rotation

This app replaces the old statistics-only farm monitor. It manages **only `LATTICE_ROOT_ROTATION.lua`**. Every Lucifer bot still executes its own script; there is no controller bot and no cross-bot game calls.

## Local preview

```sh
npm ci
npm run dev
```

Open http://localhost:3200 and login with Discord. Each Discord user sees only the bots and farms they added. The original charcoal/blue palette is retained. Configuration drafts survive background polling; publish uses a revision check so another browser cannot silently overwrite an edit. Publishing changes settings, not game state. Workers acknowledge the applied revision after a safe farm transition.

Environment:

- `MONGODB_URI`: existing MongoDB connection (server only).
- `MONGODB_DB`: existing database, default `vendindex`.
- `MONITOR_TOKEN`: fallback cookie signing secret when `SESSION_SECRET` is unset. Dashboard login is Discord only.
- `ROTATION_BOT_TOKEN`: separate random bot credential, at least 24 characters. Never use the admin token in Lua. Owner bots keep using this token.
- `ROTATION_PUBLIC_URL`: optional reachable public origin used in downloaded runners. Defaults to the origin of the download request. A localhost runner is for Lucifer on this computer; a remote VPS needs a reachable deployed origin.
- `DISCORD_CLIENT_ID` / `DISCORD_CLIENT_SECRET`: Discord OAuth app credentials for dashboard login.
- `DISCORD_REDIRECT_URI`: optional exact callback URL. Defaults to `{origin}/api/auth/discord/callback`. The origin uses the request host, and a `0.0.0.0` bind address is rewritten to `localhost`. Register both `http://localhost:3200/api/auth/discord/callback` and the live HTTPS callback in the Discord app.
- `DISCORD_OWNER_ID`: optional Discord user id that keeps the existing shared workspace. If unset, the first Discord login becomes the owner.
- `SESSION_SECRET`: optional cookie signing secret. Defaults to `MONITOR_TOKEN`.
- `REDIS_URL`: optional Render Key Value URL for dashboard state cache. On Render use the internal URL. Localhost needs the external URL with this machine's IP allowed. If Redis is missing or unreachable, the dashboard still loads from MongoDB.

The local `.env.local` contains the existing admin credential and a generated bot credential. It remains ignored. On Vercel, configure both credentials independently in the project environment before deploying this version. No DB credentials are embedded in Lua.

## Dashboard

- **Overview:** current managed workers, phase, world, inventory, applied revision and command status.
- **Farm rotation:** add/remove/enable visits; drag to reorder or use arrows; world, door, block/seed ID. Repeated worlds are allowed as separate ordered visits.
- **Bots:** enable/disable, select farm visits, per-bot settings overrides, start/pause/resume/stop work. Empty assignment means all enabled visits in global order. Indices match actual Lucifer bot indices.
- **Storage:** exact seed-ID destinations per crop, separate cutting/Grow Spray storage, and drop-grid coordinates. Observed stock is reported once after completed storage visits.
- **Settings:** seed reserves/deposit thresholds, collection, tile reservation sizes, PNB block thresholds, purchases, leases and root acknowledgement waits, command polling/heartbeat. Full JSON and per-bot overrides are available; the server validates settings before publication.
- **Tile reservations:** held/settling harvest and planting positions, counts and owners.
- **Activity:** requested/acknowledged/completed controls and workspace events.

Every block/collision type and every bot uses **home PNB**, with five horizontal targets above a grounded standing position. The home white door is allowed as a standing/walking tile when the five targets are safe; the door itself is never punched or replaced. Legacy farm-PNB/collision/index fields remain compatible in stored settings but are no longer used for routing.

The nine supported crops are the four starting Blast crops plus Monkshood, Climbing Hydrangea Lattice, Bamboo Platform, Corpse Flower and Flowering Garland. Intermediate crops require an explicit seed destination. Same-crop transitions retain inventory; changing crops stores outgoing seeds and cuttings before replacing IDs. Grow Spray buys only during normal storage visits, starts at 2,000 gems and continues below 200, unloading full stacks only in pack storage.

## Install the independent managed runner

1. Configure farms/storage/bots and publish.
2. Use **Download Lua runner**. It embeds the bot credential and the API origin: keep it private.
3. Stop previous rotation scripts on participating bots. Run the download separately on each bot.
4. Workers register with paused default state. Use Start/Resume from the dashboard.

The runner uses **Lucifer native `HttpClient.new()`** with URL, method, headers and JSON content. It does not call any proxy methods or change bot SOCKS. There is no PowerShell, shell curl, sidecar or `os` dependency. Native collection/action intervals remain in use. The downloaded script controls only `getBot()`; `getBots()` is used only as an index-lookup fallback.

Pause/stop stop work at an action boundary while keeping native reconnect enabled; they do not disconnect the bot. Unused tile reservations are released before pausing. Removed/reordered farms apply after finishing the current visit and inventory cleanup. Empty enabled farm lists wait without travelling. Per-bot disabled/removed workers stop work rather than accepting new tile reservations. A stopped prior Lua instance must stop heartbeating; a different instance cannot replace a live session (90-second stale grace).

## API and tile ownership

- `GET /api/control`: authenticated dashboard state.
- `POST /api/control`: `{action:"save_config",revision,config}` or `{action:"command",command:"start|pause|resume|stop",targets:"all"|[indices]}`.
- `GET /api/control/runner`: authenticated private Lua download.
- `POST /api/worker`: bot credential, protocol `bountiful-root-rotation/v2`, operation `register|sync|reserve_work|renew_work|release_work`.
- Old `/api/ingest` and `/api/stats` return 410; legacy scripts cannot add reports to the new monitor.

A planting batch reserves `min(carried seeds, eligible positions, max_tiles)` positions, with a default maximum of 200. Harvest batches reserve up to 200 ready-tree/mature-root positions independently of carried seed count. A tree position and its root below share one exclusive permit across harvest, root punches and replanting. Each bot has at most one live batch in a farm. Initial seed stock reserved for planting is not sent back as profit mid-batch.

MongoDB stores one revisioned ledger per generation/world. Conditional single-document updates atomically allocate disjoint positions. Renewal and release require the current session and token. Completed replants revoke local permission immediately; completion acknowledgements are batched in groups of 20 or with renewal, avoiding HTTP per tile. Released/expired positions settle before reassignment, and expired owners cannot renew. Default lease/renew/settling is 30/8/3 seconds.

After each harvest the bot checks **actual carried blocks**, using 180 as the default PNB trigger. Empty seed inventory plus carried blocks can trigger PNB earlier. The unfinished reservation is released before PNB, seed pickup, storage, farm changes, pause/stop or disconnect. Bots work on other positions while peers hold reservations; waiting workers can PNB their carried blocks. If both inventory and seed storage are empty, existing ready trees are still harvested, their blocks PNB'd and generated seeds replanted. Empty farms without usable seeds or recoverable work are revisited next rotation.

Farm actions require a live permit and recheck world/position, access, level, inventory and tiles after HTTP checkpoints. Roots keep the four-hit maximum and ping-aware acknowledgement waits. API failure suspends reserved farm actions; permitted inventory PNB and native reconnect can continue. Configuration and existing farm/storage records are preserved; old saved configs receive reservation defaults in responses without a destructive reset.

Home PNB retains unfinished work across reconnects and blocked stands; it returns to the farm only after the PNB job completes. The home main door may be used as a standing/walking tile when solid ground and all five target cells are safe; it is never a punch/place target. Blocked homes rescan once per second without farm/home bouncing, and crop outputs anywhere in the home are collected before leaving. Runner startup prints its version (`2026-12-20.11`) and that native HTTP retry limits are active.

Farm pickups collect immediately within range 10, use current object IDs rather than stale snapshots before moving, and stop movement attempts when inventory cannot collect the target. Plot access and readiness are rechecked before path dispatch.

HTTP retries are limited per bot. Forced configuration/storage syncs respect the configured command-poll interval (minimum 3 seconds); pending storage reports are queued by world. New reservation requests are limited to one per second, while valid tile permits are reused. Transport/service failures apply a shared 5/10/20/40/60-second backoff across all operations. Registration conflicts honor the server's remaining session grace (up to 90 seconds). A lost reservation reply retries the same idempotency key before requesting another batch. These limits do not add sleeps between normal harvest/place/punch actions.

**Limit:** the Growtopia server does not validate this API's claim tokens. The coordinator cannot retract in-flight punches or prevent unmanaged scripts from punching. Settling, fresh tile checks and native acknowledgement waits reduce those risks; this has not yet been verified inside live Lucifer. Do not run old racing scripts alongside managed workers.

## Data isolation and authorized reset

New collections: `root_rotation_config`, `root_rotation_bots`, `root_rotation_claims`, `root_rotation_commands`, `root_rotation_events`, `root_rotation_storage`, `root_rotation_tile_ledgers`. Existing vend-index collections are never read or modified by this control plane.

The requested old-data reset removed 16 `farm_monitor_bots` records and 23 `farm_monitor_observations` records; old history was empty. New dashboard edits remain preserved. The reset script uses an exact collection allowlist, never `dropDatabase()` or a wildcard:

```powershell
$env:RESET_MONITOR_DATA='YES'
npm run reset:monitor
```

Default clears only the three old monitor collections. Explicit `--all` also clears the seven control collections; stop workers/restart the app when performing a complete reset. A new generation invalidates prior sessions/claims. Do not run a full reset while workers are actively punching.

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
python tests/reservation_client_test.py
python tests/reservation_rotation_test.py
python tests/reservation_integration_test.py
npm run build
```

Real Mongo tests use unique temporary collections and remove only those test collections. They cover 14-way claim races, independent batches, retries, stale/foreign tokens, expiry/settling, pause, session replacement, concurrent dashboard commands, optimistic config updates and generation resets. Lua tests cover native transport without proxy changes, typed seed mappings, commands, leases, reordered/removed farms and actual rotation root-punch guards. No live game actions are executed by tests.

Canonical source: `../../automation/harvestpnb/LATTICE_ROOT_ROTATION.lua`. `npm run sync:lua` copies it into the private runner bundle. The previously modified `lua/HARVEST_PNB.lua` is preserved as an unused legacy file; it is not shown, downloaded, or managed by this app.

For the real Mongo tile-reservation test, set `RUN_RESERVATION_MONGO_TESTS=1` and run `node --test tests/tile-reservations.test.mjs`. It uses a unique temporary collection prefix and cleans it up, including a 14-worker/2,800-position contention test.

### Upgrade to v2

Wait for the pushed deployment to become ready, stop the previous worker scripts, and replace each with a newly downloaded `ROOT_ROTATION_MANAGED.lua`. Startup identifies `Runner 2026-12-22.4`. The worker endpoint rejects v1; no mixing of old root-only scripts and v2 tile workers is supported. Reexecution creates a new runtime session: the old session record may retain its existing 90-second grace, and registration retries automatically without changing the bot's native connection. No database wipe or token change is required.

Home travel retries `/home` after five seconds while online outside EXIT, including incomplete or missing maps. Complete map validation gates PNB only. All configured farms and seed/pack destinations are rejected as home. Reports distinguish `going_home`, `home_sync` and `pnb`. Repeated synchronized PNB checks validate live positions and target tiles without rebuilding the full map table on every action.

Transition regression coverage includes lost commands, incomplete/missing map tables, native online+EXIT initialization, slow EXIT transitions, reconnects, paused control, an HTTP transport failure, wrong farm/storage arrivals, blocked paths and storage/home round trips. The integrated native-HTTP simulator exercises nine transition faults at worker indexes 1, 8, 9 and 14, plus storage round trips at indexes 1-12. These are offline simulations, not live game execution proofs.

## Looming route planner

The **Looming route** dashboard tab shows the full combining path from four Blast crops through Monkshood, Climbing Hydrangea Lattice, Bamboo Platform, Corpse Flower and Flowering Garland to **Growtopian-Eating Looming Plant Seed**. Select a crop to highlight its ancestor path and see its recipe; the ordered recipe list retains both branches. The graph distinguishes seeds made in a Chemical Combiner from the mature-root cuttings needed for the next combine. Grow Spray Fertilizer is included in each recipe.

This is a path-only view, with no amount calculator, game actions or configuration writes. Existing farm assignments are displayed as context. The Massing Lab planner was used as a UI/reference pattern. All 40 displayed sprites are bundled locally under `public/sprites/`; original game artwork belongs to Ubisoft/Growtopia, obtained from `https://cdn.growtopiawiki.com/sprites/{id}.png`.

Recipes were checked on 2026-12-20 against each crop's Growtopia Wiki page, the [Combining guide](https://growtopiawiki.com/w/Guide:Combining), and the [Corpse Flower cutting's Looming Seed recipe](https://growtopiawiki.com/w/Bountiful_Corpse_Flower_Root_Cutting). Per-item links are in `lib/looming-route.mjs`. Seed/cutting IDs were cross-checked against the public [item ID listing](https://www.scribd.com/document/601137682/Item-Database-by-LogansGTS); no local item archive decoding is required.

Farm entry does not rewarp an online bot already inside its target away from the main door just because map enumeration is incomplete. It validates unique tile coordinates (ignoring metadata); sparse enumerations are checked against real `getTile` lookups. Genuinely missing coordinates remain a synchronization wait. Entry checkpoints continue reporting and honoring controls, with `entering_world`/`world_sync` phases and a map-wait reason. Door-ID retries remain rate-limited when the bot is actually on the main door.

Tile readiness accepts native userdata collections implementing `__pairs`, matching the existing Fertile Rotation iteration contract. It does not require `type(getTiles()) == "table"`. Regression tests use actual Lua userdata iterables for farm startup, home arrival and the complete harvest/root/replant/PNB flow; missing or non-iterable data still remains a guarded wait.

Reconnect movement follows the existing GAUT/Wheat approach: a completed world resynchronization invalidates the previously submitted native path, even if the world name stayed the same. The next guarded movement recomputes and submits one fresh path from the actual position. Farm movement rechecks its live tile reservation throughout the wait; a released claim is reacquired by the scheduler instead of being reused. Normal place/hit intervals are unchanged, with no manual `connect`/`disconnect` calls. Native-path stalls use the existing Fertile-style two-second inactivity check and emit the actual position/target.

The shared action bar offers **Start all**, **Pause all**, **Resume all** and **Stop all** on every dashboard tab, including Bots. Command delivery, recent controls and workspace event lists show only their five newest entries; the admin API applies the same display limit. Worker command delivery and stored history are not truncated by this display cap. This dashboard change does not require a Lua runner update.

## Auto Cure during root rotation

The combined runner includes `lua/auto-cure.lua`, synced from `automation/malady/ROTATION_AUTO_CURE.lua`. Farming reads native `bot.malady` at safe checkpoints, without chat or reply waits. The BPJS cure destination retains the `/status` reply hook. Gem Cuts and Torn Punching Muscle trigger a cure trip unless Recovering is active. Collection is disabled and all plot/root reservations are released before departing. The interrupted operation is unwound, so an old farm/PNB action cannot execute in BPJS. Bots below level 16 never start the cure route; curing begins only at level 16 or higher.

Each trip verifies BPJS `(2,52)` → `(3,52)` enter → WATER `(37,35)` → `(28,35)` enter → BPJS `(5,52)` → `(9,52)` using single-tile `moveTo` with one second between verified steps → `enter(1)` → `(62,29)` → path to `(73,26)`. Portal arrivals first wait for two seconds of stable world/position data before correction. Misplaced arrivals are corrected one adjacent path node at a time, including the final route to (73,26); each exact position is confirmed before the next node is sent. A missing path, a newly blocked step or an unexpected position restarts the route from BPJS under the existing warp cooldown. Disconnects restart the verified route after native reconnect. Collection remains off throughout the route and cure wait; the dashboard phase is `curing`.

Someone at the destination must perform the cure. The worker checks `/status` every 20 seconds until neither target malady remains, then returns through the assigned farm door, restores normal farm collection, rescans the plots and obtains fresh reservations. Auto Fish is never enabled. Control checkpoints remain active during route waits; offline HTTP remains suspended. The original standalone `AUTO_CURE.lua` is unchanged and should not be run alongside this integrated runner on the same bot.


## Local dashboard redesign preview (not deployed)

The development preview runs on port 3200. Farms, storage, assignments and settings open read-only. Explicit Edit mode creates a draft; live state reconciliation preserves that draft and its base revision. Saving requires a change preview and optimistic revision/generation checks. Removal is a draft action with Undo; used seed destinations cannot be removed. The last 20 published revisions are recoverable through a preview and normal draft save. Configuration import/export excludes API credentials. Bot display names come from runtime registration, beside their Lucifer index.

Navigation and item imagery use bundled Growtopia sprites (original game artwork Ubisoft/Growtopia). The sidebar uses GrowScan 9000 (6016), Flowering Lattice (8622), Mannequin (1420), Storage Box Xtreme (6286), Wrench (32), World Lock (242), Bulletin Board (658) and Looming Plant (8712). General action controls, including Start/Pause/Resume/Stop and Reveal/Copy, are text-only. Door buttons have larger click targets. Colors inherit the existing charcoal/blue variables.

Preview runner `2026-12-22.5` adds health reports, ordered stock snapshots and confirmed transfer receipts. Five completed online entry failures mark a door warning; disconnect/initialization waits do not count. Access is scanned with `world:hasAccess`, never a nonexistent tile access field. Issues are per worker/world and recover after a successful check. Retry and Skip requests require the preview runner and preserve reservation/PNB cleanup guards. Storage snapshots use captured server-relative time and atomic compare-and-swap ordering; counts are not added across reporters. Nearby conflicting scans show uncertainty rather than a false exact inventory.

Farm reports count the full current-crop tree population, ready/growing trees, empty plots and mature roots. A final snapshot is captured before farm departure. The live read-only probe on 2026-12-22 confirmed `extra.growth` advances by one second per second (17762 to 17772 over ten seconds); ItemInfo timing fields were unavailable. Full durations and source URLs are stored in `lib/crop-growth.mjs` and bundled into Lua by `sync:lua`. Growth estimates use that verified elapsed age and wiki duration, exposing sample coverage, average remaining, first-ready and last-ready estimates. Actual readiness always uses native `canHarvest()`; estimates cannot change counts or game actions. Missing timing data stays unavailable.

Tests cover draft preservation, stale responses, configuration conflicts/history, stock write races, sprite assets, native offline HTTP suspension, health and cure behavior, full-farm counts and before-departure scans. Visual/browser verification was stopped at the user's request; subsequent checks are code/unit/integration tests and the Next build only. No live configuration saves or game actions are performed by the checks.

Runner v2026-12-23.1 checks normal farming maladies once per synchronized world change; the cure destination still checks every twenty seconds. Expected portal/subserver reconnects preserve the active cure handoff and wait for synchronized destination coordinates. Unexpected reconnects during walking still restart the verified route. Subserver/EXIT transitions suspend HTTP without discarding captured storage observations or confirmed transfer receipts. A failed request interrupted by a world transfer is retried after loaded-world recovery, without increasing the network-failure backoff. Newer scans queued during an in-flight request survive acknowledgement of its older scan. Scanning while a storage map is unreadable is deferred until that same world is naturally loaded; it never reports an invented zero or creates an extra visit.


### Render and unavailable farms (runner 2026-12-27.1)

Set `ROTATION_PUBLIC_URL=https://bot-monitor-rifs.onrender.com` on Render. Its internal request origin can otherwise produce a Lua download pointing at `https://0.0.0.0:10000`. Native HTTP allows 30 seconds for initial registration and retains the existing 10-second limit during farming; it reports the transport error code/status without credentials. Retry backoff and offline HTTP suspension remain in effect.

Farm visits advance after five completed online entry failures, an explicit owner-ban/minimum-level refusal tied to the current farm join, or a loaded farm scan finding no accessible plots. Partially accessible farms continue working permitted plots. Failed farms stay configured and can be retried on the next rotation. Storage/home loading, temporary EXIT/reconnects, and HTTP transport failures do not mark farms inaccessible. Reservations are released; carried crop blocks finish home PNB before advancing, and cleanup does not return to the failed farm.

Runner 2026-12-27.1 uses native `bot.malady` for farming checks (1: Torn Punching Muscle, 2: Gem Cuts). These reads never send `/status`, sleep, or call HTTP. BPJS cure confirmation retains the existing game-message hook and status reply handling.


### Reduced coordinator traffic (runner 2026-12-27.2)

Defaults now use 30-second command polling, 60-second heartbeats, 120-second work/root leases and 30-second renewals. These are control-plane intervals, not per-tile action sleeps. Completed tiles are revoked locally immediately and queued for the scheduled renewal; the old extra request after every 20 tiles is removed. Finishing/releasing a batch still frees its server reservation. Renewal and expiry gates, mode checks and settling remain enforced. Reservation replies include absolute server expiry so a delayed reply cannot extend local ownership. Busy availability replies suggest approximately 10-second staggered retries only when candidate work is already reserved.

The server reads existing reservation ledgers without an unconditional upsert and reads configuration/session concurrently while preserving generation/session checks and compare-and-swap writes. No bot stop/reconnect commands are required for live configuration changes. New completion batching requires the updated Lua on its next normal reload. Visible dashboard refreshes are spaced 15 seconds apart (hidden tabs do not poll and overlapping loads remain suppressed). Dashboard commands can take approximately 30 seconds to reach a running bot; crashed reservations may take up to 120 seconds plus settling to become available.


### Waiting scan gate (runner 2026-12-27.3)

A waiting worker checks the existing reservation/API retry deadline before the full visit scan or rebuilding pending plot lists. A denied request returns through the same gate immediately instead of scanning the candidate list a second time. The gate reads local controller state only and reuses the existing idle yield, capped at the remaining backoff; healthy active reservations bypass it. Checkpoints, command processing, reconnect handling and lease expiry still run while waiting. Once due, candidates are rebuilt from current tiles and ownership still comes only from the coordinator. A lost-reply request whose work kind changed exposes its existing pending-request wait rather than rescanning until expiry. Farm changes and PNB thresholds are checked before the gate. No hit/plant/harvest/movement interval changes, stop commands or bot reconnects are involved.


### Mixed work batches (runner 2026-12-27.4)

Workers submit every currently eligible plot in one typed `mixed` request. The server atomically skips held/settling positions and selects available planting and harvest work up to the configured batch cap (unchanged: 200 by default). Only selected planting plots consume the carried-seed budget; ready trees and mature bare roots can be reserved with zero seeds. Available harvest plots remain selectable when planting plots are occupied.

Candidate scans refresh when a reservation attempt is due. Retry/backoff checks still run before scanning, and active work retains its existing native action timing. No movement, planting, harvesting or PNB delay was added. Ownership tokens, lease expiry, renewal, settling and per-action live checks remain enforced. Synchronous native HTTP can still block while its request is in flight.

The server advertises `capabilities.mixed_work`; the runner uses legacy requests against older servers without that capability. Existing running workers remain supported and are not stopped or restarted by deployment. Reload the ready Lua to adopt mixed batches.


### Native scan recovery (runner 2026-12-27.5)

`scanPlots` protects the whole native collection traversal, including iterator advancement, tile fields, access queries and readiness/extra reads. Only complete scans publish progress or access health. Missing cells are checked by coordinate for native sparse collections; map/connection changes or Access Violation exceptions discard the scan. The runner revokes/releases old work, clears cached scan/sync state and retries after a 500 ms failure-only yield using the existing world-loading guards. No delay was added between healthy tile actions, no partial scan is treated as an empty/inaccessible farm, and unrelated programming errors remain visible.


### Custom pack-storage drops (runner 2026-12-27.6)

Storage → Custom pack-storage drops provides a searchable item catalogue, an overall enable switch and up to 100 per-item rules. Each rule has `item_id`, `keep` (0–200) and `enabled`; the configuration key is `settings.pack_drops`. The list uses the existing safe edit/review/publish workflow and can be overridden per worker. Existing configurations default to an empty list.

Updated Lua handles the enabled list only during an already-triggered pack-storage visit, before Grow Spray purchases. It uses the same synchronized world, exact standing position, empty destination, 20-stack/4000-item capacity and inventory-receipt guards as normal drops. Disabled items and inventory at/below the keep amount are untouched. Current crop seeds/blocks, current root cuttings, Grow Spray, Fist, Wrench and Gems retain their established handling. A list by itself never triggers a trip or changes harvest/PNB delays.

Existing .5 sessions remain supported and are not stopped/restarted by this deployment. They ignore the new optional setting until the updated Lua is loaded. The item-name catalogue is loaded by the web UI, not fetched by workers; no new worker HTTP requests were added.


### Storage destination list

Storage shows configured destinations as ordered rows with Add storage, Edit, Delete, enable switches and priority controls. Several worlds may share a crop or pack purpose. The first enabled entry for each purpose is active; later entries are backups. Move a backup first (or use “Use first”) to switch. Stock/capacity do not automatically trigger failover.

The optional `settings.storage_destinations` list stores these rows. Saving validates every row and projects the active entries into the established `seed_storages` and `pack_storage` fields, preserving .5/.6 worker compatibility and per-bot destination overrides. Existing configurations are displayed as equivalent rows without an automatic database migration.

Deletion changes the draft only and requires confirmation. Deleting the active entry selects its next enabled backup; a required purpose without a replacement blocks publishing. Live state updates preserve unsaved edits. This editor update does not restart bots, replace Lua or add worker HTTP calls; runner .6 remains current.


### Growing-only farms advance during HTTP backoff (runner 2026-12-27.7)

A newly entered farm is classified once before applying the coordinator retry gate. If it has no eligible harvest/plant/root plots, the runner completes normal output cleanup and advances to the cached next assignment without waiting for HTTP/claim recovery. It logs “No ready harvest/plant work …; next assigned farm”. Farms with actionable plots keep the existing reservation/API retry gate and do not repeat full scans while waiting. Root/plant/harvest actions still require their valid permits; no action delay or HTTP polling interval changed.

### Farm bot limit from Settings (runner 2026-12-27.8)

**Max bots per farm** is a global Settings value. `0` keeps farms unlimited. A published limit makes the server assign a farm with a free slot, so extra bots wait or move to the next assigned farm. Change the number on the Settings page and save; workers apply it at a safe transition. Runner `.8` is required for the limit. Older runners ignore farm claims.

### Dashboard HTTP timeout 30s (runner 2026-12-29.1)

Register and farming HTTP calls both wait up to 30 seconds. This covers slow Render/Mongo replies that previously failed farming syncs at 10 seconds with `error=28`.

### Server farm assignment uses a 10% ready list

When a per-farm bot limit is on, new farm claims first visit enabled farms that still have no full scan. After that, they prefer farms whose latest scan, aged by stored remaining grow time, is at least 10% ready. A bot already holding or preferring its current farm keeps that visit. If no farm is ready, workers wait. Claim assignment reads a compact latest-scan collection so retries do not reload every bot observation document.

### Farm claim busy replies stay retryable (runner 2026-12-29.2)

When every bot asks for a farm at once, a busy claim ledger now retries instead of dropping most requests. HTTP 503 from that path no longer marks the bot unhealthy, so the wait loop can claim again. The runner logs the claim error beside `Waiting for a farm slot`.

### Farm claims work from EXIT (runner 2026-12-29.3)

Register succeeds while a bot is on EXIT, but later sync used to require a loaded non-EXIT world. That made the bot unhealthy, so `claimFarm()` never sent HTTP and the runner sat on `Waiting for a farm slot` without warping. Claim, renew, and release now continue from EXIT while the bot is online. After a grant, the runner warps into the assigned farm.

### EXIT is online, then the bot changes subserver (runner 2026-12-29.4)

EXIT with `BotStatus.online` is a connected state. After that online moment Lucifer reports `changing_subserver` (26), then online again. HTTP stays suspended during the hop. The farm claim is kept through `changing_subserver` and is released only on a real disconnect.

### Warp hops changing_subserver several times (runner 2026-12-29.5)

A warp or login does not finish on the first online tick. Lucifer reports `changing_subserver` more than once, often with EXIT in between. The runner waits until online holds for 2 seconds before claiming, warping again, or treating the hop as finished. Re-warp stays gated by that settle and the existing 10 second warp cooldown.

### Cure route waits for level 16 (runner 2026-12-29.6)

A bot below level 16 never starts the BPJS cure route, even with Gem Cuts or Torn Punching Muscle. The route starts only when `bot.level` is 16 or higher.

### Bot-level crop routing (runner 2026-12-30.1)

Workers report `bot.level`. Flowering Lattice unlocks at bot level 4, White Doll's Eyes at 6, Monkshood at 8, Flowering Garland at 9, and Corpse Flower at 11. Above bot level 6, Lattice is skipped unless every White Doll farm is not ready. At bot level 6, ready or unscanned White Doll farms are preferred, then Lattice. The switch happens at the next farm claim or visit transition after the bot reports the new level.

Every farm claim prefers unlocked Flowering Garland farms first, then Corpse Flower. Other unlocked crops are used only when none of those priority farms is unscanned or at least 10 percent ready with a free slot.

### Cure EXIT warp and storage scan wait (runner 2026-12-31.1)

If the BPJS cure route starts or lands on EXIT, the runner waits for the hop to settle and then warps to BPJS instead of waiting on EXIT forever. Empty path lookups after a warp are retried before the route restarts. Storage occupancy scans wait for a loaded storage world instead of aborting the runner.

### Storage drop retry limit (runner 2026-12-31.2)

Storage occupancy reads native dropped-object lists, including userdata collections. A drop is confirmed by a carried-count decrease or by more of that item appearing on the target tile. If the same tile stays unconfirmed after three requests, the runner moves to the next storage tile instead of repeating that drop.

### Storage scan CPU (runner 2026-12-31.3)

A storage drop scan loads the world map once, then checks each tile from that snapshot. It does not walk every world tile again for every storage slot. Pending drop checks also wait for the drop interval before rescanning occupancy.

### Drop confirm uses inventory findItem (runner 2026-12-31.5)

A storage drop is confirmed only when inventory `findItem` shows the carried count went down. Floating objects still decide whether a tile has room. Extra items appearing on that tile no longer count as this bot's drop receipt. If objects arrive before inventory updates, the runner waits for `findItem` instead of confirming or sending the same drop again.
