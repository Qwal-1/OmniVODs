package sync

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/Qwal-1/omnivods/internal/config"
	"github.com/Qwal-1/omnivods/internal/db"
	"github.com/Qwal-1/omnivods/internal/sheets"
)

func TestMatchKickVOD(t *testing.T) {
	sheetStart := time.Date(2026, 12, 2, 19, 15, 0, 0, time.UTC).UnixMilli()
	kickStart := time.Date(2026, 12, 2, 19, 20, 13, 0, time.UTC).UnixMilli()
	otherDay := time.Date(2026, 11, 20, 19, 20, 13, 0, time.UTC).UnixMilli()

	yt := db.VOD{
		ID:           "yt:abc123",
		Title:        "chillin' breh",
		Date:         "2026-12-02",
		SheetStartMs: &sheetStart,
	}

	candidates := []db.KickVOD{
		{UUID: "old-uuid", Title: "chillin' breh", StartMs: otherDay},
		{UUID: "match-uuid", Title: "chillin' breh", StartMs: kickStart},
	}

	got := MatchKickVOD(yt, candidates)
	if got == nil {
		t.Fatalf("expected match, got nil")
	}
	if got.UUID != "match-uuid" {
		t.Errorf("got uuid %s, want match-uuid", got.UUID)
	}
}

func TestMatchKickVODUsesDurationOnSameDay(t *testing.T) {
	sheetStart := int64(1796147400000)
	candidates := []db.KickVOD{
		{UUID: "short-kick", Title: "chillin' breh", StartMs: 1796144698000, DurationSec: 114},
		{UUID: "long-kick", Title: "chillin' breh", StartMs: 1796144882000, DurationSec: 31107},
	}

	shortYT := db.VOD{
		ID:           "yt:HdEp2eYpmdE",
		Title:        "chillin' breh",
		Date:         "2026-12-01",
		DurationSec:  115,
		SheetStartMs: &sheetStart,
	}
	longYT := db.VOD{
		ID:           "yt:6EnQdrG6-So",
		Title:        "chillin' breh",
		Date:         "2026-12-01",
		DurationSec:  31110,
		SheetStartMs: &sheetStart,
	}

	if got := MatchKickVOD(shortYT, candidates); got == nil || got.UUID != "short-kick" {
		t.Fatalf("short stream matched %+v, want short-kick", got)
	}
	if got := MatchKickVOD(longYT, candidates); got == nil || got.UUID != "long-kick" {
		t.Fatalf("long stream matched %+v, want long-kick", got)
	}
}

func TestMatchKickVODWithPlaceholderTitle(t *testing.T) {
	sheetStart := int64(1796327580000)
	candidates := []db.KickVOD{
		{UUID: "live-kick", Title: "Jensen Testimony | Supreme Court AR-15 arguments", StartMs: 1796327576000, DurationSec: 27742},
	}
	yt := db.VOD{
		ID:           "yt:YLE7nATEI24",
		Title:        "Destiny VOD ()",
		Date:         "2026-12-03",
		DurationSec:  27741,
		SheetStartMs: &sheetStart,
	}
	if got := MatchKickVOD(yt, candidates); got == nil || got.UUID != "live-kick" {
		t.Fatalf("placeholder-title vod matched %+v, want live-kick", got)
	}
}

func TestMatchKickVODPrefersExactStartOverGenericTitleNextDay(t *testing.T) {
	// Real regression: yt:bzCp6tMOkY4 ("Chillin'", 2026-11-08) started 28s after
	// kick:01a1bcca-... ("I'm just a memer boi", 36315s), while kick:01a1c1b3-...
	// ("Chillin'", 29228s) was the next day's stream ~23h later.
	sheetStart := int64(1794168780000)
	candidates := []db.KickVOD{
		{UUID: "01a1bcca-8780-7fe0-bf72-a7d8b9f2e5ac", Title: "I'm just a memer boi", StartMs: 1794168752000, DurationSec: 36315},
		{UUID: "01a1c1b3-ee08-738e-9eb4-e7834ee62f9e", Title: "Chillin'", StartMs: 1794251157000, DurationSec: 29228},
	}
	yt := db.VOD{
		ID:           "yt:bzCp6tMOkY4",
		Title:        "Chillin'",
		Date:         "2026-11-08",
		DurationSec:  36314,
		SheetStartMs: &sheetStart,
	}
	got := MatchKickVOD(yt, candidates)
	if got == nil || got.UUID != "01a1bcca-8780-7fe0-bf72-a7d8b9f2e5ac" {
		t.Fatalf("matched %+v, want 01a1bcca-8780-7fe0-bf72-a7d8b9f2e5ac", got)
	}
}

type syncMemStore struct {
	vods         map[string]db.VOD
	chapters     map[string][]db.Chapter
	kicks        map[string]db.KickVOD
	userProgress map[string]map[string]int
}

func newSyncMemStore() *syncMemStore {
	return &syncMemStore{
		vods:         map[string]db.VOD{},
		chapters:     map[string][]db.Chapter{},
		kicks:        map[string]db.KickVOD{},
		userProgress: map[string]map[string]int{},
	}
}

func (m *syncMemStore) Ping(ctx context.Context) error { return nil }
func (m *syncMemStore) GetAdminStats(ctx context.Context) (db.AdminDBStats, error) {
	return db.AdminDBStats{OAuthByProvider: map[string]int{}, TopVODs7d: []db.TopVODStat{}}, nil
}
func (m *syncMemStore) FlushTrafficDelta(ctx context.Context, delta db.TrafficDelta) error {
	return nil
}
func (m *syncMemStore) GetOrCreateVisitorSalt(ctx context.Context) ([]byte, error) {
	return make([]byte, 16), nil
}
func (m *syncMemStore) UpsertDggPoll(ctx context.Context, poll db.DggPoll) error {
	return nil
}
func (m *syncMemStore) GetDggPolls(ctx context.Context, startMs, endMs int64) ([]db.DggPoll, error) {
	return nil, nil
}
func (m *syncMemStore) Close() {}
func (m *syncMemStore) PlayerDuration(ctx context.Context, id string) (int, error) {
	if v := m.vods[id]; v.DurationSource == db.DurationYouTubePlayer {
		return v.DurationSec, nil
	}
	return 0, nil
}

