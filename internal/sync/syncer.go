package sync

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"

	"golang.org/x/sync/singleflight"

	"github.com/Qwal-1/omnivods/internal/config"
	"github.com/Qwal-1/omnivods/internal/db"
	"github.com/Qwal-1/omnivods/internal/kick"
	"github.com/Qwal-1/omnivods/internal/sheets"
	"github.com/Qwal-1/omnivods/internal/youtube"
)

type Syncer struct {
	store                 db.Store
	cfg                   config.Config
	httpClient            *http.Client
	lwod                  *sheets.LWODResolver
	checkYouTubeAvailable func(ctx context.Context, videoID string) (bool, error)
	checkKickAvailable    func(ctx context.Context, uuid string) (bool, error)
	mu                    sync.Mutex
	lastRun               time.Time
	lookupSF              singleflight.Group
	backfillMu            sync.Mutex
	backfillStatus        BackfillStatus
	baseCtx               context.Context
}

func NewSyncer(store db.Store, cfg config.Config) *Syncer {
	client := &http.Client{Timeout: 30 * time.Second}
	return &Syncer{
		store:      store,
		cfg:        cfg,
		httpClient: client,
		lwod:       sheets.NewLWODResolver(cfg.LWODFolderID, client),
		checkYouTubeAvailable: func(ctx context.Context, videoID string) (bool, error) {
			return youtube.CheckVideoAvailable(ctx, client, videoID)
		},
	}
}

func (s *Syncer) Start(ctx context.Context) {
	s.backfillMu.Lock()
	s.baseCtx = ctx
	s.backfillMu.Unlock()

	go func() {
		if err := s.RunOnce(ctx); err != nil {
			slog.Warn("initial sync completed with warnings", "err", err)
		}
		if s.cfg.SyncInterval <= 0 {
			return
		}
		ticker := time.NewTicker(s.cfg.SyncInterval)
		defer ticker.Stop()

		var recentTicker *time.Ticker
		var recentCh <-chan time.Time
		if s.cfg.RecentSyncInterval > 0 && s.cfg.RecentSyncInterval < s.cfg.SyncInterval {
			recentTicker = time.NewTicker(s.cfg.RecentSyncInterval)
			defer recentTicker.Stop()
			recentCh = recentTicker.C
		}

		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if s.isBackfillRunning() {
					continue
				}
				if err := s.RunOnce(ctx); err != nil {
					slog.Warn("periodic sync completed with warnings", "err", err)
				}
			case <-recentCh:
				if s.isBackfillRunning() {
					continue
				}
				if _, err := s.RunTarget(ctx, "recent_sheets"); err != nil {
					slog.Warn("recent chapter sync completed with warnings", "err", err)
				}
			}
		}
	}()
}

type SyncStats struct {
	SheetsVODs  int       `json:"sheetsVods"`
	YouTubeVODs int       `json:"youtubeVods"`
	KickVODs    int       `json:"kickVods"`
	Matched     int       `json:"matched"`
	SyncedAt    time.Time `json:"syncedAt"`
}

func (s *Syncer) RunOnce(ctx context.Context) error {
	_, err := s.RunTarget(ctx, "all")
	return err
}

func (s *Syncer) RunOnceWithStats(ctx context.Context) (SyncStats, error) {
	return s.RunTarget(ctx, "all")
}

