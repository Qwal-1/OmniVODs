# OmniVODs agent instructions

## Local Docker verification

After every change, including documentation edits, run `docker compose up -d --build` from the repository root. Verify that the local OmniVODs container is running and healthy, and leave it running for testing.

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
