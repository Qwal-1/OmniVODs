# Archived chat activity

The Heatmap control is available on web library recordings with YouTube or Kick playback. The graph appears with the player controls. On phones in portrait, a thin strip expands over the video when you pause, tap the video or scrub. The chart icon beside playback opens Heatmap settings. On mobile, the shared preview stays centered. Use **Show heatmap** to turn it on or off. Guests save visibility and peak settings in the browser. Signed-in viewers save them to their account. Emote filters clear on refresh or when opening a different VOD. The default shows up to five emotes and eight additional dots, with fewer on narrow screens to prevent overlap. Hover, focus or scrub across a dot to see the emote. Chat settings are independent.

The colored wave follows playback, with upcoming activity in silver. Hover the graph or seekbar for a shared preview with the seek time, available thumbnail and chapter, and up to three emote images with counts. The message row labels the start of the busiest visible 15-second interval. Click or tap the graph to seek there. With keyboard focus, use the arrow keys to preview and Enter to seek. The curve smooths full UTC-aligned 15-second intervals. At narrow widths a column shows its busiest interval. Gaps are transparent. Opening a VOD with the heatmap enabled automatically requests missing hours. Coverage fills in as each hour completes. The generation button retries failed hours after automatic retries finish. An empty covered interval has zero messages. Select up to five DGG emotes to see the number of distinct normalized nicknames using any selected token per interval. A nickname can count again in the next interval. Peak buttons seek to the setup 15 seconds earlier. The original seekbar still scrubs normally.

## Configuration

| Variable | Default | Values |
| --- | --- | --- |
| `CHAT_ACTIVITY_DISPLAY` | `public` | `off`, `admin`, `members` for signed-in users, `public` |
| `CHAT_ACTIVITY_GENERATE` | `on-demand` | `requested` only builds archive hours requested by authorized viewers. Opening an archive sends a separate POST for missing hours. Background discovery and unrelated completed imports do not start builds in this mode. `false` pauses the worker and disables POST. `on-demand` builds completed imports and sealed live hours, prefetches newly discovered archives ending within the last day and queues older missing hours when viewed. `pilot` limits builds to the last three completed UTC hours. `true` processes all eligible queued work. |
| `CHAT_ACTIVITY_PAGE_DELAY_MS` | `25` | Minimum wait after each full 256-message page. Accepts 10–100 ms. |
| `CHAT_ACTIVITY_IMPORT_INTERVAL_SEC` | `15` | Wait after each background provider import attempt before starting another. Accepts 5–3600 seconds. Cached summaries can still build during this pause. |
| `CHAT_ACTIVITY_BUDGET_MB` | `0` | Optional soft cap in MiB on stored completed payloads. Zero disables size eviction. |

With generation paused, imports and archive discovery still record work. Enabling full generation can start a backlog. Pilot mode advances with the clock. A completed cached hour or a request for an eligible VOD is needed to produce data. In pilot mode a request entirely outside the window returns 422. The display gate applies to both endpoints. Disable both settings to hide the feature and pause background work.

While the library reports an active stream, all enabled generation modes also build five-minute UTC blocks without a viewer. After a ten-second grace period the archiver queues only blocks with continuous DGG coverage and a successful flush. The same throttled worker prioritizes these jobs. On startup, at five-minute boundaries and when a viewer opens a live player, the worker checks the active stream for missing finished blocks within the last 24 hours. Recovery uses only stored chat and leaves empty 15-second intervals blank when continuous capture cannot be verified. It never marks the replay hour complete. Live players use server-sent events to refresh the filtered graph on publication or reconnect. Each block contains twenty 15-second intervals. Completed hourly summaries take precedence. Provisional rows expire at the hourly cleanup after 24 hours or earlier under chat retention. Display permissions still apply.