func (s *Syncer) RunTarget(ctx context.Context, target string) (SyncStats, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if target == "" {
		target = "all"
	}

	var stats SyncStats
	var firstErr error
	var activeKickUUIDs map[string]struct{}

	// 1. Fetch Kick VODs when target is "all", "kick", or "recent_sheets" (5m live check).
	if (target == "all" || target == "kick" || target == "recent_sheets") && s.cfg.KickChannel != "" {
		kickVODs, err := kick.FetchChannelVODs(ctx, s.httpClient, s.cfg.KickChannel)
		if err != nil {
			slog.Warn("kick sync failed (keeping cached kick vods)", "channel", s.cfg.KickChannel, "err", err)
			if firstErr == nil {
				firstErr = err
			}
		} else {
			if len(kickVODs) > 0 {
				activeKickUUIDs = make(map[string]struct{}, len(kickVODs))
			}
			for _, kv := range kickVODs {
				if activeKickUUIDs != nil {
					activeKickUUIDs[kv.UUID] = struct{}{}
				}
				if err := s.store.UpsertKickVOD(ctx, kv); err != nil {
					slog.Warn("upsert kick vod failed", "uuid", kv.UUID, "err", err)
					if firstErr == nil {
						firstErr = fmt.Errorf("upsert kick vod %s: %w", kv.UUID, err)
					}
					continue
				}
				startMs := kv.StartMs
				vod := db.VOD{
					ID:           "kick:" + kv.UUID,
					Source:       "kick",
					ExternalID:   kv.UUID,
					Title:        kv.Title,
					Date:         time.UnixMilli(kv.StartMs).UTC().Format("2006-01-02"),
					DurationSec:  kv.DurationSec,
					ThumbnailURL: kv.ThumbnailURL,
					PlaybackURL:  kv.SourceURL,
					KickStartMs:  &startMs,
					KickVODID:    kv.UUID,
				}
				if err := s.store.UpsertVODWithChapters(ctx, vod, nil); err != nil {
					slog.Warn("upsert kick library vod failed", "uuid", kv.UUID, "err", err)
					if firstErr == nil {
						firstErr = fmt.Errorf("upsert kick library vod %s: %w", kv.UUID, err)
					}
					continue
				}
				stats.KickVODs++
			}
		}
	}

	allKick, kickListErr := s.store.ListKickVODs(ctx)
	kickMirrorsKnown := kickListErr == nil
	if kickListErr != nil {
		slog.Warn("list kick vods failed; skipping mirror-dependent deletions", "err", kickListErr)
		if firstErr == nil {
			firstErr = fmt.Errorf("list kick vods: %w", kickListErr)
		}
	}

	// 2. Sync YouTube RSS feed (@OmniBased) when target is "all", "youtube", or "recent_sheets" (5m tick).
	if (target == "all" || target == "youtube" || target == "recent_sheets") && s.cfg.YouTubeChannelID != "" {
		ytVODs, err := youtube.FetchChannelRSS(ctx, s.httpClient, s.cfg.YouTubeChannelID)
		if err != nil {
			slog.Warn("youtube rss sync failed", "channel_id", s.cfg.YouTubeChannelID, "err", err)
			if firstErr == nil {
				firstErr = err
			}
		} else {
			var listingDurations map[string]int
			for _, v := range ytVODs {
				verified, err := s.store.PlayerDuration(ctx, v.ID)
				if err == nil && verified == 0 {
					meta, err := youtube.FetchVideoMetadata(ctx, s.httpClient, v.ExternalID)
					if err == nil && meta.PlayerDurationSec > 0 {
						verified = meta.PlayerDurationSec
					}
				}
				if verified > 0 {
					v.DurationSec = verified
					v.DurationSource = db.DurationYouTubePlayer
				} else {
					if listingDurations == nil {
						listingDurations = make(map[string]int)
						uploads, err := youtube.FetchRecentChannelVideos(ctx, s.httpClient, s.cfg.YouTubeChannelID)
						if err != nil {
							slog.Warn("youtube uploads listing unavailable", "err", err)
						}
						for _, upload := range uploads {
							listingDurations[upload.ExternalID] = upload.DurationSec
						}
					}
					if duration := listingDurations[v.ExternalID]; duration > 0 {
						v.DurationSec = duration
						v.DurationSource = db.DurationYouTubeListing
					}
				}
				if parts := MatchKickVODParts(v, allKick); len(parts) > 0 {
					match := parts[0]
					startMs := match.StartMs
					v.KickStartMs = &startMs
					v.KickVODID = match.UUID
					v.KickVODIDs = kickPartUUIDs(parts)
					if totalDur := kickPartsDuration(parts); v.DurationSec == 0 && totalDur > 0 {
						v.DurationSec = totalDur
					}
					if isPlaceholderTitle(v.Title) && match.Title != "" {
						v.Title = match.Title
					}
					stats.Matched++
				}
				if err := s.store.UpsertVODWithChapters(ctx, v, nil); err != nil {
					slog.Warn("upsert youtube rss vod failed", "id", v.ID, "err", err)
					continue
				}
				s.handoverToOmniBased(ctx, v, allKick)
				stats.YouTubeVODs++
			}
		}
	}

	// 2b. Check main YouTube channel (/live) for an active livestream so live YouTube streams
	// appear immediately and link with the live Kick stream even before LWOD logs them.
	if (target == "all" || target == "youtube" || target == "youtube_live" || target == "kick" || target == "recent_sheets") && s.cfg.YouTubeLiveChannel != "" {
		liveInfo, err := youtube.FetchChannelLiveStream(ctx, s.httpClient, s.cfg.YouTubeLiveChannel)
		if err != nil {
			slog.Warn("youtube live check failed", "channel", s.cfg.YouTubeLiveChannel, "err", err)
		} else if liveInfo != nil {
			liveDate := time.Now().UTC().Format("2006-01-02")
			if liveInfo.StartMs != nil {
				liveDate = time.UnixMilli(*liveInfo.StartMs).UTC().Format("2006-01-02")
			}
			v := db.VOD{
				ID:             "yt:" + liveInfo.VideoID,
				Source:         "youtube",
				ExternalID:     liveInfo.VideoID,
				Title:          liveInfo.Title,
				Date:           liveDate,
				ThumbnailURL:   liveInfo.ThumbnailURL,
				SheetStartMs:   liveInfo.StartMs,
				FromYouTubeRSS: false,
			}
			if parts := MatchKickVODParts(v, allKick); len(parts) > 0 {
				match := parts[0]
				startMs := match.StartMs
				v.KickStartMs = &startMs
				v.KickVODID = match.UUID
				v.KickVODIDs = kickPartUUIDs(parts)
				if isPlaceholderTitle(v.Title) && match.Title != "" {
					v.Title = match.Title
				}
				stats.Matched++
			}
			if v.Title == "" {
				v.Title = fmt.Sprintf("Destiny Live (%s)", liveDate)
			}
			if err := s.store.UpsertVODWithChapters(ctx, v, nil); err != nil {
				slog.Warn("upsert live youtube vod failed", "id", v.ID, "err", err)
			} else {
				slog.Info("synced live youtube stream", "id", v.ID, "kick_vod_id", v.KickVODID, "title", v.Title)
				stats.YouTubeVODs++
			}
		}
	}

	// 3. Sync LWOD Google Sheets (auto-discovered current week + any explicit SHEETS_CONFIG) when target is "all", "sheets", or "recent_sheets".
	if target == "all" || target == "sheets" || target == "recent_sheets" {
		recentCutoffDate := ""
		if target == "recent_sheets" {
			recentCutoffDate = time.Now().UTC().Add(-48 * time.Hour).Format("2006-01-02")
		}
		upsertParsed := func(parsed []sheets.ParsedVOD) {
			for _, item := range parsed {
				if recentCutoffDate != "" && item.VOD.Date != "" && item.VOD.Date < recentCutoffDate {
					continue
				}
				_, matched, err := s.upsertSheetVODWithOptions(ctx, item, allKick, nil, kickMirrorsKnown)
				if err != nil {
					slog.Warn("upsert sheet vod failed", "id", item.VOD.ID, "err", err)
					continue
				}
				if matched {
					stats.Matched++
				}
				stats.SheetsVODs++
			}
		}

		// Auto-discover the LWOD sheet/tab(s) covering both ends of the 48-hour window so
		// rollovers across weeks, months, or years never miss late chapter edits.
		if s.lwod != nil {
			nowUTC := time.Now().UTC()
			todayStr := nowUTC.Format("2006-01-02")
			prev2dStr := nowUTC.Add(-48 * time.Hour).Format("2006-01-02")
			parsed, err := s.lwod.FindWeekVODsForDates(ctx, []string{todayStr, prev2dStr})
			if err != nil {
				slog.Warn("lwod auto-discovery sync failed", "dates", []string{todayStr, prev2dStr}, "err", err)
				if firstErr == nil {
					firstErr = err
				}
			}
			if len(parsed) > 0 {
				upsertParsed(parsed)
			}
		}

		for _, sh := range s.cfg.Sheets {
			parsed, err := sheets.FetchSheetCSV(ctx, s.httpClient, sh.ID, sh.GID)
			if err != nil {
				slog.Warn("sheet sync failed", "sheet", sh.ID, "gid", sh.GID, "err", err)
				if firstErr == nil {
					firstErr = err
				}
				continue
			}
			upsertParsed(parsed)
		}
	} else if target == "kick" && kickMirrorsKnown {
		// Re-match existing YouTube VODs against freshly synced Kick VODs and refresh live titles.
		ytItems, _, err := s.store.ListVODs(ctx, db.ListVODsParams{Source: "youtube", Limit: 100})
		if err == nil {
			for _, it := range ytItems {
				if parts := MatchKickVODParts(it.VOD, allKick); len(parts) > 0 {
					match := parts[0]
					partIDs := kickPartUUIDs(parts)
					if err := s.store.UpdateVODKickMatch(ctx, it.ID, match.UUID, partIDs, match.StartMs, match.Title); err == nil {
						it.VOD.KickVODID = match.UUID
						it.VOD.KickVODIDs = partIDs
						startMs := match.StartMs
						it.VOD.KickStartMs = &startMs
						stats.Matched++
					}
				}
				if it.FromYouTubeRSS {
					s.handoverToOmniBased(ctx, it.VOD, allKick)
				}
			}
		}
	}

	if kickMirrorsKnown && (target == "all" || target == "kick") && len(activeKickUUIDs) > 0 {
		s.pruneExpiredKickVODs(ctx, activeKickUUIDs, allKick)
	}
	if kickMirrorsKnown && (target == "all" || target == "sheets" || target == "youtube") {
		s.pruneUnavailableYouTubeVODs(ctx)
	}
	if target == "all" && s.cfg.ChatRetentionDays > 0 {
		cutoffMs := time.Now().UTC().AddDate(0, 0, -s.cfg.ChatRetentionDays).UnixMilli()
		if delMsgs, delWins, err := s.store.PruneOldChatLogs(ctx, cutoffMs); err != nil {
			slog.Warn("prune old chat logs failed", "retention_days", s.cfg.ChatRetentionDays, "err", err)
		} else if delMsgs > 0 || delWins > 0 {
			slog.Info("pruned expired chat logs", "retention_days", s.cfg.ChatRetentionDays, "deleted_messages", delMsgs, "deleted_windows", delWins)
		}
	}

	s.lastRun = time.Now().UTC()
	stats.SyncedAt = s.lastRun
	slog.Info("sync completed", "target", target, "sheets_vods", stats.SheetsVODs, "youtube_vods", stats.YouTubeVODs, "kick_vods", stats.KickVODs, "matched", stats.Matched)
	return stats, firstErr
}

