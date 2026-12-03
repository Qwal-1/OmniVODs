package sync

import (
	"context"
	"log/slog"
	"math"
	"net/http"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/Qwal-1/omnivods/internal/config"
	"github.com/Qwal-1/omnivods/internal/db"
	"github.com/Qwal-1/omnivods/internal/kick"
	"github.com/Qwal-1/omnivods/internal/sheets"
	"github.com/Qwal-1/omnivods/internal/youtube"
)

type Syncer struct {
	store      db.Store
	cfg        config.Config
	httpClient *http.Client
	lwod       *sheets.LWODResolver
	mu         sync.Mutex
	lastRun    time.Time
}

func NewSyncer(store db.Store, cfg config.Config) *Syncer {
	client := &http.Client{Timeout: 30 * time.Second}
	return &Syncer{
		store:      store,
		cfg:        cfg,
		httpClient: client,
		lwod:       sheets.NewLWODResolver(cfg.LWODFolderID, client),
	}
}

func (s *Syncer) Start(ctx context.Context) {
	go func() {
		if err := s.RunOnce(ctx); err != nil {
			slog.Warn("initial sync completed with warnings", "err", err)
		}
		if s.cfg.SyncInterval <= 0 {
			return
		}
		ticker := time.NewTicker(s.cfg.SyncInterval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if err := s.RunOnce(ctx); err != nil {
					slog.Warn("periodic sync completed with warnings", "err", err)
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

	// 1. Fetch Kick VODs when target is "all" or "kick".
	if (target == "all" || target == "kick") && s.cfg.KickChannel != "" {
		kickVODs, err := kick.FetchChannelVODs(ctx, s.httpClient, s.cfg.KickChannel)
		if err != nil {
			slog.Warn("kick sync failed (keeping cached kick vods)", "channel", s.cfg.KickChannel, "err", err)
			if firstErr == nil {
				firstErr = err
			}
		} else {
			for _, kv := range kickVODs {
				if err := s.store.UpsertKickVOD(ctx, kv); err != nil {
					slog.Warn("upsert kick vod failed", "uuid", kv.UUID, "err", err)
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
				}
				stats.KickVODs++
			}
		}
	}

	allKick, _ := s.store.ListKickVODs(ctx)

	// 2. Sync YouTube RSS feed (@OmniBased) when target is "all" or "youtube".
	if (target == "all" || target == "youtube") && s.cfg.YouTubeChannelID != "" {
		ytVODs, err := youtube.FetchChannelRSS(ctx, s.httpClient, s.cfg.YouTubeChannelID)
		if err != nil {
			slog.Warn("youtube rss sync failed", "channel_id", s.cfg.YouTubeChannelID, "err", err)
			if firstErr == nil {
				firstErr = err
			}
		} else {
			for _, v := range ytVODs {
				if match := MatchKickVOD(v, allKick); match != nil {
					startMs := match.StartMs
					v.KickStartMs = &startMs
					v.KickVODID = match.UUID
					if v.DurationSec == 0 && match.DurationSec > 0 {
						v.DurationSec = match.DurationSec
					}
					stats.Matched++
				}
				if err := s.store.UpsertVODWithChapters(ctx, v, nil); err != nil {
					slog.Warn("upsert youtube rss vod failed", "id", v.ID, "err", err)
					continue
				}
				stats.YouTubeVODs++
			}
		}
	}

	// 3. Sync LWOD Google Sheets (auto-discovered current week + any explicit SHEETS_CONFIG) when target is "all" or "sheets".
	if target == "all" || target == "sheets" {
		upsertParsed := func(parsed []sheets.ParsedVOD) {
			for _, item := range parsed {
				if match := MatchKickVOD(item.VOD, allKick); match != nil {
					startMs := match.StartMs
					item.VOD.KickStartMs = &startMs
					item.VOD.KickVODID = match.UUID
					if item.VOD.DurationSec == 0 && match.DurationSec > 0 {
						item.VOD.DurationSec = match.DurationSec
					}
					stats.Matched++
				}
				if err := s.store.UpsertVODWithChapters(ctx, item.VOD, item.Chapters); err != nil {
					slog.Warn("upsert sheet vod failed", "id", item.VOD.ID, "err", err)
					continue
				}
				stats.SheetsVODs++
			}
		}

		// Auto-discover the current week's LWOD sheet/tab from Google Drive so rollovers across weeks/months/years work automatically.
		if s.lwod != nil {
			nowUTC := time.Now().UTC()
			todayStr := nowUTC.Format("2006-01-02")
			parsed, err := s.lwod.FindWeekVODsForDate(ctx, "", todayStr)
			if err != nil {
				slog.Warn("lwod auto-discovery sync failed", "date", todayStr, "err", err)
				if firstErr == nil {
					firstErr = err
				}
			} else {
				upsertParsed(parsed)
			}
			// If we're at the start of a new week or month (or today's tab is empty), also check 2 days ago.
			if len(parsed) == 0 || nowUTC.Day() <= 2 {
				prevStr := nowUTC.AddDate(0, 0, -2).Format("2006-01-02")
				if prevParsed, err := s.lwod.FindWeekVODsForDate(ctx, "", prevStr); err == nil && len(prevParsed) > 0 {
					upsertParsed(prevParsed)
				}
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
	} else if target == "kick" {
		// Re-match existing YouTube VODs against freshly synced Kick VODs.
		ytItems, _, err := s.store.ListVODs(ctx, db.ListVODsParams{Source: "youtube", Limit: 100})
		if err == nil {
			for _, it := range ytItems {
				if match := MatchKickVOD(it.VOD, allKick); match != nil {
					if err := s.store.UpdateVODKickMatch(ctx, it.ID, match.UUID, match.StartMs); err == nil {
						stats.Matched++
					}
				}
			}
		}
	}

	s.lastRun = time.Now().UTC()
	stats.SyncedAt = s.lastRun
	slog.Info("sync completed", "target", target, "sheets_vods", stats.SheetsVODs, "youtube_vods", stats.YouTubeVODs, "kick_vods", stats.KickVODs, "matched", stats.Matched)
	return stats, firstErr
}

// LookupChaptersForVOD searches the LWOD Google Drive archive for the weekly tab covering
// detail.Date, imports any VODs/chapters found on that tab, and returns true if chapters were found.
func (s *Syncer) LookupChaptersForVOD(ctx context.Context, detail *db.VODDetail) bool {
	if s.lwod == nil || detail == nil || detail.Date == "" {
		return false
	}
	parsed, err := s.lwod.FindWeekVODsForDate(ctx, detail.ID, detail.Date)
	if err != nil {
		slog.Warn("on-demand lwod lookup failed", "vod", detail.ID, "date", detail.Date, "err", err)
		return false
	}
	if len(parsed) == 0 {
		return false
	}

	allKick, _ := s.store.ListKickVODs(ctx)
	foundForTarget := false

	for _, item := range parsed {
		if match := MatchKickVOD(item.VOD, allKick); match != nil {
			startMs := match.StartMs
			item.VOD.KickStartMs = &startMs
			item.VOD.KickVODID = match.UUID
		}
		if err := s.store.UpsertVODWithChapters(ctx, item.VOD, item.Chapters); err != nil {
			slog.Warn("upsert lwod vod failed", "id", item.VOD.ID, "err", err)
			continue
		}
		if item.VOD.ID == detail.ID && len(item.Chapters) > 0 {
			foundForTarget = true
		}
		// If the user opened a standalone Kick VOD, attach chapters if this LWOD entry matched it!
		if detail.Source == "kick" && item.VOD.KickVODID == detail.ExternalID && len(item.Chapters) > 0 {
			updated := detail.VOD
			updated.SheetID = item.VOD.SheetID
			updated.SheetGID = item.VOD.SheetGID
			updated.SheetRow = item.VOD.SheetRow
			_ = s.store.UpsertVODWithChapters(ctx, updated, item.Chapters)
			foundForTarget = true
		}
	}

	if !foundForTarget {
		s.lwod.MarkNotFound(detail.ID)
	} else {
		slog.Info("on-demand lwod chapters imported", "vod", detail.ID, "date", detail.Date)
	}
	return foundForTarget
}

// MatchKickVOD finds the best matching Kick VOD for an OmniBased YouTube VOD
// based on date/start-time proximity and normalized title similarity.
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

	ytNorm := normalizeTitle(yt.Title)
	bestScore := 0.0
	var best *db.KickVOD

	for i := range candidates {
		c := &candidates[i]
		diffHours := math.Abs(float64(c.StartMs-refMs)) / float64(time.Hour.Milliseconds())
		if diffHours > 24 {
			continue
		}

		// Time proximity score: 0..1 (1.0 when within 1h, linearly decaying to 0 at 24h)
		timeScore := math.Max(0, 1.0-(diffHours/24.0))
		titleScore := titleSimilarity(ytNorm, normalizeTitle(c.Title))

		score := titleScore*0.65 + timeScore*0.35
		// Require either strong title match or very close start time (< 2 hours).
		if titleScore < 0.35 && diffHours > 2.0 {
			continue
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
