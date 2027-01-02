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

| VOD Library |
| :---: |
| ![VOD library](docs/screenshots/home.webp) |

| Synchronized DGG Chat Replay | LWOD Chapters |
| :---: | :---: |
| ![Watch page with synchronized DGG chat replay](docs/screenshots/watch-chat.webp) | ![Watch page with the chapter list open over chat](docs/screenshots/watch-chapters.webp) |

| Clip Editor | Chat Only |
| :---: | :---: |
| ![Clip editor over the watch page](docs/screenshots/clip.webp) | ![Chat-only page](docs/screenshots/chat-only.webp) |

| Colour Themes | Phone |
| :---: | :---: |
| ![The watch page in four colour themes](docs/screenshots/themes.webp) | <img src="docs/screenshots/phone.webp" alt="Watch page on a phone" width="300" /> |

## Credits

OmniVODs uses these community resources.

- **[polecat.me](https://polecat.me)** supplies historical DGG chat through its daylogs API. OmniVODs also archives live DGG messages and polls.
- **[Last Week on Destiny (LWOD)](https://drive.google.com/drive/folders/1aRv251i5bZIk223SDssmdvksKvrEYHdK)** — chapter timestamps, topics, and VOD archive sheets.
- **[OmniBased](https://www.youtube.com/@OmniBased)** — YouTube VOD archive channel.

## Watching a VOD

The library combines OmniBased uploads, Kick recordings and current streams. Sync discovers LWOD sheets automatically and can look up missing chapters when you open a recording. See [how records are matched](docs/vod-matching.md) for the source and timing rules.

- **Find a recording.** **Search** (or the `/` key) opens a panel for titles, LWOD chapters, dates, topics, watch status and sorting. The question mark in the search field lists operators such as `"exact phrase"`, `after:`, `cat:`, `in:chapters` and `has:chat`. The chapter count on a card shows its chapters without opening the recording.
- **Keep track of what you watched.** The eye on each card is open for a new recording, half shut for one in progress and shut for a watched one. Click it to mark the recording as watched, and again to clear the mark and its progress.
- **Choose a source.** Switch between linked YouTube and Kick recordings when both are available. A library card with both recordings is split: click the side of the player you want. Both players support playback speed and subtitles. Kick also has quality selection and audio only, and remembers its volume and quality in this browser. On YouTube, **Video quality** opens YouTube's own menu, because YouTube accepts a choice only there. A bar below the video leads back, or keeps YouTube's player. **Use YouTube's player** in the same place keeps YouTube's controls until you press **OmniVODs player** in the top bar. Both players show chapter segments and thumbnail previews when available. On desktop, the YouTube player returns focus to the embed so Video Speed Controller shortcuts work. [Split Kick recordings](docs/vod-matching.md#split-kick-recordings-matched-to-one-youtube-vod) play as a continuous timeline. **Custom VOD** opens a YouTube, Kick, Twitch, Rumble or `.m3u8` link with DGG chat beside it.
- **Follow chapters.** The bar above chat shows the current chapter and how much of it is left. In a narrow chat, the button that moves chat to the other side is in the chat settings. The bookmark on it shows the number of chapters, with a clock while LWOD is still incomplete. Click the bar to open the list over chat, centered on the current chapter. The bookmark rolls up while the list is open. The pin on the bar takes the current chapter off the chat, and only the bookmark stays. The list still shows the chapter at the top, where the pin brings it back to chat. Each device remembers this. The categories above the list filter it. On phones they are one row that you swipe sideways. The list follows playback until you scroll. Select **Current chapter** to go back. Clicking a chapter or using the previous and next chapter buttons skips the seek undo prompt.
- **Use Theater mode.** The button beside fullscreen hides the top bar and side panel. Move the pointer to the top edge, tap there or tab into the header to reveal it. The browser remembers this choice. Mobile portrait keeps chat and chapters below the video. TV has separate layout controls.
- **Share a clip.** Select **Clip** in the player to open the last 30 seconds in an editor. Drag the selection or its ends, or type the times. Add a title if you like, and copy the link. It plays only that part, with its chat, in a window over the VOD page. Clips last from 3 seconds to 10 minutes. They open in the player they were made with and use the other one when that recording is gone. Viewers see the chat timing of whoever made the clip and their own other chat settings. Live streams and custom URLs can't be clipped.
- **Explore reactions.** The heatmap over the seek bar shows how busy chat was. Its settings are under **Heatmap** in the player settings of a YouTube or Kick library player. Hover or scrub to preview the thumbnail, chapter and category where available. Select up to five emotes to see how many chatters used any of them in each 15-second interval. Click the graph to seek or a peak marker to hear the preceding 15 seconds. See [chat activity](docs/chat-activity.md) for live updates, archive generation and storage.
- **Read chat without a video.** **Chat only** replays DGG chat from any date and time in the archive. Drag the line to move within the day, or jump by 10 seconds or 1 minute. Chat can stand left, in the middle, right or fill the window, and the top bar can be hidden. The replay speed is remembered apart from the speed of videos.
- **Use the keyboard.** In both players `Space` or `K` plays and pauses, `J` and `L` skip 10 seconds, the arrow keys skip 5, `M` mutes, `C` toggles subtitles and `F` toggles fullscreen. In Chat only, `Space` plays and pauses and the arrow keys skip 10 seconds, or 1 minute with `Shift`.
- **Pick a look.** The palette button switches between light and dark and holds eight colour themes: Blue-violet, Black, Midnight, Sky, Peach, Lilac, Mint and Rose. Each theme has its own eye colour. Turn off **Moving eyes** in the same menu to keep the eyes still, or turn on **I hate rounded corners** to make everything square. The desktop player bar is a thin row. **Controls** in the player settings switches it to one pill.
- **Customize DGG replay.** Chat settings control font size and emote size (**Chat only** has its own), timestamps, visible lines, highlights for Destiny and for your own list of users, words and phrases, hiding messages with NSFW, NSFL or spoiler links, ignored users and keywords. **Match DGG badge visibility** is on by default. Turn it off to show normally hidden flairs. Click a name to highlight messages or right-click on desktop to preview recent messages. Search for an on-screen message to adjust sync. Archived polls appear when available. Replay supports animated DGG emotes and modifiers, combos, mentions, spoilers and platform links.

### Progress and preferences

Library playback records a local checkpoint about once per second after the first three seconds. Guests use browser local storage. Signed-in viewers use a per-tab checkpoint and normally save to the server every 20 seconds when playback has moved at least three seconds. A newer checkpoint for the same account and unfinished VOD takes precedence on reload. While seek undo is available, normal saves pause. Custom URLs and clips do not save library progress.

Signing in merges guest progress into the account. Chat and heatmap preferences, the colour theme, **Moving eyes**, **I hate rounded corners** and the style of the player bar sync across devices for signed-in viewers. Theater mode stays on the device. Emote selections clear on refresh.

## Android TV Companion App

Install [OmniVODs-TV](https://github.com/Qwal-1/OmniVODs-TV) on Android TV or Google TV from the [latest APK](https://omnivods.com/tv.apk) or [release history](https://github.com/Qwal-1/OmniVODs-TV/releases). Use the QR code to approve sign-in on a phone or computer.

The remote controls library search, chapters, playback and watched status. Choose a side panel or transparent overlay for replay chat. **Live DGG** pairs supported live embeds with live chat. To preview TV navigation in a desktop browser, open [TV mode](http://localhost:8080/?tv=1). [Return to the web layout](http://localhost:8080/?tv=0) in the same tab.

## Quick start with Docker Compose

For a new checkout, run these commands from the repository root. Keep an existing `.env` if you already have one.

```sh
cp -n .env.example .env
docker compose up -d --build
docker compose ps
curl -fsS http://localhost:8080/api/health
```

Once the services are healthy, open [localhost:8080](http://localhost:8080). The app initializes the PostgreSQL schema and starts a background sync. The library can take time to populate. Check `docker compose logs --tail=100 omnivods` for progress. For older recordings, open the admin account menu and select **Full Archive Backfill → Backfill All (OmniBased + LWOD)**. Separate actions import just uploads or chapters. Check free disk space first. **Site Stats** in the same menu shows usage, popular VODs and database storage by table.

The supplied [Compose file](docker-compose.yml) uses PostgreSQL 17 and the named volume `pgdata`. Keep the same project and volume across upgrades. Each container keeps at most 30 MB of logs. To use a published image, replace `build: .` with `image: ghcr.io/qwal-1/omnivods:latest` or pin a version such as `ghcr.io/qwal-1/omnivods:0.5.10`. Run `docker compose pull omnivods` followed by `docker compose up -d`. Images support AMD64 and ARM64.

## Environment variables

[.env.example](.env.example) lists local defaults. Compose reads `PORT` (host port, default 8080) and `POSTGRES_USER`, `POSTGRES_PASSWORD` and `POSTGRES_DB` (each defaults to `omnivods`). It builds the app's `DATABASE_URL` from those values and fixes the internal port at 8080. Set `PUBLIC_BASE_URL` to the browser-facing origin if you change the port. The sample database credentials are for local development. Avoid `@` and `/` in `POSTGRES_PASSWORD`: Compose inserts it into the URL as is, and the server would misread the host.

The table lists **application** defaults. Compose only passes variables listed under `services.omnivods.environment`. For additional settings such as `DB_MAX_CONNS`, add a mapping there or use a local `docker-compose.override.yml` like this one.

```yaml
services:
  omnivods:
    environment:
      DB_MAX_CONNS: "${DB_MAX_CONNS:-25}"
      RECENT_SYNC_INTERVAL: "${RECENT_SYNC_INTERVAL:-5m}"
```

Apply configuration changes with `docker compose up -d`. When running the Go server directly, export the variables in its environment.

| Variable | Default | Description |
| --- | --- | --- |
| `LISTEN_ADDR` | `:8080` | HTTP listen address |
| `STATIC_DIR` | `./web/dist` | Path to built frontend assets |
| `DATABASE_URL` | Required unless using the PG variables | PostgreSQL connection string (or use `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGDATABASE`, `PGSSLMODE`) |
| `DB_MAX_CONNS` | `25` | Maximum pool connections (1–200) |
| `LWOD_DRIVE_FOLDER_ID` | `1aRv251i5bZIk223SDssmdvksKvrEYHdK` | Root LWOD Google Drive archive folder for automatic weekly sheet discovery |
| `SHEETS_CONFIG` | *(empty)* | Optional JSON array `[{"id":"...","gid":"...","label":"..."}]` of extra Google Sheets to sync |
| `YOUTUBE_CHANNEL_ID` | `UClt_id2lCH-wIFjiMWSMCWA` | YouTube channel ID for public RSS sync (`@OmniBased`) |
| `YOUTUBE_LIVE_CHANNEL` | `@destiny` | YouTube channel handle/ID checked for active live streams |
| `KICK_CHANNEL` | `destiny` | Kick channel slug for VOD metadata & HLS playback |
| `CHAT_PROVIDER` | `polecat` | Chat log provider implementation |
| `POLECAT_BASE_URL` | `https://polecat.me/api` | Base URL for the Polecat daylogs API |
| `CHAT_RETENTION_DAYS` | `367` | Days to keep chat, polls and hourly heatmaps. Full sync prunes expired data. Zero disables this cutoff |
| `CHAT_ACTIVITY_DISPLAY` | `public` | Heatmap access for `public`, `members`, `admin` or `off` |
| `CHAT_ACTIVITY_GENERATE` | `on-demand` | Archive and live generation policy. See [generation modes](docs/chat-activity.md#configuration) |
| `CHAT_ACTIVITY_PAGE_DELAY_MS` | `25` | Minimum delay after a full worker page (10–100 ms) |
| `CHAT_ACTIVITY_IMPORT_INTERVAL_SEC` | `15` | Background provider import cooldown (5–3600 seconds) |
| `CHAT_ACTIVITY_BUDGET_MB` | `0` | Optional hourly payload budget in MiB. Zero disables size eviction |
| `SYNC_INTERVAL` | `30m` | Full sync interval. Zero disables both timers. Startup still syncs once |
| `RECENT_SYNC_INTERVAL` | `5m` | Recent sync including the last 48 hours of LWOD chapters. Runs only when positive and shorter than `SYNC_INTERVAL` |
| `PUBLIC_BASE_URL` | `http://localhost:8080` | Public origin used for OAuth redirect URIs and `Secure` cookie defaults |
| `SESSION_SECRET` | *(required if OAuth enabled)* | Secret key (at least 16 bytes) for signing ephemeral OAuth state cookies |
| `COOKIE_SECURE` | *(auto from `PUBLIC_BASE_URL`)* | Override `Secure` flag on session/OAuth cookies (`true`/`false`) |
| `ALLOWED_ORIGIN` | *(empty = same-origin)* | Optional explicit CORS origin (no wildcard `*`) |
| `TRUST_PROXY_HEADERS` | `false` | Trust `X-Forwarded-For` / `X-Real-IP` for per-IP rate limiting behind a reverse proxy |
| `TRUST_CLOUDFLARE_HEADERS` | `false` | Trust `CF-Connecting-IP` for client IP detection when running behind Cloudflare |
| `DGG_CLIENT_ID` / `DGG_CLIENT_SECRET` | *(empty)* | Enable Destiny.gg OAuth (`{PUBLIC_BASE_URL}/api/auth/callback/dgg`) |
| `DISCORD_CLIENT_ID` / `DISCORD_CLIENT_SECRET` | *(empty)* | Enable Discord OAuth (`{PUBLIC_BASE_URL}/api/auth/callback/discord`) |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | *(empty)* | Enable Google OAuth (`{PUBLIC_BASE_URL}/api/auth/callback/google`) |
| `ADMIN_IDENTITIES` | *(empty)* | Comma-separated admin identities (e.g., `dgg:12345,discord:987654321`) for manual Sync, Full Archive Backfill, and Admin Stats |
| `ADMIN_SECRET` | *(empty)* | Optional bearer token granting access to all three admin routes below |
| `SITE_CONTACT` | *(empty)* | Optional footer contact text shown next to the GitHub link (e.g., `Maintained by Qwal in DGG`) |
| `SITE_CONTACT_URL` | *(empty)* | Optional URL (`https://` or `mailto:`) making `SITE_CONTACT` clickable |
| `DEFAULT_CHAT_DELAY_SEC` | `2` | Default chat replay delay/offset in seconds (`-3600` to `3600`) for VODs without a personal sync override |
| `DEFAULT_CHAT_MAX_LINES` | `180` | Default visible chat lines (`20` to `500`) |
| `DEFAULT_CHAT_SHOW_TIMESTAMPS` | `false` | Show timestamps in chat replay by default |
| `DEFAULT_CHAT_HIGHLIGHT_DESTINY` | `true` | Highlight Destiny's messages and mentions by default |
| `DEFAULT_CHAT_HIDE_NSFW` | `false` | Hide NSFW-flagged chat links by default |
| `DEFAULT_CHAT_HIDE_NSFL` | `false` | Hide NSFL-flagged chat links by default |
| `DEFAULT_CHAPTER_BAR_POS` | `sidebar` | No longer used by the website, which shows the current chapter above chat |

## Public deployment and sign-in

Guests can watch without OAuth. To enable login, set `PUBLIC_BASE_URL`, a random `SESSION_SECRET` and the client ID and secret for each enabled provider. Register the matching callback URLs from the table above. Keep credentials out of version control. A sign-in lasts 30 days from the last visit, because loading a page or saving progress renews it at most once a day.

Set `ADMIN_IDENTITIES` for the accounts that manage sync, backfill and Stats. The same admin middleware protects `POST /api/sync`, `GET /api/sync/status` and `GET /api/admin/stats`. If configured, `Authorization: Bearer <ADMIN_SECRET>` also grants access to all three. Treat it as an admin credential.

Leave forwarded-header trust disabled unless the app receives requests through a trusted proxy that controls the corresponding headers. For live heatmap updates and TV chat, allow long-lived server-sent event streams through the proxy without buffering.

## Development and verification

Use Go 1.27 or later and Node.js 26, the version the tests and the Docker build use. The Vite dev server proxies `/api` to the local backend on port 8080. Start the Compose stack first.

```sh
go test ./...
cd web
npm ci
npx playwright-core install --only-shell chromium
npm run typecheck
npm run lint
npm test
npm run test:player
npm run dev
```

The [player regression test](web/tests/browser/youtube-focus.test.mjs) uses a cross-origin frame to check desktop keyboard routing for Video Speed Controller. Run it when changing focus, player controls or shortcuts. After code, dependency or Docker changes, rebuild from the repository root with `docker compose up -d --build` and verify the health endpoint. Documentation-only changes do not need a rebuild.

- [Live detection, VOD matching and chapter handover](docs/vod-matching.md)
- [Heatmap configuration, API and load tests](docs/chat-activity.md)
- [Project instructions](AGENTS.md)

Docker builds accept `APP_VERSION` and `APP_REPO_URL` as build arguments for frontend version and repository links. The image runs as UID 1000 and serves the built frontend from `/app/web/dist`.

The [test workflow](.github/workflows/tests.yml) runs the server, web and player tests on pull requests, not on pushes to `main`. Pushing a `v*` tag starts the [publication workflow](.github/workflows/docker.yml), which runs the same tests first and, only if they pass, publishes the multi-architecture image and creates the GitHub release.