// LookupChaptersForVOD searches the LWOD Google Drive archive for the weekly tab covering
// detail.Date, imports any VODs/chapters found on that tab, and returns true if chapters were found.
// Concurrent requests for the same VOD are serialized so public traffic cannot stampede Google Sheets.
func (s *Syncer) LookupChaptersForVOD(ctx context.Context, detail *db.VODDetail) bool {
	if s.lwod == nil || detail == nil || detail.Date == "" {
		return false
	}

	ch := s.lookupSF.DoChan(detail.ID, func() (any, error) {
		lookupCtx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		return s.lookupChaptersForVODOnce(lookupCtx, detail), nil
	})
	select {
	case <-ctx.Done():
		return false
	case res := <-ch:
		found, _ := res.Val.(bool)
		return found
	}
}

func (s *Syncer) lookupChaptersForVODOnce(ctx context.Context, detail *db.VODDetail) bool {
	// Re-check DB in case an earlier concurrent request already imported chapters for this VOD.
	if fresh, err := s.store.GetVODDetail(ctx, detail.ID, ""); err == nil && fresh != nil && len(fresh.Chapters) > 0 {
		return true
	}

	parsed, fetchErr := s.lwod.FindWeekVODsForDate(ctx, detail.ID, detail.Date)
	if errors.Is(fetchErr, sheets.ErrNegativeCached) {
		return false
	}
	if fetchErr != nil {
		// Log partial or total fetch errors, but still process any rows that were fetched.
		// Never negative-cache when a fetch error could explain the target's absence.
		slog.Warn("on-demand lwod lookup failed", "vod", detail.ID, "date", detail.Date, "err", fetchErr)
		if len(parsed) == 0 {
			return false
		}
	}
	if len(parsed) == 0 {
		// Resolver already negative-cached this confirmed miss; do not extend its expiry.
		return false
	}

	allKick, kickListErr := s.store.ListKickVODs(ctx)
	kickMirrorsKnown := kickListErr == nil
	if kickListErr != nil {
		slog.Warn("on-demand lwod list kick vods failed; skipping mirror-dependent deletions", "vod", detail.ID, "err", kickListErr)
	}

	foundForTarget := false
	// Track whether any incomplete fetch, match lookup, or write failure could explain not finding the target.
	inconclusive := fetchErr != nil || kickListErr != nil

	for _, item := range parsed {
		savedID, _, err := s.upsertSheetVODWithOptions(ctx, item, allKick, nil, kickMirrorsKnown)
		if err != nil {
			slog.Warn("upsert lwod vod failed", "id", item.VOD.ID, "err", err)
			inconclusive = true
			continue
		}
		if savedID == detail.ID && len(item.Chapters) > 0 {
			foundForTarget = true
		}
		// If the user opened a standalone Kick VOD, attach chapters if this LWOD entry matched it!
		if detail.Source == "kick" && len(item.Chapters) > 0 && kickMirrorsKnown {
			match := MatchKickVOD(item.VOD, allKick)
			if match != nil && match.UUID == detail.ExternalID {
				updated := detail.VOD
				updated.SheetID = item.VOD.SheetID
				updated.SheetGID = item.VOD.SheetGID
				updated.SheetRow = item.VOD.SheetRow
				if err := s.store.UpsertVODWithChapters(ctx, updated, item.Chapters); err != nil {
					slog.Warn("upsert standalone kick lwod chapters failed", "vod", detail.ID, "err", err)
					inconclusive = true
				} else {
					foundForTarget = true
				}
			}
		}
	}

	if !foundForTarget {
		if !inconclusive {
			s.lwod.MarkNotFound(detail.ID)
		}
	} else {
		slog.Info("on-demand lwod chapters imported", "vod", detail.ID, "date", detail.Date)
	}
	return foundForTarget
}

// upsertSheetVOD matches a parsed LWOD sheet VOD against Kick and any existing canonical
// OmniBased YouTube RSS VOD. If an OmniBased upload already exists for the same stream,
// LWOD chapters and sheet metadata are redirected onto it (and any superseded live-stream
// row is merged and removed).
func (s *Syncer) upsertSheetVOD(ctx context.Context, item sheets.ParsedVOD, allKick []db.KickVOD) (string, bool, error) {
	return s.upsertSheetVODWithOptions(ctx, item, allKick, nil, true)
}

