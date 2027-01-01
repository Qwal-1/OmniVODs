package sync

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/Qwal-1/omnivods/internal/db"
	"github.com/Qwal-1/omnivods/internal/sheets"
	"github.com/Qwal-1/omnivods/internal/youtube"
)

var ErrBackfillRunning = errors.New("a backfill job is already running")

type BackfillStatus struct {
	Running     bool       `json:"running"`
	Target      string     `json:"target,omitempty"`
	Phase       string     `json:"phase,omitempty"`
	Progress    int        `json:"progress"`
	Total       int        `json:"total"`
	YouTubeVODs int        `json:"youtubeVods"`
	SheetsVODs  int        `json:"sheetsVods"`
	Matched     int        `json:"matched"`
	Skipped     int        `json:"skipped"`
	Errors      int        `json:"errors"`
	StartedAt   *time.Time `json:"startedAt,omitempty"`
	FinishedAt  *time.Time `json:"finishedAt,omitempty"`
	LastError   string     `json:"lastError,omitempty"`
}

func (s *Syncer) BackfillStatus() BackfillStatus {
	s.backfillMu.Lock()
	defer s.backfillMu.Unlock()
	return s.backfillStatus
}

// StartBackfill launches an asynchronous archive backfill job ("backfill_omnibased",
// "backfill_lwod", or "backfill_all") so long-running crawls do not hit HTTP/proxy timeouts.
func (s *Syncer) StartBackfill(target string) (BackfillStatus, error) {
	switch target {
	case "backfill_omnibased", "backfill_lwod", "backfill_all":
	default:
		return BackfillStatus{}, fmt.Errorf("invalid backfill target %q", target)
	}

	s.backfillMu.Lock()
	if s.backfillStatus.Running {
		st := s.backfillStatus
		s.backfillMu.Unlock()
		return st, ErrBackfillRunning
	}
	now := time.Now().UTC()
	s.backfillStatus = BackfillStatus{
		Running:   true,
		Target:    target,
		Phase:     "starting",
		StartedAt: &now,
	}
	st := s.backfillStatus
	s.backfillMu.Unlock()

	go s.runBackfill(target)
	return st, nil
}

func (s *Syncer) updateBackfill(fn func(*BackfillStatus)) {
	s.backfillMu.Lock()
	fn(&s.backfillStatus)
	s.backfillMu.Unlock()
}

func (s *Syncer) isBackfillRunning() bool {
	s.backfillMu.Lock()
	defer s.backfillMu.Unlock()
	return s.backfillStatus.Running
}

func (s *Syncer) runBackfill(target string) {
	s.backfillMu.Lock()
	parent := s.baseCtx
	s.backfillMu.Unlock()
	if parent == nil {
		parent = context.Background()
	}
	ctx, cancel := context.WithTimeout(parent, 45*time.Minute)
	defer cancel()

	s.mu.Lock()
	defer s.mu.Unlock()

	defer func() {
		now := time.Now().UTC()
		s.updateBackfill(func(st *BackfillStatus) {
			st.Running = false
			st.Phase = "done"
			st.FinishedAt = &now
		})
	}()

	slog.Info("backfill started", "target", target)

	if target == "backfill_omnibased" || target == "backfill_all" {
		if err := s.runOmniBasedBackfill(ctx); err != nil {
			slog.Warn("omnibased backfill finished with error", "err", err)
			s.updateBackfill(func(st *BackfillStatus) {
				st.LastError = err.Error()
				st.Errors++
			})
		}
	}

	if target == "backfill_lwod" || target == "backfill_all" {
		if err := s.runLWODBackfill(ctx); err != nil {
			slog.Warn("lwod backfill finished with error", "err", err)
			s.updateBackfill(func(st *BackfillStatus) {
				st.LastError = err.Error()
				st.Errors++
			})
		}
	}

	if undated, dups, err := s.DeduplicateAndCleanVODs(ctx); err != nil {
		slog.Warn("backfill cleanup failed", "err", err)
	} else if undated > 0 || dups > 0 {
		slog.Info("backfill cleanup completed", "removed_undated", undated, "merged_duplicates", dups)
	}

	st := s.BackfillStatus()
	slog.Info("backfill completed",
		"target", target,
		"youtube_vods", st.YouTubeVODs,
		"sheets_vods", st.SheetsVODs,
		"matched", st.Matched,
		"skipped", st.Skipped,
		"errors", st.Errors,
	)
}

