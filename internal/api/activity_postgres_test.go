package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"github.com/Qwal-1/omnivods/internal/auth"
	"github.com/Qwal-1/omnivods/internal/config"
	"github.com/Qwal-1/omnivods/internal/db"
)

// The opt-in database must allow creating an isolated database.
func activityTestDB(t *testing.T) (*db.PostgresStore, *pgx.Conn) {
	t.Helper()
	dsn := os.Getenv("ACTIVITY_TEST_DATABASE")
	if dsn == "" {
		t.Skip("set ACTIVITY_TEST_DATABASE to a local PostgreSQL URL")
	}
	ctx := context.Background()
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	conn, err := pgx.Connect(ctx, dsn)
	check(err)
	t.Cleanup(func() { conn.Close(ctx) })
	schema := fmt.Sprintf("activity_test_%d", time.Now().UnixNano())
	_, err = conn.Exec(ctx, "CREATE DATABASE "+schema)
	check(err)
	t.Cleanup(func() {
		_, err := conn.Exec(ctx, "DROP DATABASE "+schema)
		if err != nil {
			t.Error(err)
		}
	})
	testURL, err := url.Parse(dsn)
	check(err)
	testURL.Path = "/" + schema
	testConn, err := pgx.Connect(ctx, testURL.String())
	check(err)
	t.Cleanup(func() { testConn.Close(ctx) })
	store, err := db.NewPostgresStore(ctx, testURL.String(), 8)
	check(err)
	t.Cleanup(store.Close)
	return store, testConn
}