func (s *Syncer) upsertSheetVODWithCache(ctx context.Context, item sheets.ParsedVOD, allKick []db.KickVOD, availCache map[string]bool) (string, bool, error) {
	return s.upsertSheetVODWithOptions(ctx, item, allKick, availCache, true)
}

func (s *Syncer) upsertSheetVODWithOptions(ctx context.Context, item sheets.ParsedVOD, allKick []db.KickVOD, availCache map[string]bool, kickMirrorsKnown bool) (string, bool, error) {
	matched := false
	sheetStartMs := item.VOD.SheetStartMs
	sheetEndSec := item.VOD.DurationSec // furthest logged timestamp, before Kick raises the estimate
	var kickMatch *db.KickVOD
	kickParts := MatchKickVODParts(item.VOD, allKick)
	if parts := kickParts; len(parts) > 0 {
		match := parts[0]
		kickMatch = &match
		startMs := match.StartMs
		item.VOD.KickStartMs = &startMs
		item.VOD.KickVODID = match.UUID
		item.VOD.KickVODIDs = kickPartUUIDs(parts)
		if totalDur := kickPartsDuration(parts); totalDur > item.VOD.DurationSec {
			item.VOD.DurationSec = totalDur
		}
		matched = true
	}

	// An upload linked by another entry has its own chapters. A placeholder is checked below instead.
	others := item.LinkedVideoIDs
	if item.Placeholder {
		others = nil
	}
	canonical, err := s.findCanonicalOmniBased(ctx, item.VOD, others)
	if err != nil {
		return "", matched, fmt.Errorf("find canonical omnibased vod: %w", err)
	}
	if canonical != nil && item.Placeholder {
		if _, linked := item.LinkedVideoIDs[canonical.ExternalID]; linked {
			return "", false, nil // the upload is linked to its own block
		}
	}
	if canonical != nil {
		if canonical.ID != item.VOD.ID {
			if item.VOD.Source != "lwod_mirror" {
				if err := s.store.MergeVODInto(ctx, item.VOD.ID, canonical.ID); err != nil {
					slog.Warn("merge live vod before lwod redirect failed", "from", item.VOD.ID, "to", canonical.ID, "err", err)
				}
			}
			slog.Info("redirecting lwod chapters to omnibased upload", "from_id", item.VOD.ID, "canonical_id", canonical.ID, "chapters", len(item.Chapters))
			item.VOD.ID = canonical.ID
			item.VOD.Source = canonical.Source
			item.VOD.ExternalID = canonical.ExternalID
			item.VOD.ThumbnailURL = canonical.ThumbnailURL
		}
		item.VOD.FromYouTubeRSS = true
		if canonical.DurationSec > 0 {
			item.VOD.DurationSec = canonical.DurationSec
		}
		if !isPlaceholderTitle(canonical.Title) {
			item.VOD.Title = canonical.Title
		} else if kickMatch != nil && kickMatch.Title != "" {
			item.VOD.Title = kickMatch.Title
		}
		for i := range item.Chapters {
			item.Chapters[i].VODID = canonical.ID
		}
		matched = true
	} else if item.VOD.Source == "lwod_mirror" {
		// The editors often log chapters during the stream and paste the video link later. Attach
		// such a block to the original livestream when its start time identifies it.
		live, err := s.findLiveForPlaceholder(ctx, item, sheetEndSec, kickParts)
		if err != nil {
			return "", false, fmt.Errorf("find livestream for lwod placeholder: %w", err)
		}
		if live == nil {
			// Non-YouTube mirror (e.g. Odysee) or placeholder with no matching YouTube row:
			// do not insert an unplayable mirror row into the library.
			slog.Debug("skipping unmatched lwod block without youtube link", "id", item.VOD.ID, "date", item.VOD.Date, "chapters", len(item.Chapters))
			return "", false, nil
		}
		slog.Info("attaching lwod placeholder chapters to livestream", "from_id", item.VOD.ID, "to", live.ID, "chapters", len(item.Chapters))
		item.VOD.ID = live.ID
		item.VOD.Source = live.Source
		item.VOD.ExternalID = live.ExternalID
		item.VOD.ThumbnailURL = live.ThumbnailURL
		item.VOD.Title = live.Title
		item.VOD.Date = live.Date
		// Keep the row's own start time so later syncs compare against independent evidence.
		item.VOD.SheetStartMs = nil
		for i := range item.Chapters {
			item.Chapters[i].VODID = live.ID
		}
		matched = true
	} else if kickMatch != nil && kickMatch.Title != "" {
		// For live / non-OmniBased streams, Kick is the most consistent and freshest title source.
		item.VOD.Title = kickMatch.Title
	} else if kickMirrorsKnown && item.VOD.Source == "youtube" && !item.VOD.FromYouTubeRSS {
		// Unmatched non-RSS YouTube VOD (no OmniBased upload and no Kick mirror):
		// skip/delete it if YouTube reports it private/unavailable.
		avail := true
		var err error
		if availCache != nil {
			if cached, ok := availCache[item.VOD.ExternalID]; ok {
				avail = cached
			} else {
				avail, err = s.isYouTubeAvailable(ctx, item.VOD.ExternalID)
				if err == nil {
					availCache[item.VOD.ExternalID] = avail
				}
			}
		} else {
			avail, err = s.isYouTubeAvailable(ctx, item.VOD.ExternalID)
		}
		if err == nil && !avail {
			slog.Debug("skipping unavailable non-rss youtube vod without kick mirror", "id", item.VOD.ID, "date", item.VOD.Date)
			_ = s.store.DeleteVOD(ctx, item.VOD.ID)
			return "", false, nil
		}
	}

	if err := s.store.UpsertVODWithChapters(ctx, item.VOD, item.Chapters); err != nil {
		return "", matched, err
	}
	if !item.Placeholder && sheetStartMs != nil {
		if err := s.clearReplacedPlaceholder(ctx, item, *sheetStartMs); err != nil {
			slog.Warn("clear replaced lwod chapters failed", "id", item.VOD.ID, "err", err)
		}
	}
	return item.VOD.ID, matched, nil
}