func (m *syncMemStore) UpsertVODWithChapters(ctx context.Context, v db.VOD, ch []db.Chapter) error {
	if existing, ok := m.vods[v.ID]; ok {
		if v.Title == "" || isPlaceholderTitle(v.Title) {
			if existing.Title != "" && !isPlaceholderTitle(existing.Title) {
				v.Title = existing.Title
			}
		}
		if v.Date == "" {
			v.Date = existing.Date
		}
		if v.DurationSec == 0 {
			v.DurationSec = existing.DurationSec
		}
		if v.SheetStartMs == nil {
			v.SheetStartMs = existing.SheetStartMs
		}
		if v.KickStartMs == nil {
			v.KickStartMs = existing.KickStartMs
		}
		if v.KickVODID == "" {
			v.KickVODID = existing.KickVODID
		}
		if v.SheetID == "" {
			v.SheetID = existing.SheetID
			v.SheetGID = existing.SheetGID
			v.SheetRow = existing.SheetRow
		}
		v.WatchedSec = existing.WatchedSec
		v.ManualStartMs = existing.ManualStartMs
		v.ManualOffsetSec = existing.ManualOffsetSec
		v.FromYouTubeRSS = existing.FromYouTubeRSS || v.FromYouTubeRSS
	}
	m.vods[v.ID] = v
	if len(ch) > 0 {
		m.chapters[v.ID] = append([]db.Chapter(nil), ch...)
	}
	return nil
}
func (m *syncMemStore) UpsertKickVOD(ctx context.Context, k db.KickVOD) error {
	m.kicks[k.UUID] = k
	return nil
}
func (m *syncMemStore) ListKickVODs(ctx context.Context) ([]db.KickVOD, error) {
	out := make([]db.KickVOD, 0, len(m.kicks))
	for _, k := range m.kicks {
		out = append(out, k)
	}
	return out, nil
}
func (m *syncMemStore) GetKickVOD(ctx context.Context, uuid string) (*db.KickVOD, error) {
	if k, ok := m.kicks[uuid]; ok {
		return &k, nil
	}
	return nil, nil
}
func (m *syncMemStore) ExpireKickVOD(ctx context.Context, uuid string) (int64, int64, error) {
	var unlinked, deleted int64
	delete(m.kicks, uuid)
	for id, v := range m.vods {
		if v.Source == "kick" && (id == "kick:"+uuid || v.KickVODID == uuid) {
			delete(m.vods, id)
			deleted++
		} else if v.Source != "kick" && v.KickVODID == uuid {
			v.KickVODID = ""
			m.vods[id] = v
			unlinked++
		}
	}
	return unlinked, deleted, nil
}
func (m *syncMemStore) UpdateVODKickMatch(ctx context.Context, vodID, kickUUID string, kickPartUUIDs []string, kickStartMs int64, kickTitle string) error {
	v, ok := m.vods[vodID]
	if !ok {
		return nil
	}
	v.KickVODID = kickUUID
	v.KickVODIDs = kickPartUUIDs
	v.KickStartMs = &kickStartMs
	if kickTitle != "" && (!v.FromYouTubeRSS || isPlaceholderTitle(v.Title)) {
		v.Title = kickTitle
	}
	m.vods[vodID] = v
	return nil
}
func (m *syncMemStore) FindYouTubeVODsByKickID(ctx context.Context, kickUUID string) ([]db.VOD, error) {
	var out []db.VOD
	for _, v := range m.vods {
		if v.Source == "youtube" && v.KickVODID == kickUUID {
			v.ChapterCount = len(m.chapters[v.ID])
			out = append(out, v)
		}
	}
	return out, nil
}
func (m *syncMemStore) FindYouTubeVODsByDate(ctx context.Context, date string) ([]db.VOD, error) {
	var out []db.VOD
	for _, v := range m.vods {
		if v.Source == "youtube" && v.Date == date {
			v.ChapterCount = len(m.chapters[v.ID])
			out = append(out, v)
		}
	}
	return out, nil
}
func (m *syncMemStore) ListAllYouTubeVODs(ctx context.Context) ([]db.VOD, error) {
	var out []db.VOD
	for _, v := range m.vods {
		if v.Source == "youtube" && v.Date != "" {
			v.ChapterCount = len(m.chapters[v.ID])
			out = append(out, v)
		}
	}
	return out, nil
}
func (m *syncMemStore) DeleteUndatedYouTubeVODs(ctx context.Context) (int64, error) {
	var n int64
	for id, v := range m.vods {
		if v.Source == "youtube" && v.Date == "" {
			delete(m.vods, id)
			delete(m.chapters, id)
			n++
		}
	}
	return n, nil
}
func (m *syncMemStore) MergeVODInto(ctx context.Context, fromID, targetID string) error {
	if fromID == targetID {
		return nil
	}
	from, ok1 := m.vods[fromID]
	target, ok2 := m.vods[targetID]
	if !ok1 || !ok2 || (from.FromYouTubeRSS && !target.FromYouTubeRSS) {
		return nil
	}
	if target.SheetID == "" && from.SheetID != "" {
		target.SheetID = from.SheetID
		target.SheetGID = from.SheetGID
		target.SheetRow = from.SheetRow
	}
	if target.SheetStartMs == nil {
		target.SheetStartMs = from.SheetStartMs
	}
	for uid, byVod := range m.userProgress {
		if sec, ok := byVod[fromID]; ok {
			if sec > byVod[targetID] {
				byVod[targetID] = sec
			}
			delete(byVod, fromID)
			m.userProgress[uid] = byVod
		}
	}
	if len(m.chapters[fromID]) > len(m.chapters[targetID]) {
		moved := append([]db.Chapter(nil), m.chapters[fromID]...)
		for i := range moved {
			moved[i].VODID = targetID
		}
		m.chapters[targetID] = moved
	}
	m.vods[targetID] = target
	delete(m.vods, fromID)
	delete(m.chapters, fromID)
	return nil
}
func (m *syncMemStore) ClearSheetChapters(ctx context.Context, vodID, sheetID, sheetGID string) error {
	if v := m.vods[vodID]; v.SheetID == sheetID && v.SheetGID == sheetGID && !v.FromYouTubeRSS {
		v.SheetID, v.SheetGID, v.SheetRow = "", "", 0
		m.vods[vodID] = v
		delete(m.chapters, vodID)
	}
	return nil
}
func (m *syncMemStore) DeleteVOD(ctx context.Context, id string) error {
	delete(m.vods, id)
	delete(m.chapters, id)
	return nil
}
func (m *syncMemStore) ListVODs(ctx context.Context, params db.ListVODsParams) ([]db.VODListItem, int, error) {
	var out []db.VODListItem
	for _, v := range m.vods {
		if params.Source != "" && v.Source != params.Source {
			continue
		}
		out = append(out, db.VODListItem{VOD: v})
	}
	return out, len(out), nil
}
func (m *syncMemStore) GetVODDetail(ctx context.Context, id string, userID string) (*db.VODDetail, error) {
	v, ok := m.vods[id]
	if !ok {
		return nil, db.ErrNotFound
	}
	return &db.VODDetail{VOD: v, Chapters: m.chapters[id]}, nil
}
func (m *syncMemStore) GetVODChapters(ctx context.Context, vodID string) ([]db.Chapter, error) {
	return nil, nil
}
func (m *syncMemStore) UpdateVODSync(ctx context.Context, id string, override db.SyncOverride) (*db.VODDetail, error) {
	return nil, nil
}
func (m *syncMemStore) UpdateUserVODSync(ctx context.Context, userID, vodID string, override db.SyncOverride) (*db.VODDetail, error) {
	return nil, nil
}
func (m *syncMemStore) UpdateUserVODProgress(ctx context.Context, userID, vodID string, watchedSec int) error {
	if m.userProgress[userID] == nil {
		m.userProgress[userID] = map[string]int{}
	}
	m.userProgress[userID][vodID] = watchedSec
	return nil
}
func (m *syncMemStore) MergeUserVODProgress(ctx context.Context, userID string, items []db.ProgressMergeItem) error {
	return nil
}
func (m *syncMemStore) UpsertOAuthUser(ctx context.Context, provider, providerUserID, username, displayName, avatarURL string) (*db.User, error) {
	return nil, nil
}
func (m *syncMemStore) CreateSession(ctx context.Context, tokenHash, userID, provider, providerUserID string, expiresAt time.Time) error {
	return nil
}
func (m *syncMemStore) GetSessionUser(ctx context.Context, tokenHash string) (*db.SessionUser, error) {
	return nil, nil
}
func (m *syncMemStore) RenewSession(ctx context.Context, tokenHash string, expiresAt time.Time) (bool, error) {
	return false, nil
}
func (m *syncMemStore) UpdateUserPreferences(ctx context.Context, userID string, patch map[string]any) (map[string]any, error) {
	return patch, nil
}
func (m *syncMemStore) DeleteSession(ctx context.Context, tokenHash string) error {
	return nil
}
func (m *syncMemStore) CleanupExpiredSessions(ctx context.Context) error {
	return nil
}
func (m *syncMemStore) HasCachedChatWindow(ctx context.Context, windowKey string) (bool, error) {
	return false, nil
}
func (m *syncMemStore) SaveChatMessages(ctx context.Context, windowKey string, startMs, endMs int64, msgs []db.ChatMessage) error {
	return nil
}
func (m *syncMemStore) InsertLiveChatMessages(ctx context.Context, msgs []db.ChatMessage) error {
	return nil
}
func (m *syncMemStore) MarkChatWindowComplete(ctx context.Context, windowKey string, startMs, endMs int64, msgCount int) error {
	return nil
}
func (m *syncMemStore) GetChatMessages(ctx context.Context, startMs, endMs int64, limit int, after db.ChatCursor) ([]db.ChatMessage, error) {
	return nil, nil
}
func (m *syncMemStore) SearchChatMessages(ctx context.Context, startMs, endMs int64, query, nick string, aroundMs int64, limit int) ([]db.ChatMessage, error) {
	return nil, nil
}
func (m *syncMemStore) GetRecentUserChatMessages(ctx context.Context, nick string, startMs, endMs int64, limit int) ([]db.ChatMessage, error) {
	return nil, nil
}
func (m *syncMemStore) PruneOldChatLogs(ctx context.Context, cutoffMs int64) (int64, int64, error) {
	return 0, 0, nil
}