func TestActivityPostgres(t *testing.T) {
	store, testConn := activityTestDB(t)
	ctx := context.Background()
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("CHAT_ACTIVITY_DISPLAY", "")
	t.Setenv("CHAT_ACTIVITY_GENERATE", "")
	start := db.HourMS
	check(store.UpsertVODWithChapters(ctx, db.VOD{ID: "yt:test", ExternalID: "test", Source: "youtube", DurationSec: 3600, SheetStartMs: &start}, nil))
	discovered, _, err := store.DiscoverActivity(ctx)
	check(err)
	if discovered != "yt:test" {
		t.Fatal("discovery not queued")
	}
	s := Server{store: store}
	check(s.activityStep(ctx, store))
	stillQueued, _, err := store.DiscoverActivity(ctx)
	check(err)
	if stillQueued != "" {
		t.Fatal("old discovery was not consumed")
	}
	router := chi.NewRouter()
	router.HandleFunc("/api/vods/{id}/chat-activity", s.handleActivity)
	request := func(method, query string, code int) string {
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest(method, "/api/vods/yt%3Atest/chat-activity"+query, nil))
		if rec.Code != code {
			t.Errorf("got %d for %s: %s", rec.Code, method, rec.Body.String())
		}
		return rec.Header().Get("ETag")
	}
	legacyKey := fmt.Sprintf("polecat:%d", start)
	check(store.MarkChatWindowComplete(ctx, legacyKey, start, start+599999, 0))
	legacy, err := store.Activity(ctx, start, start+1)
	check(err)
	if len(legacy) != 0 {
		t.Fatal("legacy ten-minute window queued a full hour")
	}
	request("GET", "?emotes=A,B,C,D,E,F", 400)
	request("GET", "?from=0", 400)
	request("GET", "", 200)
	a, err := store.NextActivity(ctx, 0, true, false)
	check(err)
	if a.Hour != 0 {
		t.Fatal("GET scheduled generation")
	}
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() { defer wg.Done(); request("POST", "", 202) }()
	}
	wg.Wait()
	blocked, err := store.NextActivity(ctx, 0, false, false)
	check(err)
	if blocked.Hour != 0 {
		t.Fatal("background import during cooldown")
	}
	first, err := store.NextActivity(ctx, 0, true, false)
	check(err)
	a, err = store.NextActivity(ctx, 0, true, false)
	check(err)
	if first.Hour != start || a.Hour != 0 {
		t.Fatal("expected exactly one job")
	}
	key := fmt.Sprintf("polecat:1h:%d", start)
	check(store.SaveChatMessages(ctx, key, start, 2*start-1, []db.ChatMessage{{ID: 1, TimestampMs: start, Nick: "test", Text: "A"}}))
	first.Payload = []byte("[]")
	first.Catalog = "v1"
	check(store.PublishActivity(ctx, first))
	hours, err := store.Activity(ctx, start, start+1)
	check(err)
	if len(hours) != 1 || hours[0].Payload != nil {
		t.Fatal("stale publish succeeded")
	}
	a, err = store.NextActivity(ctx, 0, false, false)
	check(err)
	if a.Dataset != key {
		t.Fatal("missing import")
	}
	a.Payload = []byte("[]")
	a.Catalog = "v1"
	check(store.PublishActivity(ctx, a))
	tag := request("GET", "?emotes=B,A,B", 200)
	_, err = testConn.Exec(ctx, "DELETE FROM chat_cache_windows WHERE window_key=$1", legacyKey)
	check(err)
	if tag == "" || tag != request("GET", "?emotes=A,B", 200) {
		t.Fatal("filter canonicalization")
	}
	// Force the older hour to survive a four-byte budget by touching it.
	second := 2 * start
	check(store.MarkChatWindowComplete(ctx, fmt.Sprintf("dgg:1h:%d", second), second, second+start-1, 0))
	b, err := store.NextActivity(ctx, 0, true, false)
	check(err)
	b.Payload = []byte("[]")
	b.Catalog = "v1"
	check(store.PublishActivity(ctx, b))
	check(store.TrimActivity(ctx, []int64{start}, 4))
	remaining, err := store.Activity(ctx, start, 3*start)
	check(err)
	if len(remaining) != 1 || remaining[0].Hour != start {
		t.Fatal("LRU eviction", remaining)
	}
	_, err = testConn.Exec(ctx, "DELETE FROM chat_messages WHERE id=1")
	check(err)
	if tag == request("GET", "?emotes=A,B", 200) {
		t.Fatal("deletion not invalidated")
	}
	stats, err := store.GetAdminStats(ctx)
	check(err)
	if stats.HeatmapSizeBytes <= 0 {
		t.Fatal("missing heatmap storage size")
	}
	check(store.QueueActivity(ctx, []int64{second}, false, false))
	_, _, err = store.PruneOldChatLogs(ctx, second+1)
	check(err)
	if remaining, err := store.Activity(ctx, start, 3*start); err != nil || len(remaining) != 0 {
		t.Fatal("chat pruning retained heatmap jobs", remaining, err)
	}
	recent := time.Now().UTC().Truncate(time.Hour).Add(-2 * time.Hour).UnixMilli()
	check(store.UpsertVODWithChapters(ctx, db.VOD{ID: "yt:new", ExternalID: "new", Source: "youtube", DurationSec: 7200, SheetStartMs: &recent}, nil))
	check(s.discoverActivity(ctx, store))
	jobs, err := store.Activity(ctx, recent, recent+2*db.HourMS)
	check(err)
	if len(jobs) != 2 || !jobs[0].Pending || !jobs[1].Pending {
		t.Fatal("new archive missing hourly jobs")
	}
	check(store.RefreshActivity(ctx, recent+1))
	hours, err = store.Activity(ctx, recent, recent+1)
	check(err)
	if len(hours) != 0 {
		t.Fatal("expired summary retained")
	}
}

func TestAccountHeatmapPreferencesPostgres(t *testing.T) {
	store, conn := activityTestDB(t)
	ctx := context.Background()
	_, err := conn.Exec(ctx, `INSERT INTO users(id,display_name,preferences) VALUES('test','test','{"maxLines":50}')`)
	if err != nil {
		t.Fatal(err)
	}
	s := Server{store: store, authMgr: auth.NewManager(store, config.Config{})}
	for _, body := range []string{`{"heatmapVisible":false,"heatmapDotCount":10,"heatmapFilter":["A","B"]}`, `{"heatmapDotCount":16,"heatmapMarkers":false,"heatmapEmoteCount":1.5}`} {
		req := httptest.NewRequest("PUT", "/api/me/preferences", strings.NewReader(body))
		w := httptest.NewRecorder()
		s.handleUpdatePreferences(w, req.WithContext(auth.WithUser(ctx, &auth.User{ID: "test"})))
		if w.Code != 200 {
			t.Fatal(w.Body.String())
		}
	}
	var ok bool
	err = conn.QueryRow(ctx, `SELECT preferences='{"maxLines":50,"heatmapVisible":false,"heatmapDotCount":10,"heatmapMarkers":false}'::jsonb FROM users WHERE id='test'`).Scan(&ok)
	if err != nil || !ok {
		t.Fatal("invalid saved preferences", err)
	}
}

