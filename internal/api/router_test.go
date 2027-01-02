package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/Qwal-1/omnivods/internal/auth"
	"github.com/Qwal-1/omnivods/internal/chat"
	"github.com/Qwal-1/omnivods/internal/config"
	"github.com/Qwal-1/omnivods/internal/db"
	"github.com/Qwal-1/omnivods/internal/kick"
)

type memUserSync struct {
	manualStartMs   *int64
	manualOffsetSec int
}

type memStore struct {
	vods         map[string]db.VOD
	chapters     map[string][]db.Chapter
	msgs         []db.ChatMessage
	cached       map[string]bool
	users        map[string]db.User
	sessions     map[string]db.SessionUser
	userProgress map[string]map[string]int
	userSync     map[string]map[string]memUserSync
}

func newMemStore() *memStore {
	return &memStore{
		vods:         map[string]db.VOD{},
		chapters:     map[string][]db.Chapter{},
		cached:       map[string]bool{},
		users:        map[string]db.User{},
		sessions:     map[string]db.SessionUser{},
		userProgress: map[string]map[string]int{},
		userSync:     map[string]map[string]memUserSync{},
	}
}

func (m *memStore) Ping(ctx context.Context) error { return nil }
func (m *memStore) GetAdminStats(ctx context.Context) (db.AdminDBStats, error) {
	return db.AdminDBStats{OAuthByProvider: map[string]int{}, TopVODs7d: []db.TopVODStat{}}, nil
}
func (m *memStore) FlushTrafficDelta(ctx context.Context, delta db.TrafficDelta) error {
	return nil
}
func (m *memStore) GetOrCreateVisitorSalt(ctx context.Context) ([]byte, error) {
	return make([]byte, 16), nil
}
func (m *memStore) UpsertDggPoll(ctx context.Context, poll db.DggPoll) error {
	return nil
}
func (m *memStore) GetDggPolls(ctx context.Context, startMs, endMs int64) ([]db.DggPoll, error) {
	return nil, nil
}
func (m *memStore) Close() {}
func (m *memStore) PlayerDuration(ctx context.Context, id string) (int, error) {
	if v := m.vods[id]; v.DurationSource == db.DurationYouTubePlayer {
		return v.DurationSec, nil
	}
	return 0, nil
}