func TestLiveStreamHandoverToOmniBased(t *testing.T) {
	ctx := context.Background()
	store := newSyncMemStore()
	syncer := NewSyncer(store, config.Config{})

	kickStart := int64(1796327576000)
	sheetStart := int64(1796327580000)
	allKick := []db.KickVOD{
		{
			UUID:        "01a23d77-91c0-7a86-8f5e-2734b3c1d0fe",
			Title:       "Jensen Testimony | Supreme Court AR-15 arguments | Other memes",
			StartMs:     kickStart,
			DurationSec: 27742,
		},
	}

	// 1. Stream is LIVE: LWOD has the YouTube livestream ID (with placeholder title) + 2 chapters.
	liveItem := sheets.ParsedVOD{
		VOD: db.VOD{
			ID:           "yt:YLE7nATEI24",
			Source:       "youtube",
			ExternalID:   "YLE7nATEI24",
			Title:        "Destiny VOD (2026-12-03)",
			Date:         "2026-12-03",
			DurationSec:  19399,
			SheetStartMs: &sheetStart,
			SheetID:      "sheet-1",
			SheetGID:     "914453519",
			SheetRow:     115,
		},
		Chapters: []db.Chapter{
			{VODID: "yt:YLE7nATEI24", StartSec: 0, Subject: "AFK", Topic: "Intro"},
			{VODID: "yt:YLE7nATEI24", StartSec: 1880, Subject: "Watching", Topic: "Jensen hearing"},
		},
	}
	savedID, matched, err := syncer.upsertSheetVOD(ctx, liveItem, allKick)
	if err != nil || !matched || savedID != "yt:YLE7nATEI24" {
		t.Fatalf("live upsert failed: savedID=%s matched=%v err=%v", savedID, matched, err)
	}
	if store.vods["yt:YLE7nATEI24"].Title != allKick[0].Title {
		t.Errorf("live title = %q, want Kick title %q", store.vods["yt:YLE7nATEI24"].Title, allKick[0].Title)
	}
	// User watches 19532s of the live VOD before OmniBased uploads.
	_ = store.UpdateUserVODProgress(ctx, "user-1", "yt:YLE7nATEI24", 19532)

	// 2. Stream finishes and OmniBased uploads yt:Cl5_Ico8pH4 via YouTube RSS.
	omniVOD := db.VOD{
		ID:             "yt:Cl5_Ico8pH4",
		Source:         "youtube",
		ExternalID:     "Cl5_Ico8pH4",
		Title:          "Jensen Testimony | Supreme Court AR-15 arguments | Other memes",
		Date:           "2026-12-03",
		DurationSec:    27742,
		KickStartMs:    &kickStart,
		KickVODID:      allKick[0].UUID,
		FromYouTubeRSS: true,
	}
	if err := store.UpsertVODWithChapters(ctx, omniVOD, nil); err != nil {
		t.Fatalf("upsert omniVOD: %v", err)
	}
	syncer.handoverToOmniBased(ctx, omniVOD, allKick)

	if _, stillExists := store.vods["yt:YLE7nATEI24"]; stillExists {
		t.Fatalf("expected superseded live VOD yt:YLE7nATEI24 to be deleted after handover")
	}
	got := store.vods["yt:Cl5_Ico8pH4"]
	if store.userProgress["user-1"]["yt:Cl5_Ico8pH4"] != 19532 {
		t.Errorf("watchedSec = %d, want 19532 preserved from live VOD", store.userProgress["user-1"]["yt:Cl5_Ico8pH4"])
	}
	if got.SheetID != "sheet-1" || got.SheetRow != 115 {
		t.Errorf("sheet metadata not transferred: %+v", got)
	}
	if len(store.chapters["yt:Cl5_Ico8pH4"]) != 2 {
		t.Fatalf("expected 2 chapters transferred to OmniBased VOD, got %d", len(store.chapters["yt:Cl5_Ico8pH4"]))
	}

	// 3. Subsequent LWOD sync STILL links yt:YLE7nATEI24, now with 3 chapters.
	// It must redirect onto yt:Cl5_Ico8pH4 and NOT recreate yt:YLE7nATEI24.
	liveItem.Chapters = append(liveItem.Chapters, db.Chapter{
		VODID: "yt:YLE7nATEI24", StartSec: 14145, Subject: "Other", Topic: "New Twitch CEO",
	})
	savedID, _, err = syncer.upsertSheetVOD(ctx, liveItem, allKick)
	if err != nil {
		t.Fatalf("subsequent lwod upsert failed: %v", err)
	}
	if savedID != "yt:Cl5_Ico8pH4" {
		t.Errorf("savedID = %q, want redirected yt:Cl5_Ico8pH4", savedID)
	}
	if _, recreated := store.vods["yt:YLE7nATEI24"]; recreated {
		t.Fatalf("yt:YLE7nATEI24 must not be recreated by subsequent LWOD sync")
	}
	if len(store.chapters["yt:Cl5_Ico8pH4"]) != 3 {
		t.Fatalf("expected 3 updated chapters on yt:Cl5_Ico8pH4, got %d", len(store.chapters["yt:Cl5_Ico8pH4"]))
	}
}