// clearReplacedPlaceholder removes chapters that a block gave to another livestream while it had no
// link. Once the block links a different video, a livestream that still points at the same tab and
// start time, but is linked nowhere on it, no longer owns them.
func (s *Syncer) clearReplacedPlaceholder(ctx context.Context, item sheets.ParsedVOD, startMs int64) error {
	if item.VOD.SheetID == "" || item.AmbiguousStart || len(item.Chapters) == 0 {
		return nil
	}
	for _, date := range placeholderDates(item.VOD.Date, startMs) {
		list, err := s.store.FindYouTubeVODsByDate(ctx, date)
		if err != nil {
			return err
		}
		for i := range list {
			c := &list[i]
			if c.FromYouTubeRSS || c.ID == item.VOD.ID || c.SheetID != item.VOD.SheetID || c.SheetGID != item.VOD.SheetGID {
				continue
			}
			if _, linked := item.LinkedVideoIDs[c.ExternalID]; linked || !startsNear(c, startMs) {
				continue
			}
			if c.KickVODID != "" && c.KickVODID == item.VOD.KickVODID {
				continue // same broadcast, so the chapters fit; the upload handover merges the rows
			}
			if err := s.store.ClearSheetChapters(ctx, c.ID, c.SheetID, c.SheetGID); err != nil {
				return err
			}
			slog.Info("cleared lwod chapters now linked to another video", "id", c.ID, "linked_id", item.VOD.ID)
		}
	}
	return nil
}

func (s *Syncer) isYouTubeAvailable(ctx context.Context, videoID string) (bool, error) {
	if s.checkYouTubeAvailable != nil {
		return s.checkYouTubeAvailable(ctx, videoID)
	}
	return youtube.CheckVideoAvailable(ctx, s.httpClient, videoID)
}

func (s *Syncer) isKickAvailable(ctx context.Context, uuid string) (bool, error) {
	if s.checkKickAvailable != nil {
		return s.checkKickAvailable(ctx, uuid)
	}
	return kick.CheckVODPlayable(ctx, s.httpClient, uuid)
}

// pruneExpiredKickVODs checks cached Kick VODs that are no longer returned by the channel's active
// Kick VOD list (and older than 7 days) directly against Kick's playback API. Confirmed 404/410
// expired VODs are unlinked from YouTube VODs (preserving kick_start_ms for chat sync) and deleted
// from kick_vods and standalone kick library rows.
func (s *Syncer) pruneExpiredKickVODs(ctx context.Context, activeUUIDs map[string]struct{}, allKick []db.KickVOD) {
	const (
		minAgeToCheck = 7 * 24 * time.Hour
		maxChecks     = 10
	)
	now := time.Now().UTC()
	checked := 0
	// Iterate oldest-first (allKick is ordered newest-first).
	for i := len(allKick) - 1; i >= 0 && checked < maxChecks; i-- {
		kv := allKick[i]
		if kv.UUID == "" {
			continue
		}
		if _, active := activeUUIDs[kv.UUID]; active {
			continue
		}
		if kv.StartMs > 0 && now.Sub(time.UnixMilli(kv.StartMs)) < minAgeToCheck {
			continue
		}
		checked++
		playable, err := s.isKickAvailable(ctx, kv.UUID)
		if err != nil || playable {
			continue
		}
		unlinked, deletedStandalone, err := s.store.ExpireKickVOD(ctx, kv.UUID)
		if err != nil {
			slog.Warn("expire kick vod failed", "uuid", kv.UUID, "err", err)
			continue
		}
		slog.Info("expired kick vod cleaned up",
			"uuid", kv.UUID,
			"unlinked_youtube", unlinked,
			"deleted_standalone", deletedStandalone,
		)
	}
}

// pruneUnavailableYouTubeVODs removes stale non-RSS YouTube VODs that have no Kick mirror
// and are no longer playable on YouTube (e.g. private/deleted livestream placeholders from LWOD).
func (s *Syncer) pruneUnavailableYouTubeVODs(ctx context.Context) {
	ytItems, _, err := s.store.ListVODs(ctx, db.ListVODsParams{Source: "youtube", Limit: 100})
	if err != nil {
		return
	}
	for _, it := range ytItems {
		if it.FromYouTubeRSS || it.KickVODID != "" {
			continue
		}
		avail, err := s.isYouTubeAvailable(ctx, it.ExternalID)
		if err != nil || avail {
			continue
		}
		if err := s.store.DeleteVOD(ctx, it.ID); err != nil {
			slog.Warn("prune unavailable youtube vod failed", "id", it.ID, "err", err)
			continue
		}
		slog.Info("pruned unavailable non-rss youtube vod without kick mirror", "id", it.ID, "date", it.Date)
	}
}

// findCanonicalOmniBased returns the canonical OmniBased YouTube upload corresponding
// to a parsed LWOD VOD, matching by exact ID, Kick VOD ID, original YT ID in title,
// date + title similarity, or date + duration similarity. The last two skip uploads in others.
func (s *Syncer) findCanonicalOmniBased(ctx context.Context, v db.VOD, others map[string]struct{}) (*db.VOD, error) {
	// An upload that LWOD links is never another one. LWOD can date it a day off, so look on any date.
	if v.Source == "youtube" {
		linked, err := s.store.GetVODDetail(ctx, v.ID, "")
		if err != nil && !errors.Is(err, db.ErrNotFound) {
			return nil, err
		}
		if err == nil && linked.FromYouTubeRSS {
			return &linked.VOD, nil
		}
	}
	if v.KickVODID != "" {
		list, err := s.store.FindYouTubeVODsByKickID(ctx, v.KickVODID)
		if err != nil {
			return nil, err
		}
		for i := range list {
			if list[i].FromYouTubeRSS {
				return &list[i], nil
			}
		}
	}
	if v.Date != "" {
		list, err := s.store.FindYouTubeVODsByDate(ctx, v.Date)
		if err != nil {
			return nil, err
		}
		// 1. Original YouTube livestream ID embedded in OmniBased's title (e.g. "... HxajXFcwUfY").
		if len(v.ExternalID) == 11 {
			for i := range list {
				c := &list[i]
				if !c.FromYouTubeRSS {
					continue
				}
				if v.KickVODID != "" && c.KickVODID != "" && v.KickVODID != c.KickVODID {
					continue
				}
				if strings.Contains(c.Title, v.ExternalID) {
					return c, nil
				}
			}
		}
		// 2. Same date + title/duration scoring.
		// When both have durations, weight title + duration equally so multi-part streams on the same day
		// with identical LWOD titles ("... (part 1)" vs "... (part 2)") match their own part by duration.
		vNorm := ""
		if !isPlaceholderTitle(v.Title) {
			vNorm = normalizeTitle(v.Title)
		}
		var bestCand *db.VOD
		bestScore := 0.0
		for i := range list {
			c := &list[i]
			if !c.FromYouTubeRSS {
				continue
			}
			if _, linked := others[c.ExternalID]; linked {
				continue
			}
			if v.KickVODID != "" && c.KickVODID != "" && v.KickVODID != c.KickVODID {
				continue
			}
			hasDur := v.DurationSec >= 300 && c.DurationSec >= 300
			durRatio := 0.0
			if hasDur {
				minD := math.Min(float64(v.DurationSec), float64(c.DurationSec))
				maxD := math.Max(float64(v.DurationSec), float64(c.DurationSec))
				durRatio = minD / maxD
			}
			titleSim := 0.0
			if vNorm != "" && !isPlaceholderTitle(c.Title) {
				titleSim = titleSimilarity(vNorm, normalizeTitle(c.Title))
			}

			score := 0.0
			if titleSim >= 0.65 && hasDur {
				// Reject gross duration mismatch (e.g. 2m crash vs 5h stream) when durations are known.
				if durRatio < 0.65 {
					continue
				}
				score = titleSim*0.45 + durRatio*0.55
			} else if titleSim >= 0.70 && !hasDur {
				score = titleSim * 0.80
			} else if hasDur && durRatio >= 0.90 {
				// Fallback: very close duration match on the same date even when titles differ.
				score = durRatio * 0.75
			} else {
				continue
			}

			if score > bestScore {
				bestScore = score
				bestCand = c
			}
		}
		if bestCand != nil {
			return bestCand, nil
		}
	}
	return nil, nil
}