func TestLookPreferencesKeepTheOthersPostgres(t *testing.T) {
	store, conn := activityTestDB(t)
	ctx := context.Background()
	if _, err := conn.Exec(ctx, `INSERT INTO users(id,display_name,preferences) VALUES('look','look','{"maxLines":50}')`); err != nil {
		t.Fatal(err)
	}
	s := Server{store: store, authMgr: auth.NewManager(store, config.Config{})}
	for _, body := range []string{`{"theme":"light","palette":"mint"}`, `{"hideNsfw":true}`, `{"palette":"rose","theme":"none"}`} {
		req := httptest.NewRequest("PUT", "/api/me/preferences", strings.NewReader(body))
		w := httptest.NewRecorder()
		s.handleUpdatePreferences(w, req.WithContext(auth.WithUser(ctx, &auth.User{ID: "look"})))
		if w.Code != 200 {
			t.Fatal(w.Body.String())
		}
	}
	var ok bool
	err := conn.QueryRow(ctx, `SELECT preferences='{"maxLines":50,"theme":"light","palette":"rose","hideNsfw":true}'::jsonb FROM users WHERE id='look'`).Scan(&ok)
	if err != nil || !ok {
		t.Fatal("invalid saved preferences", err)
	}
}

func TestAdminRequestedActivity(t *testing.T) {
	t.Setenv("CHAT_ACTIVITY_GENERATE", "requested")
	t.Setenv("CHAT_ACTIVITY_DISPLAY", "admin")
	store, _ := activityTestDB(t)
	ctx := context.Background()
	start := time.Now().UTC().Truncate(time.Hour).Add(-3 * time.Hour).UnixMilli()
	if err := store.UpsertVODWithChapters(ctx, db.VOD{ID: "yt:test", ExternalID: "test", Source: "youtube", DurationSec: 3600, SheetStartMs: &start}, nil); err != nil {
		t.Fatal(err)
	}
	for _, h := range []int64{start, start + db.HourMS} {
		if err := store.MarkChatWindowComplete(ctx, fmt.Sprintf("dgg:1h:%d", h), h, h+db.HourMS-1, 0); err != nil {
			t.Fatal(err)
		}
	}
	s := Server{store: store}
	router := chi.NewRouter()
	router.HandleFunc("/api/vods/{id}/chat-activity", s.handleActivity)
	request := func(user *auth.User, method string, status int) string {
		rec := httptest.NewRecorder()
		r := httptest.NewRequest(method, "/api/vods/yt%3Atest/chat-activity?auto=1", nil)
		if user != nil {
			r = r.WithContext(auth.WithUser(ctx, user))
		}
		router.ServeHTTP(rec, r)
		if rec.Code != status {
			t.Fatalf("%s got %d want %d", method, rec.Code, status)
		}
		return rec.Body.String()
	}
	for _, u := range []*auth.User{nil, {ID: "member"}} {
		request(u, "GET", 404)
		request(u, "POST", 404)
	}
	admin := &auth.User{ID: "admin", IsAdmin: true}
	if !strings.Contains(request(admin, "GET", 200), `"automatic":true`) {
		t.Fatal("dormant import masked missing data")
	}
	if err := s.activityStep(ctx, store); err != nil {
		t.Fatal(err)
	}
	request(admin, "POST", 202)
	if !strings.Contains(request(admin, "GET", 200), `"pending":true`) {
		t.Fatal("missing pending job")
	}
	a, err := store.NextActivity(ctx, 0, true, true)
	if err != nil || a.Hour != start {
		t.Fatal(err, a.Hour)
	}
	request(admin, "POST", 202)
	if a, err = store.NextActivity(ctx, 0, true, true); err != nil || a.Hour != 0 {
		t.Fatal("unrelated or duplicate job", err, a.Hour)
	}
}