func TestUnavailableNonRSSYouTubeVODSkippedAndPruned(t *testing.T) {
	ctx := context.Background()
	store := newSyncMemStore()
	syncer := &Syncer{
		store: store,
		checkYouTubeAvailable: func(_ context.Context, videoID string) (bool, error) {
			return videoID == "PublicVideo1", nil
		},
	}

	// 1. LWOD entry with dead YouTube link and no Kick mirror must be skipped.
	deadItem := sheets.ParsedVOD{
		VOD: db.VOD{
			ID:         "yt:OzPUwVAEaaE",
			Source:     "youtube",
			ExternalID: "OzPUwVAEaaE",
			Title:      "Destiny VOD (2026-11-27)",
			Date:       "2026-11-27",
		},
		Chapters: []db.Chapter{
			{VODID: "yt:OzPUwVAEaaE", StartSec: 0, Subject: "Chatting", Topic: "placeholder"},
		},
	}
	savedID, _, err := syncer.upsertSheetVOD(ctx, deadItem, nil)
	if err != nil {
		t.Fatalf("upsertSheetVOD dead item: %v", err)
	}
	if savedID != "" {
		t.Fatalf("expected dead non-RSS VOD to be skipped, got savedID=%q", savedID)
	}
	if _, exists := store.vods["yt:OzPUwVAEaaE"]; exists {
		t.Fatalf("dead non-RSS VOD must not be stored")
	}

	// 2. Existing dead non-RSS VOD without Kick mirror is pruned, while RSS and Kick-linked VODs stay.
	_ = store.UpsertVODWithChapters(ctx, deadItem.VOD, deadItem.Chapters)
	_ = store.UpsertVODWithChapters(ctx, db.VOD{
		ID: "yt:HdEp2eYpmdE", Source: "youtube", ExternalID: "HdEp2eYpmdE",
		Date: "2026-12-01", KickVODID: "kick-uuid-1",
	}, nil)
	_ = store.UpsertVODWithChapters(ctx, db.VOD{
		ID: "yt:PublicVideo1", Source: "youtube", ExternalID: "PublicVideo1",
		Date: "2026-11-13",
	}, nil)
	_ = store.UpsertVODWithChapters(ctx, db.VOD{
		ID: "yt:RssVideo123", Source: "youtube", ExternalID: "RssVideo123",
		Date: "2026-11-28", FromYouTubeRSS: true,
	}, nil)

	syncer.pruneUnavailableYouTubeVODs(ctx)

	if _, exists := store.vods["yt:OzPUwVAEaaE"]; exists {
		t.Errorf("expected stale unavailable non-RSS VOD yt:OzPUwVAEaaE to be pruned")
	}
	if _, exists := store.vods["yt:HdEp2eYpmdE"]; !exists {
		t.Errorf("expected Kick-linked VOD yt:HdEp2eYpmdE to be preserved")
	}
	if _, exists := store.vods["yt:PublicVideo1"]; !exists {
		t.Errorf("expected available non-RSS VOD yt:PublicVideo1 to be preserved")
	}
	if _, exists := store.vods["yt:RssVideo123"]; !exists {
		t.Errorf("expected OmniBased RSS VOD yt:RssVideo123 to be preserved")
	}
}