const (
	// LWOD start times are logged to the minute and normally agree with the recording within 100s.
	maxPlaceholderStartDiff = 3 * time.Minute
	// Slack for chapter timestamps that run past a finished recording or the current time.
	placeholderEndSlack = 2 * time.Minute
)

// findLiveForPlaceholder returns the original livestream row described by an LWOD block that has
// chapters but no real video link yet. It attaches only on unambiguous evidence, because a missing
// chapter list fixes itself once the link is pasted while a wrong one misleads viewers.
func (s *Syncer) findLiveForPlaceholder(ctx context.Context, item sheets.ParsedVOD, sheetEndSec int, kickParts []db.KickVOD) (*db.VOD, error) {
	if !item.Placeholder || item.AmbiguousStart || item.VOD.SheetStartMs == nil || len(item.Chapters) == 0 {
		return nil, nil
	}
	startMs := *item.VOD.SheetStartMs
	sheetEnd := time.Duration(sheetEndSec) * time.Second

	// Chapters cannot describe a part of the stream that has not aired.
	if sheetEnd > time.Since(time.UnixMilli(startMs))+maxPlaceholderStartDiff+placeholderEndSlack {
		return nil, nil
	}
	// Chapters that outrun a finished recording belong to another one, e.g. the restart after a crash.
	if n := len(kickParts); n > 0 && !kickParts[n-1].IsLive {
		if total := kickPartsDuration(kickParts); total > 0 && sheetEnd > time.Duration(total)*time.Second+placeholderEndSlack {
			return nil, nil
		}
	}

	var found *db.VOD
	for _, date := range placeholderDates(item.VOD.Date, startMs) {
		list, err := s.store.FindYouTubeVODsByDate(ctx, date)
		if err != nil {
			return nil, err
		}
		for i := range list {
			c := &list[i]
			if c.FromYouTubeRSS {
				continue // uploads are matched by findCanonicalOmniBased
			}
			if _, linked := item.LinkedVideoIDs[c.ExternalID]; linked {
				continue
			}
			if c.SheetID != "" && (c.SheetID != item.VOD.SheetID || c.SheetGID != item.VOD.SheetGID) {
				continue // its chapters come from a block on another tab
			}
			if !startsNear(c, startMs) || !kickLinkAgrees(c, kickParts) {
				continue
			}
			if found != nil {
				return nil, nil // two livestreams fit
			}
			found = c
		}
	}
	return found, nil
}

// placeholderDates returns the dates a livestream row can have: the sheet uses the Miami date and
// livestream rows the UTC date, which differ for late streams.
func placeholderDates(sheetDate string, startMs int64) []string {
	dates := []string{sheetDate}
	if utcDate := time.UnixMilli(startMs).UTC().Format("2006-01-02"); utcDate != sheetDate {
		dates = append(dates, utcDate)
	}
	return dates
}

// startsNear reports whether every start time known for the row agrees with startMs.
func startsNear(v *db.VOD, startMs int64) bool {
	known := false
	for _, ms := range []*int64{v.SheetStartMs, v.KickStartMs} {
		if ms == nil {
			continue
		}
		known = true
		if (time.Duration(*ms-startMs) * time.Millisecond).Abs() > maxPlaceholderStartDiff {
			return false
		}
	}
	return known
}

// kickLinkAgrees reports whether the row's Kick link and the block's Kick match are the same
// recording. A missing link or match on either side is no contradiction.
func kickLinkAgrees(v *db.VOD, kickParts []db.KickVOD) bool {
	if v.KickVODID == "" || len(kickParts) == 0 {
		return true
	}
	for _, part := range kickParts {
		if part.UUID == v.KickVODID {
			return true
		}
		for _, uuid := range v.KickVODIDs {
			if part.UUID == uuid {
				return true
			}
		}
	}
	return false
}