func (m *memStore) UpsertVODWithChapters(ctx context.Context, v db.VOD, ch []db.Chapter) error {
	m.vods[v.ID] = v
	if len(ch) > 0 {
		m.chapters[v.ID] = ch
	}
	return nil
}
func (m *memStore) UpsertKickVOD(ctx context.Context, k db.KickVOD) error { return nil }
func (m *memStore) ListKickVODs(ctx context.Context) ([]db.KickVOD, error) {
	return nil, nil
}
func (m *memStore) GetKickVOD(ctx context.Context, uuid string) (*db.KickVOD, error) {
	return nil, nil
}
func (m *memStore) ExpireKickVOD(ctx context.Context, uuid string) (int64, int64, error) {
	return 0, 0, nil
}
func (m *memStore) UpdateVODKickMatch(ctx context.Context, vodID, kickUUID string, kickPartUUIDs []string, kickStartMs int64, kickTitle string) error {
	return nil
}
func (m *memStore) FindYouTubeVODsByKickID(ctx context.Context, kickUUID string) ([]db.VOD, error) {
	return nil, nil
}
func (m *memStore) FindYouTubeVODsByDate(ctx context.Context, date string) ([]db.VOD, error) {
	return nil, nil
}
func (m *memStore) ListAllYouTubeVODs(ctx context.Context) ([]db.VOD, error) {
	return nil, nil
}
func (m *memStore) DeleteUndatedYouTubeVODs(ctx context.Context) (int64, error) {
	return 0, nil
}
func (m *memStore) ClearSheetChapters(ctx context.Context, vodID, sheetID, sheetGID string) error {
	return nil
}
func (m *memStore) MergeVODInto(ctx context.Context, fromID, targetID string) error {
	return nil
}
func (m *memStore) DeleteVOD(ctx context.Context, id string) error {
	delete(m.vods, id)
	return nil
}
func (m *memStore) ListVODs(ctx context.Context, params db.ListVODsParams) ([]db.VODListItem, int, error) {
	var out []db.VODListItem
	for _, v := range m.vods {
		v.WatchedSec = 0
		if params.UserID != "" {
			v.WatchedSec = m.userProgress[params.UserID][v.ID]
		}
		start, src := v.ResolvedChatStart()
		out = append(out, db.VODListItem{VOD: v, ChatStartMs: start, StartTimeSource: src})
	}
	return out, len(out), nil
}
func (m *memStore) GetVODDetail(ctx context.Context, id string, userID string) (*db.VODDetail, error) {
	v, ok := m.vods[id]
	if !ok {
		return nil, db.ErrNotFound
	}
	v.WatchedSec = 0
	hasPersonalSync := false
	if userID != "" {
		v.WatchedSec = m.userProgress[userID][id]
		if us, ok := m.userSync[userID][id]; ok {
			hasPersonalSync = true
			if us.manualStartMs != nil {
				v.ManualStartMs = us.manualStartMs
			}
			v.ManualOffsetSec = us.manualOffsetSec
		}
	}
	start, src := v.ResolvedChatStart()
	return &db.VODDetail{
		VOD:             v,
		ChatStartMs:     start,
		StartTimeSource: src,
		HasPersonalSync: hasPersonalSync,
		Chapters:        m.chapters[id],
	}, nil
}
func (m *memStore) GetVODChapters(ctx context.Context, vodID string) ([]db.Chapter, error) {
	return m.chapters[vodID], nil
}
func (m *memStore) UpdateVODSync(ctx context.Context, id string, override db.SyncOverride) (*db.VODDetail, error) {
	v, ok := m.vods[id]
	if !ok {
		return nil, db.ErrNotFound
	}
	if override.ClearManual {
		v.ManualStartMs = nil
	}
	if override.ManualOffsetSec != nil {
		v.ManualOffsetSec = *override.ManualOffsetSec
	}
	if override.ManualStartMs != nil {
		v.ManualStartMs = override.ManualStartMs
	}
	m.vods[id] = v
	return m.GetVODDetail(ctx, id, "")
}
func (m *memStore) UpdateUserVODSync(ctx context.Context, userID, vodID string, override db.SyncOverride) (*db.VODDetail, error) {
	if _, ok := m.vods[vodID]; !ok {
		return nil, db.ErrNotFound
	}
	if m.userSync[userID] == nil {
		m.userSync[userID] = map[string]memUserSync{}
	}
	if override.ClearManual && (override.ManualOffsetSec == nil || *override.ManualOffsetSec == 0) {
		delete(m.userSync[userID], vodID)
		return m.GetVODDetail(ctx, vodID, userID)
	}
	cur := m.userSync[userID][vodID]
	if override.ClearManual {
		cur.manualStartMs = nil
	}
	if override.ManualStartMs != nil {
		cur.manualStartMs = override.ManualStartMs
	}
	if override.ManualOffsetSec != nil {
		cur.manualOffsetSec = *override.ManualOffsetSec
	}
	m.userSync[userID][vodID] = cur
	return m.GetVODDetail(ctx, vodID, userID)
}
func (m *memStore) UpdateUserVODProgress(ctx context.Context, userID, vodID string, watchedSec int) error {
	if _, ok := m.vods[vodID]; !ok {
		return nil
	}
	if m.userProgress[userID] == nil {
		m.userProgress[userID] = map[string]int{}
	}
	m.userProgress[userID][vodID] = watchedSec
	return nil
}
func (m *memStore) MergeUserVODProgress(ctx context.Context, userID string, items []db.ProgressMergeItem) error {
	if m.userProgress[userID] == nil {
		m.userProgress[userID] = map[string]int{}
	}
	for _, it := range items {
		if _, ok := m.vods[it.VODID]; !ok {
			continue
		}
		if it.WatchedSec > m.userProgress[userID][it.VODID] {
			m.userProgress[userID][it.VODID] = it.WatchedSec
		}
	}
	return nil
}
func (m *memStore) UpsertOAuthUser(ctx context.Context, provider, providerUserID, username, displayName, avatarURL string) (*db.User, error) {
	id := provider + ":" + providerUserID
	u := db.User{ID: id, DisplayName: displayName, AvatarURL: avatarURL}
	m.users[id] = u
	return &u, nil
}
func (m *memStore) CreateSession(ctx context.Context, tokenHash, userID, provider, providerUserID string, expiresAt time.Time) error {
	u := m.users[userID]
	m.sessions[tokenHash] = db.SessionUser{
		User:           u,
		Provider:       provider,
		ProviderUserID: providerUserID,
		ExpiresAt:      expiresAt,
	}
	return nil
}
func (m *memStore) GetSessionUser(ctx context.Context, tokenHash string) (*db.SessionUser, error) {
	su, ok := m.sessions[tokenHash]
	if !ok || time.Now().After(su.ExpiresAt) {
		return nil, nil
	}
	return &su, nil
}
func (m *memStore) RenewSession(ctx context.Context, tokenHash string, expiresAt time.Time) (bool, error) {
	su, ok := m.sessions[tokenHash]
	if !ok || time.Now().After(su.ExpiresAt) {
		return false, nil
	}
	su.ExpiresAt = expiresAt
	m.sessions[tokenHash] = su
	return true, nil
}
func (m *memStore) UpdateUserPreferences(ctx context.Context, userID string, patch map[string]any) (map[string]any, error) {
	return patch, nil
}
func (m *memStore) DeleteSession(ctx context.Context, tokenHash string) error {
	delete(m.sessions, tokenHash)
	return nil
}
func (m *memStore) CleanupExpiredSessions(ctx context.Context) error { return nil }
func (m *memStore) HasCachedChatWindow(ctx context.Context, key string) (bool, error) {
	return m.cached[key], nil
}
func (m *memStore) SaveChatMessages(ctx context.Context, key string, startMs, endMs int64, msgs []db.ChatMessage) error {
	m.cached[key] = true
	m.msgs = append(m.msgs, msgs...)
	return nil
}
func (m *memStore) InsertLiveChatMessages(ctx context.Context, msgs []db.ChatMessage) error {
	m.msgs = append(m.msgs, msgs...)
	return nil
}
func (m *memStore) MarkChatWindowComplete(ctx context.Context, key string, startMs, endMs int64, msgCount int) error {
	m.cached[key] = true
	return nil
}
func (m *memStore) PruneOldChatLogs(ctx context.Context, cutoffMs int64) (int64, int64, error) {
	return 0, 0, nil
}
func (m *memStore) GetChatMessages(ctx context.Context, startMs, endMs int64, limit int, after db.ChatCursor) ([]db.ChatMessage, error) {
	var out []db.ChatMessage
	for _, msg := range m.msgs {
		if msg.TimestampMs >= startMs && msg.TimestampMs <= endMs &&
			(msg.TimestampMs > after.TimestampMs || (msg.TimestampMs == after.TimestampMs && msg.ID > after.ID)) {
			out = append(out, msg)
			if len(out) == limit {
				break
			}
		}
	}
	return out, nil
}
func (m *memStore) SearchChatMessages(ctx context.Context, startMs, endMs int64, query, nick string, aroundMs int64, limit int) ([]db.ChatMessage, error) {
	var out []db.ChatMessage
	qLower := strings.ToLower(query)
	for _, msg := range m.msgs {
		if msg.TimestampMs >= startMs && msg.TimestampMs <= endMs && strings.Contains(strings.ToLower(msg.Text), qLower) {
			if nick == "" || strings.EqualFold(msg.Nick, nick) {
				out = append(out, msg)
			}
		}
	}
	return out, nil
}
func (m *memStore) GetRecentUserChatMessages(ctx context.Context, nick string, startMs, endMs int64, limit int) ([]db.ChatMessage, error) {
	var out []db.ChatMessage
	for _, msg := range m.msgs {
		if msg.TimestampMs >= startMs && msg.TimestampMs <= endMs && strings.EqualFold(msg.Nick, nick) {
			out = append(out, msg)
		}
	}
	if limit > 0 && len(out) > limit {
		out = out[len(out)-limit:]
	}
	return out, nil
}