func TestFindCanonicalOmniBasedByEmbeddedIDAndDuration(t *testing.T) {
	ctx := context.Background()
	store := newSyncMemStore()
	syncer := &Syncer{store: store}

	// 1. OmniBased archive with original livestream ID embedded in its title.
	_ = store.UpsertVODWithChapters(ctx, db.VOD{
		ID:             "yt:9GFbNdnaYe8",
		Source:         "youtube",
		ExternalID:     "9GFbNdnaYe8",
		Title:          "Chillin' and Catchin' Up on Politics HxajXFcwUfY",
		Date:           "2026-02-15",
		DurationSec:    21000,
		FromYouTubeRSS: true,
	}, nil)

	got, err := syncer.findCanonicalOmniBased(ctx, db.VOD{
		ID:         "yt:HxajXFcwUfY",
		Source:     "youtube",
		ExternalID: "HxajXFcwUfY",
		Title:      "Completely different title",
		Date:       "2026-02-15",
	}, nil)
	if err != nil || got == nil || got.ID != "yt:9GFbNdnaYe8" {
		t.Fatalf("expected embedded-ID match yt:9GFbNdnaYe8, got %+v (err=%v)", got, err)
	}

	// 2. OmniBased archive matched by same date + close duration when title differs.
	_ = store.UpsertVODWithChapters(ctx, db.VOD{
		ID:             "yt:OmniDurMatch",
		Source:         "youtube",
		ExternalID:     "OmniDurMatch",
		Title:          "I'm just a memer boi",
		Date:           "2025-05-10",
		DurationSec:    18000,
		FromYouTubeRSS: true,
	}, nil)

	gotDur, err := syncer.findCanonicalOmniBased(ctx, db.VOD{
		ID:          "yt:OrigLive123",
		Source:      "youtube",
		ExternalID:  "OrigLive123",
		Title:       "Chillin'",
		Date:        "2025-05-10",
		DurationSec: 17500,
	}, nil)
	if err != nil || gotDur == nil || gotDur.ID != "yt:OmniDurMatch" {
		t.Fatalf("expected duration match yt:OmniDurMatch, got %+v (err=%v)", gotDur, err)
	}
}

func TestDeduplicateAndCleanVODs(t *testing.T) {
	ctx := context.Background()
	store := newSyncMemStore()
	syncer := &Syncer{store: store, checkYouTubeAvailable: func(context.Context, string) (bool, error) { return true, nil }}

	// Undated VOD -> should be deleted.
	_ = store.UpsertVODWithChapters(ctx, db.VOD{
		ID: "yt:Undated1", Source: "youtube", ExternalID: "Undated1", Title: "2018 Dec 28 Destiny old", Date: "", DurationSec: 7200, FromYouTubeRSS: true,
	}, nil)

	// Duplicate same-date upload: one has chapters, one has 0 chapters -> keep the one with chapters.
	_ = store.UpsertVODWithChapters(ctx, db.VOD{
		ID: "yt:DupWithChapters", Source: "youtube", ExternalID: "DupWithChapters", Title: "Chud and Oreo drama", Date: "2026-02-21", DurationSec: 31383, FromYouTubeRSS: true,
	}, []db.Chapter{{VODID: "yt:DupWithChapters", StartSec: 0, Topic: "Intro"}})
	_ = store.UpsertVODWithChapters(ctx, db.VOD{
		ID: "yt:DupNoChapters", Source: "youtube", ExternalID: "DupNoChapters", Title: "Chud and Oreo drama ｜ HUSaL1i", Date: "2026-02-21", DurationSec: 31383, FromYouTubeRSS: true,
	}, nil)

	// Genuine Part 1 & Part 2 with identical duration -> must NOT be merged.
	_ = store.UpsertVODWithChapters(ctx, db.VOD{
		ID: "yt:Part1", Source: "youtube", ExternalID: "Part1", Title: "Trial (Part 1)", Date: "2026-08-30", DurationSec: 24145, FromYouTubeRSS: true,
	}, []db.Chapter{{VODID: "yt:Part1", StartSec: 0, Topic: "P1"}})
	_ = store.UpsertVODWithChapters(ctx, db.VOD{
		ID: "yt:Part2", Source: "youtube", ExternalID: "Part2", Title: "Trial (Part 2)", Date: "2026-08-30", DurationSec: 24146, FromYouTubeRSS: true,
	}, nil)
	// The first half of a split recording doesn't always say so.
	_ = store.UpsertVODWithChapters(ctx, db.VOD{
		ID: "yt:Half1", Source: "youtube", ExternalID: "Half1", Title: "Long day", Date: "2026-09-10", DurationSec: 20000, FromYouTubeRSS: true,
	}, nil)
	_ = store.UpsertVODWithChapters(ctx, db.VOD{
		ID: "yt:Half2", Source: "youtube", ExternalID: "Half2", Title: "Long day (Part 2)", Date: "2026-09-10", DurationSec: 20001, FromYouTubeRSS: true,
	}, nil)

	undated, dups, err := syncer.DeduplicateAndCleanVODs(ctx)
	if err != nil {
		t.Fatalf("DeduplicateAndCleanVODs error: %v", err)
	}
	if undated != 1 || dups != 1 {
		t.Fatalf("got undated=%d dups=%d, want 1 and 1", undated, dups)
	}
	if _, ok := store.vods["yt:Undated1"]; ok {
		t.Errorf("undated VOD should have been removed")
	}
	if _, ok := store.vods["yt:DupNoChapters"]; ok {
		t.Errorf("duplicate without chapters should have been removed")
	}
	if _, ok := store.vods["yt:DupWithChapters"]; !ok {
		t.Errorf("winner with chapters should be preserved")
	}
	if _, ok := store.vods["yt:Part1"]; !ok {
		t.Errorf("Part 1 should be preserved")
	}
	if _, ok := store.vods["yt:Part2"]; !ok {
		t.Errorf("Part 2 should be preserved")
	}
	if _, ok := store.vods["yt:Half1"]; !ok {
		t.Errorf("the first half should be preserved")
	}
	if _, ok := store.vods["yt:Half2"]; !ok {
		t.Errorf("the second half should be preserved")
	}
}

// The copy with chapters can be private by now, and then the other one has to stay.
func TestDeduplicateKeepsThePlayableCopy(t *testing.T) {
	ctx := context.Background()
	for name, c := range map[string]struct {
		withChapters, without bool // playable
		checkErr              error
		linkedOnly            bool // only LWOD knows the copy with chapters
		left                  []string
		chaptersOn            string
	}{
		"private copy with chapters":      {false, true, nil, false, []string{"yt:Without"}, "yt:Without"},
		"private copy that LWOD links":    {false, true, nil, true, []string{"yt:Without"}, "yt:Without"},
		"private copy without chapters":   {true, false, nil, false, []string{"yt:With"}, "yt:With"},
		"both private":                    {false, false, nil, false, []string{"yt:With"}, "yt:With"},
		"YouTube doesn't answer properly": {true, true, errors.New("status 500"), false, []string{"yt:With", "yt:Without"}, "yt:With"},
	} {
		t.Run(name, func(t *testing.T) {
			store := newSyncMemStore()
			syncer := &Syncer{store: store, checkYouTubeAvailable: func(_ context.Context, id string) (bool, error) {
				return map[string]bool{"With": c.withChapters, "Without": c.without}[id], c.checkErr
			}}
			_ = store.UpsertVODWithChapters(ctx, db.VOD{
				ID: "yt:With", Source: "youtube", ExternalID: "With", Title: "New year", Date: "2026-01-01", DurationSec: 20000, FromYouTubeRSS: !c.linkedOnly,
			}, []db.Chapter{{VODID: "yt:With", Topic: "Intro"}})
			_ = store.UpsertVODWithChapters(ctx, db.VOD{
				ID: "yt:Without", Source: "youtube", ExternalID: "Without", Title: "New year", Date: "2026-01-01", DurationSec: 20001, FromYouTubeRSS: true,
			}, nil)
			if _, dups, err := syncer.DeduplicateAndCleanVODs(ctx); err != nil || dups != 2-len(c.left) {
				t.Fatalf("merged %d (err=%v), want %d", dups, err, 2-len(c.left))
			}
			if len(store.vods) != len(c.left) {
				t.Errorf("%d copies left, want %v", len(store.vods), c.left)
			}
			for _, id := range c.left {
				if _, ok := store.vods[id]; !ok {
					t.Errorf("%s is gone", id)
				}
			}
			if len(store.chapters[c.chaptersOn]) != 1 {
				t.Errorf("%s has no chapters", c.chaptersOn)
			}
		})
	}
}