func (s *Syncer) runOmniBasedBackfill(ctx context.Context) error {
	if s.cfg.YouTubeChannelID == "" {
		return fmt.Errorf("YOUTUBE_CHANNEL_ID is not configured")
	}

	s.updateBackfill(func(st *BackfillStatus) {
		st.Phase = "fetching_omnibased"
		st.Progress = 0
		st.Total = 0
	})

	ytVODs, err := youtube.FetchAllChannelVideos(ctx, s.httpClient, s.cfg.YouTubeChannelID, func(page, total int) {
		s.updateBackfill(func(st *BackfillStatus) {
			st.Progress = total
		})
	})
	if err != nil && len(ytVODs) == 0 {
		return err
	}

	allKick, _ := s.store.ListKickVODs(ctx)

	s.updateBackfill(func(st *BackfillStatus) {
		st.Phase = "saving_omnibased"
		st.Progress = 0
		st.Total = len(ytVODs)
	})

	for i, v := range ytVODs {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if v.DurationSec > 0 {
			v.DurationSource = db.DurationYouTubeListing
		}
		matchedKick := false
		if parts := MatchKickVODParts(v, allKick); len(parts) > 0 {
			match := parts[0]
			startMs := match.StartMs
			v.KickStartMs = &startMs
			v.KickVODID = match.UUID
			v.KickVODIDs = kickPartUUIDs(parts)
			if v.DurationSec == 0 && match.DurationSec > 0 {
				v.DurationSec = match.DurationSec
			}
			if isPlaceholderTitle(v.Title) && match.Title != "" {
				v.Title = match.Title
			}
			matchedKick = true
		}
		if err := s.store.UpsertVODWithChapters(ctx, v, nil); err != nil {
			slog.Warn("backfill upsert omnibased vod failed", "id", v.ID, "err", err)
			s.updateBackfill(func(st *BackfillStatus) {
				st.Errors++
				st.Progress = i + 1
			})
			continue
		}
		s.handoverToOmniBased(ctx, v, allKick)
		s.updateBackfill(func(st *BackfillStatus) {
			st.YouTubeVODs++
			if matchedKick {
				st.Matched++
			}
			st.Progress = i + 1
		})
	}

	return err
}

func (s *Syncer) runLWODBackfill(ctx context.Context) error {
	if s.lwod == nil {
		return fmt.Errorf("LWOD resolver is not configured")
	}

	s.updateBackfill(func(st *BackfillStatus) {
		st.Phase = "discovering_lwod"
		st.Progress = 0
		st.Total = 0
	})

	tabs, err := s.lwod.ListAllArchiveTabs(ctx)
	if err != nil {
		return err
	}

	allKick, kickListErr := s.store.ListKickVODs(ctx)
	kickMirrorsKnown := kickListErr == nil
	if kickListErr != nil {
		slog.Warn("backfill list kick vods failed; skipping mirror-dependent deletions", "err", kickListErr)
	}
	availCache := make(map[string]bool, 512)

	s.updateBackfill(func(st *BackfillStatus) {
		st.Phase = "importing_lwod"
		st.Progress = 0
		st.Total = len(tabs)
	})

	for i, tab := range tabs {
		if ctx.Err() != nil {
			return ctx.Err()
		}

		parsed, fetchErr := sheets.FetchSheetCSV(ctx, s.httpClient, tab.SheetID, tab.GID)
		if fetchErr != nil {
			slog.Warn("backfill lwod tab fetch failed", "year", tab.Year, "month", tab.MonthName, "tab", tab.TabName, "err", fetchErr)
			s.updateBackfill(func(st *BackfillStatus) {
				st.Errors++
				st.Progress = i + 1
			})
			continue
		}

		tabVods := 0
		tabMatched := 0
		tabSkipped := 0
		tabErrors := 0

		for _, item := range parsed {
			savedID, matched, upsertErr := s.upsertSheetVODWithOptions(ctx, item, allKick, availCache, kickMirrorsKnown)
			if upsertErr != nil {
				slog.Warn("backfill upsert lwod vod failed", "id", item.VOD.ID, "err", upsertErr)
				tabErrors++
				continue
			}
			if savedID == "" {
				tabSkipped++
				continue
			}
			tabVods++
			if matched {
				tabMatched++
			}
		}

		s.updateBackfill(func(st *BackfillStatus) {
			st.SheetsVODs += tabVods
			st.Matched += tabMatched
			st.Skipped += tabSkipped
			st.Errors += tabErrors
			st.Progress = i + 1
		})

		// Gentle pacing so Google Sheets export doesn't rate-limit us.
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(200 * time.Millisecond):
		}
	}

	return nil
}