type fakeProvider struct{}

func (f fakeProvider) Name() string { return "fake" }
func (f fakeProvider) FetchRange(ctx context.Context, startMs, endMs int64) ([]db.ChatMessage, error) {
	return []db.ChatMessage{{ID: 1, TimestampMs: startMs + 1000, Nick: "Destiny", Text: "hello"}}, nil
}

func seedSession(store *memStore, rawToken, userID, displayName, provider, providerUserID string) *http.Cookie {
	store.users[userID] = db.User{ID: userID, DisplayName: displayName}
	_ = store.CreateSession(
		context.Background(),
		auth.HashToken(rawToken),
		userID,
		provider,
		providerUserID,
		time.Now().Add(time.Hour),
	)
	return &http.Cookie{Name: auth.SessionCookieName, Value: rawToken}
}

func TestRouterAuthIsolationAndAdminGating(t *testing.T) {
	store := newMemStore()
	chatSvc := chat.NewService(store, fakeProvider{})
	authMgr := auth.NewManager(store, config.Config{
		PublicBaseURL:   "https://omnivods.example.com",
		SessionSecret:   "test-session-secret-0123456789",
		AdminIdentities: map[string]bool{"dgg:admin1": true},
		AdminSecret:     "headless-secret-xyz",
	})
	r := NewRouter(store, chatSvc, chat.NewAssetsCache(), nil, authMgr, nil, RouterOptions{DisableRateLimit: true})

	userACookie := seedSession(store, "tok-user-a", "user-a", "Alice", "discord", "1001")
	userBCookie := seedSession(store, "tok-user-b", "user-b", "Bob", "google", "2002")
	adminCookie := seedSession(store, "tok-admin", "user-admin", "Admin", "dgg", "admin1")

	startMs := int64(1700000000000)
	_ = store.UpsertVODWithChapters(context.Background(), db.VOD{
		ID:            "yt:6EnQdrG6-So",
		Source:        "youtube",
		ExternalID:    "6EnQdrG6-So",
		Title:         "Test VOD",
		ManualStartMs: &startMs,
	}, nil)

	// 1. Health & ephemeral custom VOD
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/health", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("health status = %d", rec.Code)
	}
	rec = httptest.NewRecorder()
	r.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/vods/custom", strings.NewReader(`{"url":"https://stream.kick.com/test/master.m3u8","startMs":1700000000000}`)))
	if rec.Code != http.StatusOK || len(store.vods) != 1 {
		t.Fatalf("custom vod failed: status=%d stored=%d", rec.Code, len(store.vods))
	}

	// 2. Guest cannot write progress or sync to server
	rec = httptest.NewRecorder()
	r.ServeHTTP(rec, httptest.NewRequest(http.MethodPatch, "/api/vods/yt:6EnQdrG6-So/progress", strings.NewReader(`{"watchedSec":120}`)))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for guest progress, got %d", rec.Code)
	}
	rec = httptest.NewRecorder()
	r.ServeHTTP(rec, httptest.NewRequest(http.MethodPatch, "/api/vods/yt:6EnQdrG6-So/sync", strings.NewReader(`{"manualOffsetSec":15}`)))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for guest sync, got %d", rec.Code)
	}

	// 3. User A saves progress & personal chat sync; User B and guest must NOT see it
	req := httptest.NewRequest(http.MethodPatch, "/api/vods/yt:6EnQdrG6-So/progress", strings.NewReader(`{"watchedSec":420}`))
	req.AddCookie(userACookie)
	rec = httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("user A progress status = %d", rec.Code)
	}

	req = httptest.NewRequest(http.MethodPatch, "/api/vods/yt:6EnQdrG6-So/sync", strings.NewReader(`{"manualOffsetSec":15}`))
	req.AddCookie(userACookie)
	rec = httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("user A personal sync status = %d", rec.Code)
	}
	var detailA db.VODDetail
	_ = json.Unmarshal(rec.Body.Bytes(), &detailA)
	if detailA.ManualOffsetSec != 15 || !detailA.HasPersonalSync || detailA.WatchedSec != 420 {
		t.Fatalf("unexpected user A detail: offset=%d personal=%v watched=%d", detailA.ManualOffsetSec, detailA.HasPersonalSync, detailA.WatchedSec)
	}

	if detailA.ChatStartMs == nil || *detailA.ChatStartMs != startMs-15_000 {
		t.Fatalf("positive delay must show messages later, got chat start %v", detailA.ChatStartMs)
	}

	// User B sees 0 progress and 0 offset
	req = httptest.NewRequest(http.MethodGet, "/api/vods/yt:6EnQdrG6-So", nil)
	req.AddCookie(userBCookie)
	rec = httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	var detailB db.VODDetail
	_ = json.Unmarshal(rec.Body.Bytes(), &detailB)
	if detailB.WatchedSec != 0 || detailB.ManualOffsetSec != 0 || detailB.HasPersonalSync {
		t.Fatalf("user A state leaked to user B: %+v", detailB)
	}

	// 4. User A cannot set global sync (403); Admin can (200), and guest sees global default
	req = httptest.NewRequest(http.MethodPatch, "/api/vods/yt:6EnQdrG6-So/sync", strings.NewReader(`{"manualOffsetSec":25,"scope":"global"}`))
	req.AddCookie(userACookie)
	rec = httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for non-admin global sync, got %d", rec.Code)
	}

	req = httptest.NewRequest(http.MethodPatch, "/api/vods/yt:6EnQdrG6-So/sync", strings.NewReader(`{"manualOffsetSec":25,"scope":"global"}`))
	req.AddCookie(adminCookie)
	rec = httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for admin global sync, got %d", rec.Code)
	}

	// Guest now sees global offset = 25
	rec = httptest.NewRecorder()
	r.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/vods/yt:6EnQdrG6-So", nil))
	var detailGuest db.VODDetail
	_ = json.Unmarshal(rec.Body.Bytes(), &detailGuest)
	if detailGuest.ManualOffsetSec != 25 || detailGuest.WatchedSec != 0 {
		t.Fatalf("expected guest to see global offset 25 & watched 0, got offset=%d watched=%d", detailGuest.ManualOffsetSec, detailGuest.WatchedSec)
	}

	// 5. Merge guest progress into User B
	req = httptest.NewRequest(http.MethodPost, "/api/user/progress/merge", strings.NewReader(`{"items":[{"vodId":"yt:6EnQdrG6-So","watchedSec":900}]}`))
	req.AddCookie(userBCookie)
	rec = httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("merge status = %d", rec.Code)
	}
	if store.userProgress["user-b"]["yt:6EnQdrG6-So"] != 900 {
		t.Fatalf("expected merged progress 900, got %d", store.userProgress["user-b"]["yt:6EnQdrG6-So"])
	}

	// 6. POST /api/sync gating: guest=401, non-admin=403, admin=503 (syncer nil proves auth passed), bearer=503
	rec = httptest.NewRecorder()
	r.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/sync", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for guest /api/sync, got %d", rec.Code)
	}

	req = httptest.NewRequest(http.MethodPost, "/api/sync", nil)
	req.AddCookie(userACookie)
	rec = httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for non-admin /api/sync, got %d", rec.Code)
	}

	req = httptest.NewRequest(http.MethodPost, "/api/sync", nil)
	req.AddCookie(adminCookie)
	rec = httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected admin to pass auth (503 nil syncer), got %d", rec.Code)
	}

	req = httptest.NewRequest(http.MethodPost, "/api/sync", nil)
	req.Header.Set("Authorization", "Bearer headless-secret-xyz")
	rec = httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected bearer secret to pass auth (503 nil syncer), got %d", rec.Code)
	}
}