func TestFindCanonicalOmniBasedDistinguishesSameTitlePartsByDuration(t *testing.T) {
	ctx := context.Background()
	store := newSyncMemStore()
	syncer := &Syncer{store: store}

	_ = store.UpsertVODWithChapters(ctx, db.VOD{
		ID:             "yt:TC9aCZr1yXI",
		Source:         "youtube",
		ExternalID:     "TC9aCZr1yXI",
		Title:          "Chillin' today | Break for 5 PM meeting, then back afterwards (part 1)",
		Date:           "2025-12-10",
		DurationSec:    4160,
		FromYouTubeRSS: true,
	}, nil)
	_ = store.UpsertVODWithChapters(ctx, db.VOD{
		ID:             "yt:6kfnXnnzF0w",
		Source:         "youtube",
		ExternalID:     "6kfnXnnzF0w",
		Title:          "Chillin' today | Break for 5 PM meeting, then back afterwards (part 2)",
		Date:           "2025-12-10",
		DurationSec:    8173,
		FromYouTubeRSS: true,
	}, nil)

	lwodPart1 := db.VOD{
		ID:          "yt:W-pKj4kdCys",
		Source:      "youtube",
		ExternalID:  "W-pKj4kdCys",
		Title:       "Chillin' today | Break for 5 PM meeting, then back afterwards",
		Date:        "2025-12-10",
		DurationSec: 4160,
	}
	lwodPart2 := db.VOD{
		ID:          "yt:t3651rx-D6c",
		Source:      "youtube",
		ExternalID:  "t3651rx-D6c",
		Title:       "Chillin' today | Break for 5 PM meeting, then back afterwards",
		Date:        "2025-12-10",
		DurationSec: 8172,
	}

	got1, err := syncer.findCanonicalOmniBased(ctx, lwodPart1, nil)
	if err != nil || got1 == nil || got1.ID != "yt:TC9aCZr1yXI" {
		t.Fatalf("part 1 matched %+v (err=%v), want yt:TC9aCZr1yXI", got1, err)
	}
	got2, err := syncer.findCanonicalOmniBased(ctx, lwodPart2, nil)
	if err != nil || got2 == nil || got2.ID != "yt:6kfnXnnzF0w" {
		t.Fatalf("part 2 matched %+v (err=%v), want yt:6kfnXnnzF0w", got2, err)
	}
}

// LWOD dated part 2 a day later than its upload, and part 4 of that day is almost as long.
func TestSheetEntryKeepsTheUploadItLinks(t *testing.T) {
	ctx := context.Background()
	store := newSyncMemStore()
	syncer := &Syncer{store: store}
	for _, v := range []db.VOD{
		{ID: "yt:TrialPart02", Source: "youtube", ExternalID: "TrialPart02", Title: "2026-08-30 destiny THE TRIAL (Part 2)", Date: "2026-08-30", DurationSec: 24146, FromYouTubeRSS: true},
		{ID: "yt:TrialPart04", Source: "youtube", ExternalID: "TrialPart04", Title: "2026-08-31 destiny THE TRIAL (Part 4)", Date: "2026-08-31", DurationSec: 26347, FromYouTubeRSS: true},
	} {
		if err := store.UpsertVODWithChapters(ctx, v, nil); err != nil {
			t.Fatal(err)
		}
	}

	id, _, err := syncer.upsertSheetVOD(ctx, sheets.ParsedVOD{
		VOD: db.VOD{
			ID: "yt:TrialPart02", Source: "youtube", ExternalID: "TrialPart02",
			Title: "2026-08-31 destiny memein' and streamin' (Part 2)", Date: "2026-08-31", DurationSec: 24146,
		},
		Chapters: []db.Chapter{{VODID: "yt:TrialPart02", Topic: "Opening"}},
	}, nil)
	if err != nil || id != "yt:TrialPart02" {
		t.Fatalf("saved to %q (err=%v), want the linked upload", id, err)
	}
	if got := store.vods["yt:TrialPart02"]; got.Title != "2026-08-30 destiny THE TRIAL (Part 2)" {
		t.Errorf("part 2 is gone or renamed: %+v", got)
	}
	if a, b := len(store.chapters["yt:TrialPart02"]), len(store.chapters["yt:TrialPart04"]); a != 1 || b != 0 {
		t.Errorf("part 2 has %d chapters and part 4 has %d, want 1 and 0", a, b)
	}
}

// The linked video isn't in the library, and the only upload of that day has an entry of its own.
func TestSheetEntryDoesNotTakeAnUploadLinkedByAnotherEntry(t *testing.T) {
	ctx := context.Background()
	store := newSyncMemStore()
	syncer := &Syncer{store: store, checkYouTubeAvailable: func(context.Context, string) (bool, error) { return true, nil }}
	upload := db.VOD{ID: "yt:TrialPart04", Source: "youtube", ExternalID: "TrialPart04", Title: "THE TRIAL (Part 4)", Date: "2026-08-31", DurationSec: 26347, FromYouTubeRSS: true}
	if err := store.UpsertVODWithChapters(ctx, upload, nil); err != nil {
		t.Fatal(err)
	}
	id, _, err := syncer.upsertSheetVOD(ctx, sheets.ParsedVOD{
		VOD:            db.VOD{ID: "yt:TrialPart02", Source: "youtube", ExternalID: "TrialPart02", Title: "memein' (Part 2)", Date: "2026-08-31", DurationSec: 24146},
		Chapters:       []db.Chapter{{VODID: "yt:TrialPart02", Topic: "Opening"}},
		LinkedVideoIDs: map[string]struct{}{"TrialPart02": {}, "TrialPart04": {}},
	}, nil)
	if err != nil || id != "yt:TrialPart02" || len(store.chapters["yt:TrialPart04"]) != 0 {
		t.Fatalf("saved to %q (err=%v), want its own row", id, err)
	}
}