// handoverToOmniBased finds any superseded non-OmniBased (live stream) YouTube VODs
// belonging to the same stream as omniVOD and merges their LWOD chapters, sheet metadata,
// and watch progress into omniVOD before deleting the dead live-stream record.
func (s *Syncer) handoverToOmniBased(ctx context.Context, omniVOD db.VOD, allKick []db.KickVOD) {
	if !omniVOD.FromYouTubeRSS {
		return
	}

	seen := map[string]struct{}{}
	var candidates []db.VOD
	addCandidates := func(list []db.VOD) {
		for _, c := range list {
			if c.ID == omniVOD.ID || c.FromYouTubeRSS {
				continue
			}
			if _, ok := seen[c.ID]; ok {
				continue
			}
			seen[c.ID] = struct{}{}
			candidates = append(candidates, c)
		}
	}

	if omniVOD.KickVODID != "" {
		if list, err := s.store.FindYouTubeVODsByKickID(ctx, omniVOD.KickVODID); err == nil {
			addCandidates(list)
		}
	}
	if omniVOD.Date != "" {
		if list, err := s.store.FindYouTubeVODsByDate(ctx, omniVOD.Date); err == nil {
			addCandidates(list)
		}
	}

	omniNorm := normalizeTitle(omniVOD.Title)
	for _, c := range candidates {
		// Re-verify candidate's Kick match against current Kick list so a stale match
		// (e.g. two streams on the same day with different durations) is corrected instead of wrongly merged.
		if len(allKick) > 0 {
			if cParts := MatchKickVODParts(c, allKick); len(cParts) > 0 {
				cMatch := cParts[0]
				cPartIDs := kickPartUUIDs(cParts)
				if cMatch.UUID != c.KickVODID || !equalStringSlices(cPartIDs, c.KickVODIDs) {
					_ = s.store.UpdateVODKickMatch(ctx, c.ID, cMatch.UUID, cPartIDs, cMatch.StartMs, cMatch.Title)
					c.KickVODID = cMatch.UUID
					c.KickVODIDs = cPartIDs
				}
			}
		}

		sameStream := false
		if omniVOD.KickVODID != "" && c.KickVODID == omniVOD.KickVODID {
			sameStream = true
		} else if (omniVOD.KickVODID == "" || c.KickVODID == "") &&
			c.Date != "" && c.Date == omniVOD.Date &&
			!isPlaceholderTitle(c.Title) && !isPlaceholderTitle(omniVOD.Title) &&
			titleSimilarity(omniNorm, normalizeTitle(c.Title)) >= 0.75 {
			sameStream = true
		}
		if !sameStream {
			continue
		}

		if err := s.store.MergeVODInto(ctx, c.ID, omniVOD.ID); err != nil {
			slog.Warn("handover merge failed", "from", c.ID, "to", omniVOD.ID, "err", err)
			continue
		}
		slog.Info("handed over live stream vod to omnibased upload", "from", c.ID, "to", omniVOD.ID, "kick_vod_id", omniVOD.KickVODID)
	}
}

// MatchKickVOD finds the best matching Kick VOD for a YouTube VOD
// based on date/start-time proximity, normalized title similarity, and duration.
func MatchKickVOD(yt db.VOD, candidates []db.KickVOD) *db.KickVOD {
	if len(candidates) == 0 {
		return nil
	}

	var refMs int64
	if yt.SheetStartMs != nil {
		refMs = *yt.SheetStartMs
	} else if t, err := time.Parse("2006-01-02", yt.Date); err == nil {
		// Approximate midday Eastern (~17:00 UTC) when no exact sheet start time is present.
		refMs = t.Add(17 * time.Hour).UnixMilli()
	} else {
		return nil
	}

	ytNorm := ""
	if !isPlaceholderTitle(yt.Title) {
		ytNorm = normalizeTitle(yt.Title)
	}
	bestScore := 0.0
	var best *db.KickVOD

	hasExactStart := yt.SheetStartMs != nil
	for i := range candidates {
		c := &candidates[i]
		diffHours := math.Abs(float64(c.StartMs-refMs)) / float64(time.Hour.Milliseconds())
		maxDiffHours := 24.0
		if hasExactStart {
			// When we have an exact LWOD start timestamp, a Kick VOD >6h away is a different stream
			// (prevents generic reused titles like "Chillin'" from matching the next day's stream).
			maxDiffHours = 6.0
		}
		if diffHours > maxDiffHours {
			continue
		}

		// Time proximity score: 0..1 (1.0 when exact, decaying to 0 at maxDiffHours)
		timeScore := math.Max(0, 1.0-(diffHours/maxDiffHours))
		titleScore := titleSimilarity(ytNorm, normalizeTitle(c.Title))

		hasDur := yt.DurationSec > 0 && c.DurationSec > 0
		durScore := 0.0
		if hasDur {
			minD := math.Min(float64(yt.DurationSec), float64(c.DurationSec))
			maxD := math.Max(float64(yt.DurationSec), float64(c.DurationSec))
			durScore = minD / maxD
		}

		var score float64
		if ytNorm == "" {
			// Placeholder/missing title: only match when we have an exact sheet start time close to Kick.
			if !hasExactStart || diffHours > 1.5 {
				continue
			}
			if hasDur {
				score = timeScore*0.70 + durScore*0.30
			} else {
				score = timeScore
			}
		} else if hasExactStart {
			// Exact start time known: prioritize start-time + duration over title, since stream
			// titles are often generic ("Chillin'") or changed mid-stream between YT and Kick.
			if titleScore < 0.35 && diffHours > 1.5 {
				continue
			}
			if hasDur {
				score = timeScore*0.55 + durScore*0.30 + titleScore*0.15
			} else {
				score = timeScore*0.65 + titleScore*0.35
			}
		} else {
			// Approximate date only (e.g. YouTube RSS without LWOD chapters): require either
			// strong title match or very close start time (< 2 hours).
			if titleScore < 0.35 && diffHours > 2.0 {
				continue
			}
			if hasDur {
				score = titleScore*0.50 + timeScore*0.30 + durScore*0.20
			} else {
				score = titleScore*0.65 + timeScore*0.35
				// When YouTube duration is unknown (e.g. RSS feed), prefer full streams over short crash/restart VODs (<10m).
				if yt.DurationSec == 0 && c.DurationSec > 0 && c.DurationSec < 600 {
					score *= 0.75
				}
			}
		}

		if score > bestScore {
			bestScore = score
			best = c
		}
	}

	if bestScore < 0.45 {
		return nil
	}
	return best
}

const (
	maxKickStitchParts     = 6
	maxKickStitchGapMs     = 15 * 60 * 1000
	maxKickStitchOverlapMs = 60 * 1000
)