func TestRateLimiterBlocksBurst(t *testing.T) {
	rl := NewRateLimiter(60, 2, false)
	h := rl.Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))

	for i := 0; i < 2; i++ {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/api/test", nil)
		req.RemoteAddr = "203.0.113.10:12345"
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("request %d expected 200, got %d", i, rec.Code)
		}
	}

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/test", nil)
	req.RemoteAddr = "203.0.113.10:12345"
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("expected 429 on burst overflow, got %d", rec.Code)
	}
}

type countingChatProvider struct{ calls int }

func (p *countingChatProvider) Name() string { return "counting" }
func (p *countingChatProvider) FetchRange(ctx context.Context, startMs, endMs int64) ([]db.ChatMessage, error) {
	p.calls++
	return []db.ChatMessage{{ID: 1, TimestampMs: 1700000000000}, {ID: 2, TimestampMs: 1700000000000}, {ID: 3, TimestampMs: 1700000000000}}, nil
}

func TestChatContinuationReadsOnlyCachedMessages(t *testing.T) {
	store := newMemStore()
	provider := &countingChatProvider{}
	server := &Server{chatSvc: chat.NewService(store, provider)}
	read := func(cursor string) ([]db.ChatMessage, string) {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, "/api/chat?startMs=1700000000000&endMs=1700000001000&limit=2&cursor="+cursor, nil)
		res := httptest.NewRecorder()
		server.handleGetChat(res, req)
		var page struct {
			Messages   []db.ChatMessage
			NextCursor string
		}
		if res.Code != http.StatusOK {
			t.Fatalf("chat status %d: %s", res.Code, res.Body.String())
		}
		if err := json.NewDecoder(res.Body).Decode(&page); err != nil {
			t.Fatal(err)
		}
		return page.Messages, page.NextCursor
	}
	first, cursor := read("")
	if len(first) != 2 || first[0].ID != 1 || first[1].ID != 2 || cursor == "" {
		t.Fatalf("first page %v, cursor %q", first, cursor)
	}
	// A continuation must not refresh upstream even without a completed-hour marker.
	clear(store.cached)
	last, next := read(cursor)
	if len(last) != 1 || last[0].ID != 3 || next != "" || provider.calls != 1 {
		t.Fatalf("last page %v, cursor %q, provider calls %d", last, next, provider.calls)
	}

	// Overflow / out-of-range timestamps must be rejected with 400.
	badReq := httptest.NewRequest(http.MethodGet, "/api/chat?startMs=9223372036854000000&endMs=9223372036854775807", nil)
	badRes := httptest.NewRecorder()
	server.handleGetChat(badRes, badReq)
	if badRes.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for out-of-range timestamps, got %d", badRes.Code)
	}
}