func TestPruneExpiredKickVODs(t *testing.T) {
	ctx := context.Background()
	store := newSyncMemStore()
	syncer := &Syncer{store: store}

	oldStartMs := time.Now().UTC().Add(-45 * 24 * time.Hour).UnixMilli()
	recentStartMs := time.Now().UTC().Add(-2 * 24 * time.Hour).UnixMilli()

	// 1. Expired standalone Kick VOD -> should be deleted from kick_vods and vods
	_ = store.UpsertKickVOD(ctx, db.KickVOD{UUID: "expired-standalone", StartMs: oldStartMs})
	_ = store.UpsertVODWithChapters(ctx, db.VOD{
		ID: "kick:expired-standalone", Source: "kick", ExternalID: "expired-standalone", KickVODID: "expired-standalone",
	}, nil)

	// 2. Expired Kick mirror linked to YouTube VOD -> YouTube VOD & KickStartMs preserved, KickVODID cleared
	_ = store.UpsertKickVOD(ctx, db.KickVOD{UUID: "expired-linked", StartMs: oldStartMs})
	_ = store.UpsertVODWithChapters(ctx, db.VOD{
		ID: "yt:LinkedYT123", Source: "youtube", ExternalID: "LinkedYT123",
		KickVODID: "expired-linked", KickStartMs: &oldStartMs, FromYouTubeRSS: true,
	}, nil)

	// 3. Old Kick VOD with transient check error -> must NOT be deleted
	_ = store.UpsertKickVOD(ctx, db.KickVOD{UUID: "transient-err", StartMs: oldStartMs})
	_ = store.UpsertVODWithChapters(ctx, db.VOD{
		ID: "kick:transient-err", Source: "kick", ExternalID: "transient-err", KickVODID: "transient-err",
	}, nil)

	// 4. Recent Kick VOD (<7d) not in active list -> must NOT be checked or deleted
	_ = store.UpsertKickVOD(ctx, db.KickVOD{UUID: "recent-grace", StartMs: recentStartMs})
	_ = store.UpsertVODWithChapters(ctx, db.VOD{
		ID: "kick:recent-grace", Source: "kick", ExternalID: "recent-grace", KickVODID: "recent-grace",
	}, nil)

	syncer.checkKickAvailable = func(_ context.Context, uuid string) (bool, error) {
		switch uuid {
		case "expired-standalone", "expired-linked":
			return false, nil
		case "transient-err":
			return true, context.DeadlineExceeded
		case "recent-grace":
			t.Errorf("recent Kick VOD %s should not be checked within 7d grace period", uuid)
			return true, nil
		default:
			return true, nil
		}
	}

	allKick, _ := store.ListKickVODs(ctx)
	syncer.pruneExpiredKickVODs(ctx, map[string]struct{}{"some-active-uuid": {}}, allKick)

	if _, exists := store.kicks["expired-standalone"]; exists {
		t.Errorf("expected expired-standalone to be removed from kick_vods")
	}
	if _, exists := store.vods["kick:expired-standalone"]; exists {
		t.Errorf("expected kick:expired-standalone to be removed from vods")
	}
	if _, exists := store.kicks["expired-linked"]; exists {
		t.Errorf("expected expired-linked to be removed from kick_vods")
	}
	yt, exists := store.vods["yt:LinkedYT123"]
	if !exists {
		t.Fatalf("expected yt:LinkedYT123 to be preserved")
	}
	if yt.KickVODID != "" {
		t.Errorf("expected yt:LinkedYT123.KickVODID to be cleared, got %q", yt.KickVODID)
	}
	if yt.KickStartMs == nil || *yt.KickStartMs != oldStartMs {
		t.Errorf("expected yt:LinkedYT123.KickStartMs to be preserved for chat sync")
	}
	if _, exists := store.vods["kick:transient-err"]; !exists {
		t.Errorf("expected kick:transient-err to be preserved on transient error")
	}
	if _, exists := store.vods["kick:recent-grace"]; !exists {
		t.Errorf("expected kick:recent-grace to be preserved within grace window")
	}
}

func TestBackfillKeepsAllPartsOfASplitKickRecording(t *testing.T) {
	store := newSyncMemStore()
	store.kicks = map[string]db.KickVOD{
		"first":  {UUID: "first", Title: "Long stream", StartMs: 1797366966000, DurationSec: 24212},
		"second": {UUID: "second", Title: "Long stream", StartMs: 1797391256000, DurationSec: 8759},
	}
	syncer := &Syncer{store: store, cfg: config.Config{YouTubeChannelID: "UCtest"}, httpClient: &http.Client{
		Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
			return httpResp(200, `{"playlistVideoRenderer":{"videoId":"LongStream1","title":{"simpleText":"2026-12-15 destiny Long stream"},"lengthSeconds":"32972"}}`), nil
		}),
	}}
	if err := syncer.runOmniBasedBackfill(context.Background()); err != nil {
		t.Fatal(err)
	}
	if got := store.vods["yt:LongStream1"]; got.KickVODID != "first" || len(got.KickVODIDs) != 2 {
		t.Errorf("linked to %q with parts %v, want both parts", got.KickVODID, got.KickVODIDs)
	}
}