// MatchKickVODParts returns an ordered slice of Kick VOD parts that together mirror yt.
// For normal 1:1 streams it returns a single-element slice matching MatchKickVOD.
// When Kick splits a broadcast across a brief disconnect while YouTube keeps one continuous VOD,
// it chains contiguous Kick recordings whose combined duration matches yt.DurationSec.
func MatchKickVODParts(yt db.VOD, candidates []db.KickVOD) []db.KickVOD {
	anchor := MatchKickVOD(yt, candidates)
	if anchor == nil {
		return nil
	}
	single := []db.KickVOD{*anchor}
	if yt.DurationSec <= 0 || anchor.DurationSec <= 0 || anchor.DurationSec >= yt.DurationSec-120 {
		return single
	}

	sorted := make([]db.KickVOD, len(candidates))
	copy(sorted, candidates)
	sort.Slice(sorted, func(i, j int) bool {
		if sorted[i].StartMs != sorted[j].StartMs {
			return sorted[i].StartMs < sorted[j].StartMs
		}
		return sorted[i].UUID < sorted[j].UUID
	})

	ytNorm := ""
	if !isPlaceholderTitle(yt.Title) {
		ytNorm = normalizeTitle(yt.Title)
	}
	anchorNorm := ""
	if !isPlaceholderTitle(anchor.Title) {
		anchorNorm = normalizeTitle(anchor.Title)
	}

	titleCompatible := func(cand db.KickVOD) bool {
		candNorm := ""
		if !isPlaceholderTitle(cand.Title) {
			candNorm = normalizeTitle(cand.Title)
		}
		if candNorm == "" || (anchorNorm == "" && ytNorm == "") {
			return true
		}
		if anchorNorm != "" && titleSimilarity(anchorNorm, candNorm) >= 0.65 {
			return true
		}
		if ytNorm != "" && titleSimilarity(ytNorm, candNorm) >= 0.65 {
			return true
		}
		return false
	}

	used := map[string]bool{anchor.UUID: true}
	chain := []db.KickVOD{*anchor}
	totalDur := anchor.DurationSec

	// 1) Extend backwards if anchor was actually a later segment (e.g. longer Part 2).
	for len(chain) < maxKickStitchParts && totalDur < yt.DurationSec-120 {
		head := chain[0]
		var bestPrev *db.KickVOD
		bestGap := int64(math.MaxInt64)
		for i := range sorted {
			cand := &sorted[i]
			if used[cand.UUID] || cand.DurationSec <= 0 {
				continue
			}
			candEndMs := cand.StartMs + int64(cand.DurationSec)*1000
			gapMs := head.StartMs - candEndMs
			if gapMs < -maxKickStitchOverlapMs || gapMs > maxKickStitchGapMs {
				continue
			}
			if !titleCompatible(*cand) {
				continue
			}
			if totalDur+cand.DurationSec > yt.DurationSec+300 {
				continue
			}
			absGap := gapMs
			if absGap < 0 {
				absGap = -absGap
			}
			if absGap < bestGap {
				bestGap = absGap
				bestPrev = cand
			}
		}
		if bestPrev == nil {
			break
		}
		used[bestPrev.UUID] = true
		chain = append([]db.KickVOD{*bestPrev}, chain...)
		totalDur += bestPrev.DurationSec
	}

	// 2) Extend forwards across brief disconnects after the tail segment.
	for len(chain) < maxKickStitchParts && totalDur < yt.DurationSec-120 {
		tail := chain[len(chain)-1]
		if tail.DurationSec <= 0 {
			break
		}
		tailEndMs := tail.StartMs + int64(tail.DurationSec)*1000
		var bestNext *db.KickVOD
		bestGap := int64(math.MaxInt64)
		for i := range sorted {
			cand := &sorted[i]
			if used[cand.UUID] || (cand.DurationSec <= 0 && !cand.IsLive) {
				continue
			}
			gapMs := cand.StartMs - tailEndMs
			if gapMs < -maxKickStitchOverlapMs || gapMs > maxKickStitchGapMs {
				continue
			}
			if !titleCompatible(*cand) {
				continue
			}
			if !cand.IsLive && totalDur+cand.DurationSec > yt.DurationSec+300 {
				continue
			}
			absGap := gapMs
			if absGap < 0 {
				absGap = -absGap
			}
			if absGap < bestGap {
				bestGap = absGap
				bestNext = cand
			}
		}
		if bestNext == nil {
			break
		}
		used[bestNext.UUID] = true
		chain = append(chain, *bestNext)
		totalDur += bestNext.DurationSec
		if bestNext.IsLive {
			break
		}
	}

	if len(chain) <= 1 {
		return single
	}

	lastIsLive := chain[len(chain)-1].IsLive
	if lastIsLive {
		return chain
	}
	diffSingle := math.Abs(float64(yt.DurationSec - anchor.DurationSec))
	diffChain := math.Abs(float64(yt.DurationSec - totalDur))
	ratio := float64(totalDur) / float64(yt.DurationSec)
	if diffChain < diffSingle && (ratio >= 0.85 || diffChain <= 300) {
		return chain
	}
	return single
}

func kickPartUUIDs(parts []db.KickVOD) []string {
	if len(parts) <= 1 {
		return nil
	}
	out := make([]string, len(parts))
	for i, p := range parts {
		out[i] = p.UUID
	}
	return out
}

func kickPartsDuration(parts []db.KickVOD) int {
	total := 0
	for _, p := range parts {
		total += p.DurationSec
	}
	return total
}

func equalStringSlices(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func isPlaceholderTitle(s string) bool {
	s = strings.TrimSpace(s)
	if s == "" {
		return true
	}
	if strings.HasPrefix(s, "Destiny VOD (") {
		return true
	}
	lower := strings.ToLower(s)
	if strings.HasPrefix(lower, "tbd") {
		rest := lower[3:]
		allDigits := true
		for _, r := range rest {
			if r < '0' || r > '9' {
				allDigits = false
				break
			}
		}
		if allDigits {
			return true
		}
	}
	return false
}

func normalizeTitle(s string) string {
	var b strings.Builder
	lastSpace := true
	for _, r := range strings.ToLower(s) {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			b.WriteRune(r)
			lastSpace = false
		} else if !lastSpace {
			b.WriteByte(' ')
			lastSpace = true
		}
	}
	return strings.TrimSpace(b.String())
}

func titleSimilarity(a, b string) float64 {
	if a == "" || b == "" {
		return 0
	}
	if a == b {
		return 1.0
	}
	if strings.Contains(a, b) || strings.Contains(b, a) {
		return 0.85
	}
	wa := strings.Fields(a)
	wb := strings.Fields(b)
	setA := make(map[string]struct{}, len(wa))
	for _, w := range wa {
		setA[w] = struct{}{}
	}
	inter := 0
	union := len(setA)
	seenB := make(map[string]struct{}, len(wb))
	for _, w := range wb {
		if _, dup := seenB[w]; dup {
			continue
		}
		seenB[w] = struct{}{}
		if _, ok := setA[w]; ok {
			inter++
		} else {
			union++
		}
	}
	if union == 0 {
		return 0
	}
	return float64(inter) / float64(union)
}