func TestHeatmapPreferences(t *testing.T) {
	store := newMemStore()
	server := Server{store: store, authMgr: auth.NewManager(store, config.Config{})}
	req := httptest.NewRequest("PUT", "/api/me/preferences", strings.NewReader(`{"heatmapVisible":false,"heatmapMarkers":true,"heatmapEmoteCount":0,"heatmapDotCount":15,"heatmapFilter":["YEE","A","YEE","two words","x,y"]}`))
	w := httptest.NewRecorder()
	server.handleUpdatePreferences(w, req.WithContext(auth.WithUser(req.Context(), &auth.User{ID: "one"})))
	if w.Code != 200 || strings.TrimSpace(w.Body.String()) != `{"preferences":{"heatmapDotCount":15,"heatmapEmoteCount":0,"heatmapMarkers":true,"heatmapVisible":false}}` {
		t.Fatal(w.Code, w.Body.String())
	}
}

func TestLookPreferences(t *testing.T) {
	store := newMemStore()
	server := Server{store: store, authMgr: auth.NewManager(store, config.Config{})}
	for body, want := range map[string]string{
		`{"theme":"light","palette":"mint","playerControls":"row","eyes":"still"}`: `{"preferences":{"eyes":"still","palette":"mint","playerControls":"row","theme":"light"}}`,
		`{"theme":"system","palette":"mint","playerControls":7,"eyes":"shut"}`:     `{"preferences":{"palette":"mint"}}`,
		`{"chatHighlights":"Anna, world war","hideSpoilers":true}`:                 `{"preferences":{"chatHighlights":"Anna, world war","hideSpoilers":true}}`,
		`{"chatFontSize":125,"chatEmoteSize":150}`:                                 `{"preferences":{"chatEmoteSize":150,"chatFontSize":125}}`,
		`{"chatFontSize":900,"chatEmoteSize":1}`:                                   `{"preferences":{"chatEmoteSize":50,"chatFontSize":300}}`,
		`{"chatOnlyFontSize":1,"chatOnlyEmoteSize":110}`:                           `{"preferences":{"chatOnlyEmoteSize":110,"chatOnlyFontSize":50}}`,
		`{"chatFontSize":"big","chatEmoteSize":true}`:                              `{"preferences":{"maxLines":50}}`,
		`{"corners":"square"}`:                                                     `{"preferences":{"corners":"square"}}`,
		`{"corners":"oval"}`:                                                       `{"preferences":{"maxLines":50}}`,
		`{"palette":"no-such-theme"}`:                                              `{"preferences":{"maxLines":50}}`,
	} {
		req := httptest.NewRequest("PUT", "/api/me/preferences", strings.NewReader(body))
		w := httptest.NewRecorder()
		user := &auth.User{ID: "one", Preferences: map[string]any{"maxLines": 50}}
		server.handleUpdatePreferences(w, req.WithContext(auth.WithUser(req.Context(), user)))
		if got := strings.TrimSpace(w.Body.String()); w.Code != 200 || got != want {
			t.Errorf("%s: got %d %s, want %s", body, w.Code, got, want)
		}
	}
}

