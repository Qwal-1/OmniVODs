# How OmniVODs matches live streams and recordings

One broadcast can produce several recordings after a disconnect. The unit of matching is one playable segment. A YouTube upload has its own video ID, a Kick recording has its own UUID, and a chapter sheet can refer to the original livestream under yet another ID. An OmniBased upload becomes the library record for a segment when sync can identify it.

## Where the records come from

| Input | What sync records | When it runs |
|---|---|---|
| Kick channel videos | A cached Kick recording and a standalone library row keyed by `kick:<uuid>`. Entries need a UUID and a parseable start time. | Full, Kick and recent sync |
| OmniBased uploads | A library row keyed by `yt:<videoID>`. The RSS title must begin with a date in YYYY-MM-DD form followed by “destiny” (case-insensitive). The date comes from the title. A missing title suffix produces a placeholder. | Full, YouTube and recent sync. Historical backfill reads the uploads playlist. |
| Main YouTube channel live feed | The original video ID, title, thumbnail and start time when available. The row uses the reported start's UTC date or today's UTC date. A known live start is carried in `sheet_start_ms` even before sheets arrive. | Full, YouTube, YouTube-live, Kick and recent sync |
| Last Week on Destiny (LWOD) sheets | The sheet link, date, source video, chapters and a start time when available. The parser interprets Miami local time using America/New_York. The furthest chapter start supplies a duration estimate that can be short of the end of playback. | Full, sheets, recent, historical backfill and on-demand chapter lookup |

A full run processes these inputs in table order. Startup runs a full sync. The default full interval is 30 minutes and the default recent interval is 5 minutes. The recent job runs when its interval is positive and shorter than the full interval. Recent sheet processing uses the last 48 hours and looks up the weeks covering both endpoints to handle rollovers. A Kick-only run refreshes Kick and checks YouTube live, then re-scores up to 100 existing YouTube library rows using their stored metadata. It can change a Kick link and trigger a handover. Its link update writes the Kick UUID and start time and can refresh the title.

### How a stream qualifies as live

YouTube live detection first checks the channel's Streams tab through InnerTube when it can resolve the channel ID. It accepts a current LIVE badge in the modern or legacy renderer and tries the player endpoint for an exact start time. A successful browse with no live badge ends the check. A browse error or unresolved channel ID falls back to the channel's `/live` HTML, which must contain a current-live marker and a canonical watch ID. An upcoming stream alone is insufficient. Set `YOUTUBE_LIVE_CHANNEL` to `off` or `none` to disable detection. An empty environment value falls back to `@destiny`.

Kick requires the channel to be live and the recording's reported duration to be zero. With a known channel live start, the recording start must be within five minutes. Without one, the fallback accepts a start up to 18 hours old. Library responses also require the cached Kick live flag to have been refreshed within two hours. Discovering a YouTube livestream and displaying the linked Kick live status are separate operations. [YouTube live detection](../internal/youtube/live.go) · [Kick ingestion](../internal/kick/client.go)

## How a YouTube or sheet row chooses a Kick replay

`MatchKickVOD` scores every eligible cached Kick candidate independently. It returns the highest score if it reaches **0.45**. There is no reservation of a Kick UUID and no required margin over the runner-up. Two rows with indistinguishable inputs can choose the same replay. Equal scores keep the first candidate encountered. The PostgreSQL candidate list is ordered by descending Kick start time.

