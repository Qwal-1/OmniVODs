<p align="center">
  <img src="web/public/favicon.svg" alt="OmniVODs logo" width="84" height="84" />
</p>

<h1 align="center">OmniVODs</h1>

<p align="center">
  Destiny VOD library and synchronized <code>destiny.gg</code> (DGG) chat replay player built with Go, React, TypeScript, Tailwind CSS, and PostgreSQL.
  <br />
  <a href="https://omnivods.com"><strong>omnivods.com</strong></a> · <a href="https://github.com/Qwal-1/OmniVODs-TV"><strong>Android TV App (OmniVODs-TV)</strong></a>
</p>

## Screenshots

| VOD Library & Search |
| :---: |
| ![OmniVODs VOD Library](docs/screenshots/home.png) |

| Synchronized DGG Chat Replay | LWOD Chapters & Category Filters |
| :---: | :---: |
| ![Watch page with synchronized DGG chat replay](docs/screenshots/watch-chat.png) | ![Watch page with LWOD chapters panel](docs/screenshots/watch-chapters.png) |

## Credits

OmniVODs relies on and wouldn't exist without these projects:

- **[polecat.me](https://polecat.me)** — powers the synchronized DGG chat replay via its daylogs API.
- **[Last Week on Destiny (LWOD)](https://drive.google.com/drive/folders/1aRv251i5bZIk223SDssmdvksKvrEYHdK)** — chapter timestamps, topics, and VOD archive sheets.
- **[OmniBased](https://www.youtube.com/@OmniBased)** — YouTube VOD archive channel.

## Features

- **Unified VOD Library, Live Detection & Archive Backfill**: Indexes the full `@OmniBased` YouTube VOD archive (via InnerTube pagination + public RSS), Kick VODs (with native HLS playback & quality/speed controls), active YouTube/Kick live streams, and multi-year **Last Week on Destiny (LWOD)** chapter timestamps (including non-YouTube mirror links and split-stream matching).
- **Advanced Search & Filters**: Full-text search across VOD titles and LWOD chapters backed by PostgreSQL `pg_trgm` GIN indexes, with inline query syntax (`AND`, `OR`, `-negation`/`NOT`, `"exact phrases"`, `date:`, `after:`/`before:`, `cat:`, `in:title`/`in:chapters`, `has:chat`/`has:chapters`), an interactive syntax cheat sheet (`?`), collapsible Filters panel (including **Unwatched / In Progress / Watched** status filters), result term highlighting, and chapter hover tooltips.
- **Automatic LWOD Discovery & Deep Links**: Automatically resolves the current week's LWOD Google Sheet tab from the LWOD Google Drive archive on periodic sync, searches older weeks on demand, and links directly to the exact monthly sheet, weekly tab, and row for each VOD.
- **Custom VOD URLs & Chat-Only Mode**:
  - Paste any YouTube or Kick VOD link (with an optional timezone-aware start-time picker) to watch with synchronized DGG chat replay.
  - **Chat Only Replay**: Open standalone synchronized DGG chat replay for any date and time, with timezone selection, chat alignment, and resizable width.
- **Synchronized DGG Chat Replay**:
  - Official DGG emotes (animated sprites, directional modifiers & CSS variants), flairs, combo collapsing, greentext, `/me` actions, `||spoiler||` tags, `#platform/slug` shorthand links, and DGG-style `NSFW` / `NSFL` / `SPOILER` link highlights & underlines.
  - Left-click any chatter's name (or mentioned name) to highlight their messages and follow conversations; **right-click** a username on desktop to preview their recent messages from the last 2 hours.
  - Chat settings for **Highlight Destiny**, **Hide NSFW / Hide NSFL messages**, **Ignore users** (with **Harsh ignore** to also hide mentions), **Ignore keywords**, toggleable timestamps, and configurable visible line count.
  - **Sync by chat message**: Search for a message seen on screen to snap chat sync to that exact moment (+ configurable delay), plus live delay nudge controls.
  - Plug-and-play `chat.Provider` backend (backed by [polecat.me](https://polecat.me) with 1-hour PostgreSQL caching and automatic 367-day retention pruning).
- **YouTube & Kick Players**: Embedded YouTube player with YouTube storyboard seekbar thumbnail previews, chapter-segmented seekbar, and browser speed-controller extension support, alongside a native `hls.js` Kick player with hover previews and quality/speed controls, mobile landscape theater layout, and **Screen Wake Lock** to keep mobile screens awake during playback.
- **Watch Progress, Watched Status & Cross-Device Sync**: Track playback progress and mark VODs as **Watched / Unwatched** (clearing progress) directly from homepage cards. Guests save progress, watched state, and chat delay overrides in browser `localStorage`; signing in with **Destiny.gg**, **Discord**, or **Google** OAuth syncs everything across devices in PostgreSQL.
- **Admin Dashboard & Persistent Analytics**: Admin-only Stats modal with persistent all-time unique visitors/watchers, 30-day interactive usage graphs, all-time & 7-day top VODs, per-VOD view counts, PostgreSQL storage metrics, and async full archive backfill controls.
- **Light & Dark Mode**: Persistent theme toggle with automatic system preference detection.
- **Stateless Container**: All state lives in PostgreSQL; runs as non-root (`UID 1000`) with a built-in `/api/health` check. Pre-built multi-arch (`linux/amd64`, `linux/arm64`) images are published to `ghcr.io/qwal-1/omnivods`.

## Android TV Companion App

OmniVODs has a dedicated Android TV / Google TV companion app: **[Qwal-1/OmniVODs-TV](https://github.com/Qwal-1/OmniVODs-TV)**.

- **Live DGG & All Embeds**: Watch live DGG embeds alongside live DGG chat—great for movie nights and co-streams.
- **Full OmniVODs Experience**: Browse the VOD library, chapters, synced chat replay, search, and watched tracking with quick **QR code login** from your phone or PC.
- **Built for TV Remotes**: Custom D-pad navigation, a S0undTV-style transparent chat overlay, SmartTube-style player controls, and in-app update notifications.

Download the latest APK from the [OmniVODs-TV Releases](https://github.com/Qwal-1/OmniVODs-TV/releases) page (or via `https://omnivods.com/tv.apk`).

## Quick Start (Docker Compose)

```bash
cp .env.example .env
docker compose up -d --build
```

Open `http://localhost:8080`.

To run a pre-built image instead of building locally, replace `build: .` in [docker-compose.yml](docker-compose.yml) with `image: ghcr.io/qwal-1/omnivods:latest`.

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `LISTEN_ADDR` | `:8080` | HTTP listen address |
| `STATIC_DIR` | `./web/dist` | Path to built frontend assets |
| `DATABASE_URL` | *(required unless `PG*` set)* | PostgreSQL connection string (or use `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGDATABASE`, `PGSSLMODE`) |
| `DB_MAX_CONNS` | `25` | PostgreSQL connection pool max connections |
| `LWOD_DRIVE_FOLDER_ID` | `1aRv251i5bZIk223SDssmdvksKvrEYHdK` | Root LWOD Google Drive archive folder for automatic weekly sheet discovery |
| `SHEETS_CONFIG` | *(empty)* | Optional JSON array `[{"id":"...","gid":"...","label":"..."}]` of extra Google Sheets to sync |
| `YOUTUBE_CHANNEL_ID` | `UClt_id2lCH-wIFjiMWSMCWA` | YouTube channel ID for public RSS sync (`@OmniBased`) |
| `YOUTUBE_LIVE_CHANNEL` | `@destiny` | YouTube channel handle/ID checked for active live streams |
| `KICK_CHANNEL` | `destiny` | Kick channel slug for VOD metadata & HLS playback |
| `CHAT_PROVIDER` | `polecat` | Chat log provider implementation |
| `POLECAT_BASE_URL` | `https://polecat.me/api` | Base URL for the Polecat daylogs API |
| `CHAT_RETENTION_DAYS` | `367` | Days to retain cached DGG chat logs in PostgreSQL before automatic pruning (`0` disables) |
| `SYNC_INTERVAL` | `30m` | Background sync interval (`0` disables periodic sync) |
| `RECENT_SYNC_INTERVAL` | `5m` | Faster LWOD chapter sync for recent VODs from the last 48h (`0` disables) |
| `PUBLIC_BASE_URL` | `http://localhost:8080` | Public origin used for OAuth redirect URIs and `Secure` cookie defaults |
| `SESSION_SECRET` | *(required if OAuth enabled)* | Secret key (>= 16 chars) for signing ephemeral OAuth state cookies |
| `COOKIE_SECURE` | *(auto from `PUBLIC_BASE_URL`)* | Override `Secure` flag on session/OAuth cookies (`true`/`false`) |
| `ALLOWED_ORIGIN` | *(empty = same-origin)* | Optional explicit CORS origin (no wildcard `*`) |
| `TRUST_PROXY_HEADERS` | `false` | Trust `X-Forwarded-For` / `X-Real-IP` for per-IP rate limiting behind a reverse proxy |
| `TRUST_CLOUDFLARE_HEADERS` | `false` | Trust `CF-Connecting-IP` for client IP detection when running behind Cloudflare |
| `DGG_CLIENT_ID` / `DGG_CLIENT_SECRET` | *(empty)* | Enable Destiny.gg OAuth (`{PUBLIC_BASE_URL}/api/auth/callback/dgg`) |
| `DISCORD_CLIENT_ID` / `DISCORD_CLIENT_SECRET` | *(empty)* | Enable Discord OAuth (`{PUBLIC_BASE_URL}/api/auth/callback/discord`) |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | *(empty)* | Enable Google OAuth (`{PUBLIC_BASE_URL}/api/auth/callback/google`) |
| `ADMIN_IDENTITIES` | *(empty)* | Comma-separated admin identities (e.g., `dgg:12345,discord:987654321`) for manual Sync, Full Archive Backfill, and Admin Stats |
| `ADMIN_SECRET` | *(empty)* | Optional Bearer token for headless `POST /api/sync` automation |
| `SITE_CONTACT` | *(empty)* | Optional footer contact text shown next to the GitHub link (e.g., `Maintained by Qwal in DGG`) |
| `SITE_CONTACT_URL` | *(empty)* | Optional URL (`https://` or `mailto:`) making `SITE_CONTACT` clickable |
| `DEFAULT_CHAT_DELAY_SEC` | `2` | Default chat replay delay/offset in seconds (`-3600` to `3600`) for VODs without a personal sync override |
| `DEFAULT_CHAT_MAX_LINES` | `180` | Default visible chat lines (`20` to `500`) |
| `DEFAULT_CHAT_SHOW_TIMESTAMPS` | `false` | Show timestamps in chat replay by default |
| `DEFAULT_CHAT_HIGHLIGHT_DESTINY` | `true` | Highlight Destiny's messages and mentions by default |
| `DEFAULT_CHAT_HIDE_NSFW` | `false` | Hide NSFW-flagged chat links by default |
| `DEFAULT_CHAT_HIDE_NSFL` | `false` | Hide NSFL-flagged chat links by default |
| `DEFAULT_CHAPTER_BAR_POS` | `sidebar` | Default active chapter bar position (`sidebar` or `video`) |

## Public Deployment & OAuth Setup

- **Guests** can watch VODs, use chapters/chat, and keep watch progress + chat delay adjustments locally in `localStorage` without an account.
- **OAuth Login**: Configure any combination of `DGG_*`, `DISCORD_*`, and `GOOGLE_*` credentials along with `PUBLIC_BASE_URL` and `SESSION_SECRET`. On login, existing guest `localStorage` progress is automatically merged into the user's account.
- **Admin Controls**: `POST /api/sync`, `GET /api/sync/status`, and `GET /api/admin/stats` require an identity listed in `ADMIN_IDENTITIES` (or `Authorization: Bearer <ADMIN_SECRET>` for `POST /api/sync`).
- **Hardening & Caching**: Built-in per-IP tiered rate limiting, `Cache-Control` / `ETag` headers on hot read endpoints (CDN-friendly for guests), singleflight upstream deduplication, short-TTL Kick playback/manifest caching, gzip compression, security headers, request body limits, and server timeouts. Set `TRUST_PROXY_HEADERS=true` behind a reverse proxy or `TRUST_CLOUDFLARE_HEADERS=true` behind Cloudflare.

## Live stream and VOD matching

[Matching rules, fallbacks, duplicate handling and troubleshooting](docs/vod-matching.md)

## Development

```bash
# Backend tests
go test -v ./...

# Frontend dev server
cd web && npm install && npm run dev
```