func TestPalettesMatchTheWebsite(t *testing.T) {
	source, err := os.ReadFile("../../web/src/lib/palettes.ts")
	if err != nil {
		t.Fatal(err)
	}
	var ids []string
	for _, match := range regexp.MustCompile(`\{ id: '([^']+)'`).FindAllStringSubmatch(string(source), -1) {
		ids = append(ids, match[1])
	}
	if !slices.Equal(ids, preferenceChoices["palette"]) {
		t.Fatalf("the website has %v, the server accepts %v", ids, preferenceChoices["palette"])
	}
}

type failingSessionStore struct{ *memStore }

func (failingSessionStore) GetSessionUser(context.Context, string) (*db.SessionUser, error) {
	return nil, errors.New("connection reset")
}

func TestFailedSessionLookupIsNotTreatedAsGuest(t *testing.T) {
	store := failingSessionStore{newMemStore()}
	r := NewRouter(store, nil, nil, nil, auth.NewManager(store, config.Config{}), nil, RouterOptions{DisableRateLimit: true})
	for _, path := range []string{"/api/auth/me", "/api/vods/yt:6EnQdrG6-So"} {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		req.AddCookie(&http.Cookie{Name: auth.SessionCookieName, Value: "token"})
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		if rec.Code != http.StatusServiceUnavailable {
			t.Errorf("%s with a failed session lookup = %d, want 503", path, rec.Code)
		}
		if got := rec.Header().Get("Cache-Control"); got != "no-store" {
			t.Errorf("%s Cache-Control = %q, want no-store", path, got)
		}

		rec = httptest.NewRecorder()
		r.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
		if rec.Code == http.StatusServiceUnavailable {
			t.Errorf("%s without a session cookie should still work", path)
		}
	}
}

func TestKickManifestErrorStatus(t *testing.T) {
	for want, err := range map[int]error{
		http.StatusNotFound:   fmt.Errorf("part 1: %w", kick.ErrGone),
		http.StatusBadGateway: errors.New("timeout"),
	} {
		rec := httptest.NewRecorder()
		writeKickManifestErr(rec, err)
		if rec.Code != want {
			t.Errorf("%v: got status %d, want %d", err, rec.Code, want)
		}
	}
}