The database keeps one current revision per UTC hour of the canonical replay timeline. A completed live or provider window identifies the source. VOD upserts and Kick completion queue discovery through database triggers. Message changes and window replacements invalidate previous results transactionally. A single worker leases jobs, reads 256 messages per page in timestamp and ID order and waits two seconds after each job. After each full page it releases the connection and sleeps for 19 times the read and counting time, subject to the configured minimum and a 120 ms maximum. This targets about 5% active time during paging. Individual queries, provider imports, catalog processing and publication can still burst. The settings leave foreground replay unchanged. It uses replay's hourly provider fetch, deduplication and per-day offset hints. Import errors retry after one, two and four minutes. Catalog failures retain totals. Each build stores the catalog ETag. Increment `db.ActivityRules` for incompatible counting changes. Old versions are hidden and scheduled for replacement.

The chat and poll cleanup pass also removes heatmap hours starting before the same CHAT_RETENTION_DAYS cutoff, even if the worker is paused. Admin stats show the PostgreSQL size of the hourly table including indexes and TOAST storage. No exception for retaining derived data past expiry is enabled. When configured, the worker batches recent accesses once a minute and evicts up to 64 least recently used completed summaries per pass. The payload budget excludes indexes, metadata, dead tuples and WAL. Explicit window deletion also removes the summary.

## API

`GET /api/vods/{id}/chat-activity?from=...&to=...&emotes=A,B` reads a half-open range of UTC hour boundaries in epoch milliseconds, at most 24 hours. Omitted bounds default to the first page. Omit emotes for message totals. The client positions full bins using the effective replay origin and the same cumulative Kick gap shifts as chat. Only UTC ranges, counting rules, revisions, generation availability and sorted filter IDs affect the response cache. Grouped sets and nicknames stay private.

`POST` to the same range queues missing hours. The client polls GET with backoff while generation is pending. GET never requests chat or assets upstream. Rate limits apply separately to generation.

## Verification and rollout

Run `go test ./...`, `node web/tests/activity.test.mjs` with a Node version supporting TypeScript stripping, and `npm run build` in `web`. For optional integration tests set `ACTIVITY_TEST_DATABASE` to a local PostgreSQL URL whose role may create a temporary database. Each test drops its own temporary database on exit. Never use production for these fixtures.

```sh
go test ./internal/api -run TestActivityPostgres -v
ACTIVITY_LOAD_TEST=1 go test ./internal/api -run TestActivityReplayLoad -count=5 -v
go test ./internal/chat ./internal/api -run '^$' -bench Activity -benchmem
```

The synthetic workload uses 2, 22 and 200 messages per interval. It reports build times, table size including indexes and replay database read p95 with one and four readers. The microbenchmarks compare distinct counting with flushing each message separately and time filtering eight hours. Allocations per operation measure allocation volume. Measure peak memory separately on the deployment host.

For an admin-only test, explicitly set the `admin` display and `requested` generation settings. Check available disk and establish a playback baseline before opening one archive. Compare quiet, typical and busy cached hours with matched concurrent playback. Check worker logs for build durations, bytes, retries and reaction availability. In requested mode, `activity replay stats` reports request counts, 5xx responses and p95 for the most recent 512 origin chat reads in each nonempty window (roughly 30 seconds). It excludes CDN cache hits. Treat small samples as inconclusive. Use debug logs for activity service latency. Check coverage and relation size with the following read-only query.

```sql
SELECT count(*) FILTER (WHERE payload IS NOT NULL) AS covered_hours,
       count(*) FILTER (WHERE due IS NOT NULL AND requested) AS requested_pending_hours,
       count(*) FILTER (WHERE due IS NULL AND payload IS NULL) AS unavailable_hours,
       pg_total_relation_size('chat_activity') AS total_bytes
FROM chat_activity;
```

Project 367 days by multiplying measured bytes per covered hour by 8,808. Small samples include fixed PostgreSQL page overhead. Track CPU, cgroup peak memory, swap, disk I/O, playback errors, chat p95 and progress saves. Pause generation for sustained swapping, playback errors or a repeatable increase over 10% in chat p95. Retest with per-message sets only if distinct counting causes a regression. A metric change requires a new rules version and updated labels. Expand the audience only after measuring the pilot.