* **Time (T).** Use the exact sheet/live timestamp if present, with a six-hour search window. Otherwise parse the row date and use **17:00 UTC** with a 24-hour window. This is a fixed UTC approximation throughout the year. Missing both usable inputs ends the search. Within the window, T is one minus the absolute start difference divided by the window.
* **Title (S).** Lowercase Unicode letters and digits, replace runs of other characters with spaces, and trim. Empty titles score zero, equal normalized titles score one, and either normalized title containing the other scores 0.85. Otherwise use the number of shared distinct words divided by the number of distinct words across both titles. Empty strings, the case-sensitive prefix “Destiny VOD (”, and “TBD” followed by zero or more digits (case-insensitive) are placeholders on the incoming row.
* **Duration (D).** When both runtimes are positive, divide the shorter by the longer. A one-second difference between long recordings has little effect. Missing duration uses the alternate formula below.

| Incoming evidence | Additional eligibility rule | Both durations known | Duration missing |
|---|---|---|---|
| Empty normalized title or placeholder | Exact start required, within 1.5 hours | 0.70 T + 0.30 D | T |
| Usable title and exact start | Reject if S < 0.35 **and** difference > 1.5 hours | 0.55 T + 0.30 D + 0.15 S | 0.65 T + 0.35 S |
| Usable title and date only | Reject if S < 0.35 **and** difference > 2 hours | 0.50 S + 0.30 T + 0.20 D | 0.65 S + 0.35 T |

In the last cell only, multiply the score by 0.75 when the YouTube runtime is zero and the Kick recording lasts 1–599 seconds. This makes a brief crash recording less likely to win against a full broadcast. There is no universal duration-mismatch veto in this matcher. When nothing qualifies, a new row can remain standalone. An ordinary upsert with an empty incoming Kick UUID preserves an existing link. [Matcher and sync targets](../internal/sync/syncer.go)

### Split Kick recordings matched to one YouTube VOD

When Kick splits a stream across a brief disconnect while YouTube keeps a single continuous VOD (for example, the Dec 15–16, 2026 stream where YouTube ran 32,972s and Kick produced a 24,212s Part 1 followed 77s later by an 8,759s Part 2), `MatchKickVODParts` tries to extend the primary `MatchKickVOD` anchor backwards and forwards across contiguous cached Kick recordings. Both durations must be positive and the anchor must be more than 120 seconds shorter than the YouTube runtime.

- Each adjacent part must start within `-60s` to `+15 min` of the previous part's end, have a compatible title (similarity of at least 0.65 to the anchor or YouTube title, an empty or placeholder candidate, or no usable reference title), and keep the combined duration within `yt.DurationSec + 300s` (or be currently live).
- A multi-part chain (up to 6 parts) is stored in `vods.kick_vod_ids` (with `vods.kick_vod_id` remaining Part 1) only when the combined duration is closer to `yt.DurationSec` than the single anchor and covers at least 85% of it (or is within 300s), or when the final part is live.
- All linked Kick UUIDs are hidden as standalone rows in the all-sources library view, resolve to the canonical YouTube row on `kick:<uuid>` lookup, and stream as one continuous HLS playlist via `/api/kick/stitch/manifest.m3u8` using `#EXT-X-DISCONTINUITY`. Disconnect gaps between parts are passed to `ChatReplay` so chat stays aligned in later parts on both YouTube and Kick.

## Which runtime wins

| Database duration_source | Evidence | Write behavior |
|---|---|---|
| 2 | Positive runtime from the requested upload's YouTube player details. The video ID must match and the player must not identify an active live broadcast. | Replaces an estimate or listing runtime, even when shorter. Regular RSS sync reuses a stored player runtime. |
| 1 | Runtime from the channel uploads listing for that exact video ID. | Replaces estimates or an earlier listing value. A stored player runtime takes precedence. |
| 0 | Estimate, such as a linked Kick runtime, a sheet chapter timestamp, or a row created before provenance was recorded. | Between estimates the database keeps the larger value. Estimates cannot overwrite a stored listing or player runtime. |

For a recent RSS upload, sync checks for a stored player runtime, tries the watch page if needed, then consults the first uploads-listing page if player evidence is unavailable. The listing is fetched at most once per sync run and indexed by video ID. This handles an HTTP 200 watch page containing LOGIN_REQUIRED with no video details. RSS discovery still has to succeed. Historical OmniBased backfill reads the paginated listing directly. When neither source gives a usable runtime, regular sync falls back to the ordinary matcher and may copy the chosen Kick runtime. A sheet import may raise its chapter estimate to the matched Kick duration, or reuse the canonical row's known duration. Storage enforces provenance across these writes. [Runtime extraction](../internal/youtube/metadata.go) · [Uploads listing](../internal/youtube/channel.go) · [Storage precedence](../internal/db/store.go)

## How chapters and the original livestream move to an upload

**When a sheet arrives**, sync matches the sheet row against Kick first. It then looks for a canonical OmniBased upload in this order. Only rows marked `from_youtube_rss` qualify, including OmniBased rows discovered by backfill.

1. If the sheet links a canonical upload, take that one, whatever its date. LWOD sometimes dates a recording a day off.
2. Pick the first canonical upload already linked to the same Kick UUID.
3. Among uploads on the sheet date, try a canonical title containing the original 11-character YouTube ID. Skip candidates when both Kick UUIDs are known and disagree.
4. Score candidates on that date, again skipping conflicting known Kick UUIDs, and uploads that another entry on the tabs read together links. Duration counts here only if **both recordings are at least 300 seconds**. With title similarity ≥ 0.65 and usable durations, reject a duration ratio below 0.65, else score 0.45 S + 0.55 D. With title similarity ≥ 0.70 and no usable duration pair, score 0.80 S. Otherwise a usable duration ratio ≥ 0.90 qualifies on duration alone with score 0.75 D. Keep the highest eligible score; ties keep the first. Same-date database queries order canonical rows first, then earliest creation time.

On success, sync redirects chapter IDs and sheet metadata to the upload. It prefers a real canonical title, then a matched Kick title where applicable. A superseded original YouTube row can be merged. A sheet pointing to a non-YouTube mirror or a placeholder YouTube URL (such as `https://youtu.be/TBD3` with logged chapters before the real video ID is pasted) is parsed as `lwod_mirror` when it has at least one chapter and can contribute chapters to a canonical upload; empty placeholder templates and unmatched mirrors are skipped. An unmatched original YouTube entry can still stand alone.

**When a placeholder block has no canonical upload yet**, sync tries the original livestream row, so chapters logged during a stream show up before the editors paste its link. This applies only to placeholder YouTube links, not to other mirrors. All of these must hold, otherwise the block is skipped and tried again on the next sync:

* The block has a start time. Every start time known for the row (YouTube or Kick) is within 3 minutes of it, and at least one is known. LWOD start times normally agree with Kick within 100 seconds.
* The row's Kick link and the block's Kick match do not name different recordings.
* The row's video has no block of its own. Sync checks every tab it reads together and the tab the row's current chapters came from. The same rule stops a placeholder block from attaching to an OmniBased upload linked on those tabs.
* No other placeholder block on the tab starts within 10 minutes, and exactly one livestream row fits.
* The last logged timestamp is not in the future and does not run more than 2 minutes past a finished Kick match.

Titles are not compared, because YouTube and Kick titles often differ for the same stream. The search covers the sheet's Miami date and the UTC date. The row keeps its title, date and start time. Pasting the real link later replaces the chapters through the normal path. If that link names a different video, the livestream that held the chapters loses them, unless both share a Kick recording and are therefore the same broadcast.

**When an upload arrives**, handover searches noncanonical YouTube candidates by Kick UUID and by date, deduplicating candidate IDs. It rechecks each candidate's Kick match against the available Kick list. Equal nonempty Kick UUIDs qualify for a merge. If either UUID is missing, the fallback requires equal nonempty dates, two nonplaceholder titles and title similarity ≥ 0.75. This fallback has no runtime threshold. Two known, conflicting UUIDs block it. Two canonical uploads are excluded from this handover; backfill cleanup has separate rules below.

**When someone opens a recording without chapters**, on-demand lookup locks that VOD, rechecks for chapters already imported, then searches the relevant LWOD week. It uses the same matching path. An opened standalone Kick row can receive chapters when the sheet independently matches its exact UUID. A confirmed miss can be cached. An incomplete fetch, failed Kick lookup or failed write keeps the miss inconclusive. [Sheet import, canonical selection and handover](../internal/sync/syncer.go)

## What a merge changes

The database merges in a transaction. The target ID survives. A canonical upload is protected from being merged into a noncanonical target. Missing source or target rows are harmless retries.

* The target keeps its existing Kick UUID, start times and manual start where present. A nonzero source manual offset can fill a zero target offset. Sheet references follow the source if the target lacks them or the source has more chapters and a sheet reference.
* The more complete chapter list wins by **count**. Equal counts keep the target list. A target with listing or player duration retains it. Otherwise the larger runtime wins; the source's provenance is not promoted to verified evidence for another ID.
* Per-user progress keeps the greatest watched position and latest watch timestamp. Existing target user sync overrides take precedence. Linking a standalone Kick row to a YouTube row also moves its progress there, so a stream started on Kick resumes on YouTube. The most recently watched position wins in that case. This also applies when a match is set by hand. Unique viewers are combined, including those from the linked standalone Kick row. The superseded YouTube row is deleted at the end of the transaction.

In the homepage's all-sources view, a standalone Kick row is hidden when any YouTube row links to its UUID. The Kick source filter can still show it. A lookup by Kick UUID prefers a linked YouTube record. For chat alignment, the base start preference is manual, then Kick, then sheet, with the manual offset applied afterward. A wrong Kick link can therefore affect both playback selection and chat timing. [Merge and library queries](../internal/db/store.go) · [Chat start resolution](../internal/db/models.go)

## Backfill cleanup and unavailable recordings

After historical backfill, cleanup deletes undated YouTube rows and compares YouTube records within each date. Both durations must be at least ten minutes and within 15 seconds of each other. Different part numbers prevent a merge (for example Part 1 and Part 2, or 1/2 and 2/2), and so does a part number on only one of the titles, because the halves of a split recording can be equally long. This cleanup has no title-similarity or equal-Kick-UUID requirement.

Before a merge, cleanup asks YouTube whether the preferred copy is still available. If it's private or gone and the other copy is available, the other one is kept and receives the chapters. If YouTube gives no clear answer, both stay until the next backfill.

The preferred target is ranked by 1000 points per chapter, 500 for a Kick link, 200 for a sheet start, 50 for an OmniBased upload and 10 for a title free of the two replacement separator characters checked by the implementation. There is no explicit ID tie-breaker in the comparator. The database's canonical-target protection still applies. [Backfill and duplicate cleanup](../internal/sync/backfill.go)

During normal sync, absence from a provider listing alone is insufficient to establish expiry. Full and Kick sync can check up to ten cached Kick recordings missing from a nonempty fresh channel list, oldest first, once they are at least seven days old. Confirmed expiry removes the standalone replay and unlinks it while retaining Kick start time for chat. For unmatched noncanonical YouTube rows without a Kick mirror, availability checks use oEmbed. HTTP 401, 403 and 404 indicate unavailability; transient failures preserve the row. A failed Kick catalogue lookup skips mirror-dependent deletions. A watch-page bot check during runtime lookup is a separate operation from oEmbed availability. [Sync cleanup](../internal/sync/syncer.go) · [YouTube availability](../internal/youtube/metadata.go)

## Worked example and production diagnosis

The interrupted December 10 stream had three YouTube IDs. The original `4Zk4-vl46rk` and reupload `hfURtf1QUvI` both ran 41:20. The restarted upload `smfrws0j5Jw` ran 5:21:38 according to the player and 5:21:39 on the listing. The two reuploads shared a title and date. On a host where YouTube withheld player metadata, the short upload had inherited a 19,298-second estimate and matched the long Kick replay. The listing fallback supplies 2,480 and 19,299 seconds by exact ID before scoring. This lets each upload choose its own Kick segment and lets the original hand over to the short reupload.

To inspect another case, compare IDs, runtime provenance and starts before interpreting matching titles. This query is read-only. Replace the date as needed.

```sql
SELECT id, from_youtube_rss, duration_sec, duration_source,
       sheet_row, sheet_start_ms, kick_vod_id, kick_vod_ids, kick_start_ms, updated_at
FROM vods
WHERE source = 'youtube' AND date = '2026-12-10'
ORDER BY sheet_start_ms, id;
```

A sync log's matched count covers successful matching operations; it does not establish that each segment has the right partner. Inspect the linked Kick UUID and its runtime, then compare with the exact YouTube ID's player or listing. The automated split-stream regression exercises the blocked player, a shared listing fetch, and two distinct Kick selections. [Regression test](../internal/sync/listing_test.go) · [Matcher tests](../internal/sync/matcher_test.go)