var partNumberRe = regexp.MustCompile(`(?i)(?:\(\s*part\s*(\d+)\s*\)|\bpart\s*(\d+)\b|\b(\d+)\s*[/⧸]\s*\d+\b)`)

func extractPartNumber(title string) string {
	m := partNumberRe.FindStringSubmatch(title)
	for i := 1; i < len(m); i++ {
		if m[i] != "" {
			return m[i]
		}
	}
	return ""
}

// DeduplicateAndCleanVODs deletes undated YouTube VODs and merges duplicate same-date
// YouTube uploads (e.g. streams uploaded twice to @OmniBased with identical duration),
// keeping the playable copy, or else the one with chapters / Kick link / cleaner metadata.
func (s *Syncer) DeduplicateAndCleanVODs(ctx context.Context) (int64, int, error) {
	removedUndated, err := s.store.DeleteUndatedYouTubeVODs(ctx)
	if err != nil {
		return 0, 0, err
	}

	allYT, err := s.store.ListAllYouTubeVODs(ctx)
	if err != nil {
		return removedUndated, 0, err
	}

	byDate := make(map[string][]db.VOD, len(allYT)/2+1)
	for _, v := range allYT {
		if v.Date == "" {
			continue
		}
		byDate[v.Date] = append(byDate[v.Date], v)
	}

	mergedDups := 0
	for _, list := range byDate {
		if len(list) < 2 {
			continue
		}
		// Sort best candidate first: most chapters -> Kick link -> SheetStartMs -> cleaner title -> ID.
		sort.Slice(list, func(i, j int) bool {
			return vodKeepScore(list[i]) > vodKeepScore(list[j])
		})

		removed := make(map[string]bool)
		for i := 0; i < len(list); i++ {
			winner := list[i]
			if removed[winner.ID] || winner.DurationSec < 600 {
				continue
			}
			partW := extractPartNumber(winner.Title)
			for j := i + 1; j < len(list); j++ {
				loser := list[j]
				if removed[loser.ID] || loser.DurationSec < 600 {
					continue
				}
				diff := winner.DurationSec - loser.DurationSec
				if diff < 0 {
					diff = -diff
				}
				if diff > 15 {
					continue
				}
				// Never merge the parts of a split recording, which can be equally long ("(Part 1)" vs
				// "(Part 2)"). Not every part has its number, so a number on one title is enough.
				if partW != extractPartNumber(loser.Title) {
					continue
				}
				from, to, err := s.playableLast(ctx, loser, winner)
				if err != nil {
					slog.Warn("deduplicate availability check failed", "from", loser.ID, "to", winner.ID, "err", err)
					continue
				}
				if from.FromYouTubeRSS && !to.FromYouTubeRSS {
					continue // the store never merges an OmniBased upload into another video
				}
				if err := s.store.MergeVODInto(ctx, from.ID, to.ID); err != nil {
					slog.Warn("deduplicate merge failed", "from", from.ID, "to", to.ID, "err", err)
					continue
				}
				removed[from.ID] = true
				mergedDups++
				if from.ID == winner.ID {
					break
				}
			}
		}
	}

	return removedUndated, mergedDups, nil
}

// playableLast swaps the two copies if only the first one still plays on YouTube. Merging moves the
// chapters along, so the copy that stays gets them either way.
func (s *Syncer) playableLast(ctx context.Context, from, to db.VOD) (db.VOD, db.VOD, error) {
	toPlays, err := s.isYouTubeAvailable(ctx, to.ExternalID)
	if err != nil || toPlays {
		return from, to, err
	}
	fromPlays, err := s.isYouTubeAvailable(ctx, from.ExternalID)
	if err == nil && fromPlays {
		return to, from, nil
	}
	return from, to, err
}

func vodKeepScore(v db.VOD) int {
	score := v.ChapterCount * 1000
	if v.KickVODID != "" {
		score += 500
	}
	if v.SheetStartMs != nil {
		score += 200
	}
	if v.FromYouTubeRSS {
		score += 50
	}
	// Prefer cleaner titles without full-width YouTube-dl replacement pipes.
	if !strings.Contains(v.Title, "｜") && !strings.Contains(v.Title, "⧸") {
		score += 10
	}
	return score
}
