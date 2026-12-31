# OmniVODs agent instructions

## Before calling a change done

- Go changes: `go vet ./... && go test ./...`
- Web changes: `cd web && npm run typecheck && npm run lint && npm test`. Lint must have no errors and no new warnings. Don't bulk-fix `exhaustive-deps` warnings, because changing dependencies can change playback.
- Page, player, chat, heatmap, focus or keyboard changes: also `npm run test:player`
- Bug fixes: add a test that fails without the fix. If that isn't practical, say why.
- Never weaken, skip or delete an existing test without asking.
- Code, dependency or Docker changes: run `docker compose up -d --build` from the repository root, check that the container is healthy, and leave it running. Skip this for documentation-only changes.
- Report which checks ran and what was not verified.

Some Go tests need `TEST_DATABASE_URL` and `ACTIVITY_TEST_DATABASE`. Without them those tests are skipped and `go test ./...` still prints `ok`, so say that they were skipped. Add `-v` to see which. To run them, point both at a throwaway local PostgreSQL 17 database, as `.github/workflows/tests.yml` does. The tests write and delete rows, and some create their own databases. Never point them at production.

## Code map

- `cmd/server`: entry point, wires the packages below together
- `internal/api`: HTTP routes, rate limits, live DGG feed and chat, chat and poll archiving, heatmap endpoints and worker
- `internal/auth`: OAuth, sessions, TV device login
- `internal/chat`: chat log provider, hourly chat cache, emote and flair assets, activity counting
- `internal/config`: environment variables and defaults
- `internal/db`: PostgreSQL schema, queries, search
- `internal/kick`, `internal/youtube`, `internal/sheets`: external sources
- `internal/sync`: sync, matching and backfill (read `docs/vod-matching.md` first)
- `web/src/App.tsx`: routes; `web/src/pages`: page components; `web/src/components`: UI parts
- `web/src/lib`: mostly logic without UI; `web/src/hooks`, `web/src/context`: shared React hooks and state
- `web/src/api/client.ts`: API types and most calls. Heatmap and live DGG requests are made in `ChatActivity.tsx`, `LiveDggChat.tsx` and `dggLiveWs.ts`

Keep new files under about 500 lines. Before adding a feature to a larger file, extract the part you need to change first, as a separate change.

## Decisions

Check `docs/DECISIONS.md` before changing architecture, adding a dependency, or adding or removing a major feature. Log new choices that are costly to reverse or likely to be questioned later. Don't rewrite accepted entries: add a new one and mark the old one "Superseded by D-xxx". If a decision no longer seems to fit, tell the owner instead of working around it.

## Player keyboard shortcuts

Video Speed Controller listens inside the cross-origin YouTube iframe. Preserve desktop iframe focus on load and after pointer interactions and chapter jumps. Keep typing focus in editable fields and leave touch and TV navigation alone. When changing player controls, focus or keyboard handling, run `cd web && npm run test:player`. After installing web dependencies, install the test browser once with `npx playwright-core install --only-shell chromium` from `web`.

## Pushes and releases

Keep work local unless the user explicitly requests a push or publication for the current change. Treat committing, pushing a branch, and publishing a release as separate actions. Authorization for one release expires with that release.

Pushing a version tag triggers the Docker publishing workflow. Treat that tag push as publication, even if CI creates the GitHub release and uploads the image automatically.

## Investigating production issues

Use the deployed version, production logs, and affected records to establish which code path ran. If a provider returns different results in production and locally, ask for the smallest read-only check that distinguishes the possible causes. State which findings were reproduced locally and which were verified on production.

## Changing live or VOD matching

Read [the matching guide](docs/vod-matching.md) before changing provider matching, runtime precedence, chapter handover, or duplicate cleanup. Update the guide when those rules change. For a reported regression, exercise the affected sync path with the provider responses and existing record state that triggered it. Run the backend suite with `go test ./...`.

## Android TV companion app (OmniVODs-TV)

The companion Android TV app lives in `Qwal-1/OmniVODs-TV` (local sibling `../omnivods-tv`). It wraps this web app in a hardware-accelerated `WebView` with `OmniVODsTV/1.0` appended to the User-Agent and forwards TV remote/Bluetooth keys via `window.__omnivodsTvKey(action, isRepeat)`.

- **Desktop/mobile isolation**: Keep all TV UI (`TvHomePage`, `TvWatchOverlay`, `LiveDggPage`, `web/src/tv.css`) strictly gated behind `isTvMode` (`OmniVODsTV` UA or `?tv=1`). `/live` must redirect to `/` on non-TV browsers.
- **TV-specific endpoints**:
  - QR Device Login: `POST /api/auth/device/{start,approve,poll}` + `/tv-login` (`internal/auth/device.go`).
  - Live DGG feed & chat (TV-only): `GET /api/dgg/live` (`internal/api/live.go`, proxies `wss://live.destiny.gg` with `Origin: https://www.destiny.gg`) and `GET /api/dgg/chat/stream` (`internal/api/livechat.go`, SSE hub over `wss://chat.destiny.gg/ws`). Both upstream DGG WebSockets return `403` from browsers and must remain server-proxied.
- **Streaming & TV performance gotchas**:
  - Keep `Unwrap() http.ResponseWriter` on `statusCaptureWriter` (`internal/api/stats.go`) so `http.ResponseController` can flush and clear `http.Server.WriteTimeout` on `/api/dgg/chat/stream`.
  - Keep `backdrop-filter: none` under `html.tv-mode` (`web/src/tv.css`) to avoid GPU readback lag on Android TV WebViews.
  - Adding a new Live DGG embed domain requires both updating `web/src/lib/dggEmbed.ts` here and whitelisting the host in `../omnivods-tv/app/src/main/java/com/omnivods/tv/TvWebViewClients.kt`.
 
## Production server limits

OmniVODs, PostgreSQL 17 and Cloudflare Tunnel share one Oracle Cloud `VM.Standard.E2.1.Micro` running Ubuntu 24.04 under Docker Compose.

- The host reports 1 OCPU with fractional sustained CPU capacity, 1 GB RAM (about 952 MiB usable), 2 GiB swap and 0.48 Gbps network bandwidth. Budget memory across all services and the OS. Sustained swapping can stall playback.
- The 45 GiB root filesystem on block storage holds PostgreSQL data, indexes, WAL, Docker images and logs. Check current free space before backfills or large migrations and allow for temporary disk usage.
- Production uses `DB_MAX_CONNS=15` for OmniVODs and PostgreSQL settings `max_connections=50`, `shared_buffers=128MB` and `effective_cache_size=384MB`. The last value is a planner estimate. Leave connection and memory headroom for sync and maintenance.

Prefer indexed time ranges and bounded batches for chat queries. Start heavy background work with one worker and reuse results across viewers. Before increasing concurrency, measure peak memory, swap activity, disk I/O and playback latency during concurrent sync and replay. Recheck these deployment details when the host or configuration changes.