func TestMatchKickVODParts_SplitKickSingleYouTube(t *testing.T) {
	// Reproduces the 2026-12-15/16 production stream:
	// YouTube VOD runs 32,972s, while Kick split into Part 1 (24,212s) + 78s gap + Part 2 (8,759s).
	sheetStart := int64(1797366960000) // 2026-12-15T20:36:00Z
	yt := db.VOD{
		ID:           "yt:FJ5kyWhuwaU",
		Source:       "youtube",
		ExternalID:   "FJ5kyWhuwaU",
		Title:        "debating Ryan Mullally at 6:30 PM ET",
		Date:         "2026-12-15",
		DurationSec:  32972,
		SheetStartMs: &sheetStart,
	}

	kicks := []db.KickVOD{
		{
			UUID:        "01a27cde-09c0-721f-b1e6-8551719506ee",
			Title:       "debating Ryan Mullally at 6:30 PM ET",
			StartMs:     1797391256000, // 2026-12-16T03:20:56Z (78s after part 1 ended)
			DurationSec: 8759,
		},
		{
			UUID:        "01a27b6b-66f0-7ab5-abe8-9b3ec06c2934",
			Title:       "debating Ryan Mullally at 6:30 PM ET",
			StartMs:     1797366966000, // 2026-12-15T20:36:06Z
			DurationSec: 24212,
		},
		{
			UUID:        "01a275c0-f288-724d-a7ab-f66e86f4d1f5",
			Title:       "streamin' and memein' and dreamin'",
			StartMs:     1797280000000,
			DurationSec: 35672,
		},
	}

	parts := MatchKickVODParts(yt, kicks)
	if len(parts) != 2 {
		t.Fatalf("expected 2 stitched Kick parts, got %d: %+v", len(parts), parts)
	}
	if parts[0].UUID != "01a27b6b-66f0-7ab5-abe8-9b3ec06c2934" || parts[1].UUID != "01a27cde-09c0-721f-b1e6-8551719506ee" {
		t.Fatalf("unexpected part order: %s, %s", parts[0].UUID, parts[1].UUID)
	}

	// Verify backwards extension too when Part 1 is shorter than Part 2.
	shortPart1 := db.KickVOD{
		UUID:        "part-1-short",
		Title:       "Long stream",
		StartMs:     1797366966000,
		DurationSec: 3600,
	}
	longPart2 := db.KickVOD{
		UUID:        "part-2-long",
		Title:       "Long stream",
		StartMs:     1797366966000 + 3600*1000 + 45*1000,
		DurationSec: 18000,
	}
	yt2 := db.VOD{
		ID:          "yt:ReverseOrder",
		Source:      "youtube",
		Title:       "Long stream",
		Date:        "2026-12-15",
		DurationSec: 21600,
	}
	parts2 := MatchKickVODParts(yt2, []db.KickVOD{longPart2, shortPart1})
	if len(parts2) != 2 || parts2[0].UUID != "part-1-short" || parts2[1].UUID != "part-2-long" {
		t.Fatalf("expected [part-1-short, part-2-long], got %+v", parts2)
	}

	// Separate streams (gap > 15m) must NOT be stitched.
	farPart2 := longPart2
	farPart2.StartMs = shortPart1.StartMs + int64(shortPart1.DurationSec)*1000 + 30*60*1000
	parts3 := MatchKickVODParts(yt2, []db.KickVOD{farPart2, shortPart1})
	if len(parts3) != 1 {
		t.Fatalf("expected 1 part when gap exceeds 15m, got %d", len(parts3))
	}
}

func TestPlaceholderTBDSheetAttachesChaptersToCanonicalUpload(t *testing.T) {
	csvData := `,Date,Timestamp,Length,Subject,Topic,Link to VOD,?t=
,,,,,,https://youtu.be/TBD3,?t=
,24/12/26,chillin' and streamin',,,,Start time: 13:55h Miami Steve,
,,00:00:00,02 min,AFK,Intro screen (made by mrGemzar),https://youtu.be/TBD3?t=0,?t=0
,,00:02:56,01 min,Chatting,Merry Christmas From DESTINY,https://youtu.be/TBD3?t=176,?t=176
,,04:22:41,N/A,Chatting,END,https://youtu.be/TBD3?t=15761,?t=15761
,,,,,,https://youtu.be/TBD4,?t=
,01/12/26,TBD4,,,,Start time: 1x:xxh Miami Steve,
`
	parsed, err := sheets.ParseCSV(strings.NewReader(csvData))
	if err != nil {
		t.Fatalf("ParseCSV: %v", err)
	}
	if len(parsed) != 1 {
		t.Fatalf("expected 1 parsed item, got %d", len(parsed))
	}

	kickStartMs := time.Date(2026, 12, 24, 18, 55, 0, 0, time.UTC).UnixMilli()
	allKick := []db.KickVOD{
		{
			UUID:        "01a2a968-6990-78bb-99c5-3bc5f5fccc3a",
			Title:       "Chillin' and streamin' :)",
			StartMs:     kickStartMs,
			DurationSec: 15771,
		},
	}

	store := newSyncMemStore()
	canonical := db.VOD{
		ID:             "yt:Egk8qC-2tWY",
		Source:         "youtube",
		ExternalID:     "Egk8qC-2tWY",
		Title:          "Chillin' and streamin' :)",
		Date:           "2026-12-24",
		DurationSec:    15771,
		DurationSource: db.DurationYouTubePlayer,
		KickStartMs:    &kickStartMs,
		KickVODID:      "01a2a968-6990-78bb-99c5-3bc5f5fccc3a",
		FromYouTubeRSS: true,
	}
	if err := store.UpsertVODWithChapters(context.Background(), canonical, nil); err != nil {
		t.Fatalf("seed canonical: %v", err)
	}

	syncer := &Syncer{store: store}
	item := parsed[0]
	item.VOD.SheetID = "1yFOD3KR1BDesNQgjB9IQH7HNTIiPc5u1FswLc90w-P4"
	item.VOD.SheetGID = "2081619975"

	id, matched, err := syncer.upsertSheetVODWithOptions(context.Background(), item, allKick, nil, true)
	if err != nil {
		t.Fatalf("upsertSheetVODWithOptions: %v", err)
	}
	if !matched || id != "yt:Egk8qC-2tWY" {
		t.Fatalf("expected TBD3 to attach to yt:Egk8qC-2tWY, got id=%q matched=%v", id, matched)
	}
	if got := len(store.chapters["yt:Egk8qC-2tWY"]); got != 2 {
		t.Fatalf("expected 2 chapters attached to yt:Egk8qC-2tWY, got %d", got)
	}
	if len(store.vods) != 1 {
		t.Fatalf("expected no bogus placeholder VOD inserted, got %d VODs", len(store.vods))
	}

	// Unmatched placeholder (no canonical upload on that date or Kick UUID) must NOT be inserted.
	emptyStore := newSyncMemStore()
	emptySyncer := &Syncer{store: emptyStore}
	unmatchedID, unmatchedHit, err := emptySyncer.upsertSheetVODWithOptions(context.Background(), item, allKick, nil, true)
	if err != nil {
		t.Fatalf("unmatched upsertSheetVODWithOptions: %v", err)
	}
	if unmatchedID != "" || unmatchedHit || len(emptyStore.vods) != 0 {
		t.Fatalf("expected unmatched TBD3 to be skipped, got id=%q matched=%v vods=%d", unmatchedID, unmatchedHit, len(emptyStore.vods))
	}
}
