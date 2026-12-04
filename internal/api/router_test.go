package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/Qwal-1/omnivods/internal/chat"
	"github.com/Qwal-1/omnivods/internal/db"
)

type memStore struct {
	vods     map[string]db.VOD
	chapters map[string][]db.Chapter
	msgs     []db.ChatMessage
	cached   map[string]bool
}

func newMemStore() *memStore {
	return &memStore{
		vods:     map[string]db.VOD{},
		chapters: map[string][]db.Chapter{},
		cached:   map[string]bool{},
	}
}

func (m *memStore) Ping(ctx context.Context) error { return nil }
func (m *memStore) Close()                         {}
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
func (m *memStore) UpdateVODKickMatch(ctx context.Context, vodID, kickUUID string, kickStartMs int64, kickTitle string) error {
	return nil
}
func (m *memStore) FindYouTubeVODsByKickID(ctx context.Context, kickUUID string) ([]db.VOD, error) {
	return nil, nil
}
func (m *memStore) FindYouTubeVODsByDate(ctx context.Context, date string) ([]db.VOD, error) {
	return nil, nil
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
		start, src := v.ResolvedChatStart()
		out = append(out, db.VODListItem{VOD: v, ChatStartMs: start, StartTimeSource: src})
	}
	return out, len(out), nil
}
func (m *memStore) GetVODDetail(ctx context.Context, id string) (*db.VODDetail, error) {
	v, ok := m.vods[id]
	if !ok {
		return nil, db.ErrNotFound
	}
	start, src := v.ResolvedChatStart()
	return &db.VODDetail{
		VOD:             v,
		ChatStartMs:     start,
		StartTimeSource: src,
		Chapters:        m.chapters[id],
	}, nil
}
func (m *memStore) UpdateVODSync(ctx context.Context, id string, override db.SyncOverride) (*db.VODDetail, error) {
	v, ok := m.vods[id]
	if !ok {
		return nil, db.ErrNotFound
	}
	if override.ManualOffsetSec != nil {
		v.ManualOffsetSec = *override.ManualOffsetSec
	}
	if override.ManualStartMs != nil {
		v.ManualStartMs = override.ManualStartMs
	}
	m.vods[id] = v
	return m.GetVODDetail(ctx, id)
}
func (m *memStore) UpdateVODProgress(ctx context.Context, id string, watchedSec int, durationSec int) error {
	v, ok := m.vods[id]
	if !ok {
		return db.ErrNotFound
	}
	v.WatchedSec = watchedSec
	if durationSec > 0 {
		v.DurationSec = durationSec
	}
	m.vods[id] = v
	return nil
}
func (m *memStore) HasCachedChatWindow(ctx context.Context, key string) (bool, error) {
	return m.cached[key], nil
}
func (m *memStore) SaveChatMessages(ctx context.Context, key string, startMs, endMs int64, msgs []db.ChatMessage) error {
	m.cached[key] = true
	m.msgs = append(m.msgs, msgs...)
	return nil
}
func (m *memStore) GetChatMessages(ctx context.Context, startMs, endMs int64, limit int) ([]db.ChatMessage, error) {
	var out []db.ChatMessage
	for _, msg := range m.msgs {
		if msg.TimestampMs >= startMs && msg.TimestampMs <= endMs {
			out = append(out, msg)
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

type fakeProvider struct{}

func (f fakeProvider) Name() string { return "fake" }
func (f fakeProvider) FetchRange(ctx context.Context, startMs, endMs int64) ([]db.ChatMessage, error) {
	return []db.ChatMessage{{ID: 1, TimestampMs: startMs + 1000, Nick: "Destiny", Text: "hello"}}, nil
}

func TestRouterBasicEndpoints(t *testing.T) {
	store := newMemStore()
	chatSvc := chat.NewService(store, fakeProvider{})
	r := NewRouter(store, chatSvc, chat.NewAssetsCache(), nil, "")

	// 1. Health
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/health", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("health status = %d", rec.Code)
	}

	// 2. Resolve custom HLS URL (ephemeral: must NOT persist to store)
	body := `{"url":"https://stream.kick.com/test/master.m3u8","startMs":1700000000000}`
	rec = httptest.NewRecorder()
	r.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/vods/custom", strings.NewReader(body)))
	if rec.Code != http.StatusOK {
		t.Fatalf("custom vod status = %d body=%s", rec.Code, rec.Body.String())
	}
	if len(store.vods) != 0 {
		t.Fatalf("expected custom vod NOT to be persisted, got %d stored vods", len(store.vods))
	}

	// 3. Patch offset on a stored VOD
	startMs := int64(1700000000000)
	_ = store.UpsertVODWithChapters(context.Background(), db.VOD{
		ID:            "yt:6EnQdrG6-So",
		Source:        "youtube",
		ExternalID:    "6EnQdrG6-So",
		Title:         "Test VOD",
		ManualStartMs: &startMs,
	}, nil)
	rec = httptest.NewRecorder()
	r.ServeHTTP(rec, httptest.NewRequest(http.MethodPatch, "/api/vods/yt:6EnQdrG6-So/sync", strings.NewReader(`{"manualOffsetSec":15}`)))
	if rec.Code != http.StatusOK {
		t.Fatalf("patch sync status = %d", rec.Code)
	}
	var detail db.VODDetail
	if err := json.Unmarshal(rec.Body.Bytes(), &detail); err != nil {
		t.Fatalf("unmarshal detail: %v", err)
	}
	if detail.ManualOffsetSec != 15 || detail.ChatStartMs == nil || *detail.ChatStartMs != 1700000015000 {
		t.Fatalf("unexpected resolved start: offset=%d start=%v", detail.ManualOffsetSec, detail.ChatStartMs)
	}
}