func TestLiveActivityHandoff(t *testing.T) {
	store, _ := activityTestDB(t)
	ctx := context.Background()
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	start := time.Now().Truncate(time.Hour).Add(-time.Hour).UnixMilli()
	check(store.QueueLiveActivity(ctx, start))
	a, err := store.NextActivity(ctx, 0, false, true)
	check(err)
	if a.Hour != 0 {
		t.Fatal("activity generated while offline")
	}
	check(store.UpsertKickVOD(ctx, db.KickVOD{UUID: "live", StartMs: start, IsLive: true}))
	check(store.QueueLiveActivity(ctx, start))
	check(store.QueueLiveActivity(ctx, start))
	a, err = store.NextActivity(ctx, 0, false, true)
	check(err)
	if !a.Live || a.Hour != start {
		t.Fatal("no unattended live job", a)
	}
	// A late message invalidates an in-flight build, but the next block does not.
	check(store.InsertLiveChatMessages(ctx, []db.ChatMessage{{TimestampMs: start + 1, Nick: "Ana", Text: "A"}}))
	a.Payload = []byte("[{}]")
	a.Catalog = "v1"
	check(store.PublishActivity(ctx, a))
	rows, err := store.Activity(ctx, start, start+db.HourMS)
	check(err)
	if len(rows) != 0 {
		t.Fatal("published stale block")
	}
	a, err = store.NextActivity(ctx, 0, false, true)
	check(err)
	check(store.InsertLiveChatMessages(ctx, []db.ChatMessage{{TimestampMs: start + db.LiveActivityMS, Nick: "Ben", Text: "B"}}))
	a.Payload = []byte("[{}]")
	a.Catalog = "v1"
	check(store.PublishActivity(ctx, a))
	rows, err = store.Activity(ctx, start, start+db.HourMS)
	check(err)
	if len(rows) != 1 || !rows[0].Live {
		t.Fatal("live block missing")
	}
	check(store.MarkChatWindowComplete(ctx, fmt.Sprintf("dgg:1h:%d", start), start, start+db.HourMS-1, 2))
	a, err = store.NextActivity(ctx, 0, false, false)
	check(err)
	if a.Live || a.Hour != start {
		t.Fatal("missing full hour")
	}
	a.Payload = []byte("[{}]")
	a.Catalog = "v1"
	check(store.PublishActivity(ctx, a))
	rows, err = store.Activity(ctx, start, start+db.HourMS)
	check(err)
	if len(rows) != 1 || rows[0].Live {
		t.Fatal("double-counted live block")
	}
}

func TestRecoverLiveActivity(t *testing.T) {
	store, _ := activityTestDB(t)
	ctx := context.Background()
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	const block = db.LiveActivityMS
	start := time.Now().Truncate(time.Hour).Add(-time.Hour).UnixMilli()
	end := start + 3*block
	check(store.UpsertKickVOD(ctx, db.KickVOD{UUID: "live", StartMs: start + 1, IsLive: true}))
	check(store.InsertLiveChatMessages(ctx, []db.ChatMessage{
		{TimestampMs: start - 1, Nick: "Before"},
		{TimestampMs: start + 1000, Nick: "Ana"},
		{TimestampMs: end, Nick: "Open"},
	}))
	check(store.SaveChatMessages(ctx, "", start+2*block, end-1, []db.ChatMessage{{ID: 100, TimestampMs: end - 1, Nick: "Ben", Provider: "polecat"}}))
	check(store.RecoverLiveActivity(ctx, 0, end))
	check(store.RecoverLiveActivity(ctx, 0, end))
	for _, want := range []int64{start + 2*block, start} {
		a, err := store.NextActivity(ctx, 0, false, true)
		check(err)
		if !a.Live || a.Hour != want || a.Dataset != "recovered" {
			t.Fatal("incorrect recovery", a)
		}
		a.Catalog = "v1"
		a.Payload = []byte(`[{},{"m":2},{}]`)
		check(store.PublishActivity(ctx, a))
	}
	check(store.RecoverLiveActivity(ctx, 0, end))
	a, err := store.NextActivity(ctx, 0, false, true)
	check(err)
	if a.Hour != 0 {
		t.Fatal("requeued, empty or unfinished block", a)
	}
	rows, err := store.Activity(ctx, start, end)
	check(err)
	body, err := renderActivity(rows, nil, false, false)
	check(err)
	var p activityPage
	check(json.Unmarshal(body, &p))
	if len(p.Intervals) != 2 || p.Intervals[0].Start != start+15000 || p.Intervals[1].Start != start+2*block+15000 || len(p.Covered) != 0 {
		t.Fatal("incorrect gaps", p)
	}
	check(store.QueueLiveActivity(ctx, start))
	a, err = store.NextActivity(ctx, 0, false, true)
	check(err)
	if a.Dataset != "live" || a.Hour != start {
		t.Fatal("continuous coverage must replace recovered coverage", a)
	}
}
