package chat

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"
)

func TestPolecatProviderFetchRange(t *testing.T) {
	base := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC).UnixMilli()
	// Simulate 2500 messages spaced 30 seconds apart across the day.
	all := make([]polecatMsg, 2500)
	for i := range all {
		all[i] = polecatMsg{
			ID:     int64(i + 1),
			Date:   base + int64(i)*30_000,
			Nick:   "Chatter",
			Flairs: "subscriber",
			Text:   "OMEGALUL",
		}
	}

	reqCount := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		reqCount++
		size, _ := strconv.Atoi(r.URL.Query().Get("size"))
		offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
		if offset >= len(all) {
			_ = json.NewEncoder(w).Encode([]polecatMsg{})
			return
		}
		end := offset + size
		if end > len(all) {
			end = len(all)
		}
		_ = json.NewEncoder(w).Encode(all[offset:end])
	}))
	defer srv.Close()

	p := NewPolecatProvider(srv.URL, srv.Client())
	p.minGap = 0

	// Query a 5-minute window starting at message index 1800.
	startMs := base + 1800*30_000
	endMs := startMs + 5*60_000
	got, err := p.FetchRange(context.Background(), startMs, endMs)
	if err != nil {
		t.Fatalf("FetchRange error: %v", err)
	}
	// Inclusive [1800..1810] => 11 messages
	if len(got) != 11 {
		t.Fatalf("expected 11 messages, got %d", len(got))
	}
	if got[0].ID != 1801 || got[len(got)-1].ID != 1811 {
		t.Errorf("unexpected message IDs: first=%d last=%d", got[0].ID, got[len(got)-1].ID)
	}
	if reqCount > 10 {
		t.Errorf("expected binary search to minimize requests, made %d requests", reqCount)
	}
}

func TestPolecatProviderSearchUserMessages(t *testing.T) {
	base := time.Date(2026, 12, 7, 12, 0, 0, 0, time.UTC).UnixMilli()
	var gotPath string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.EscapedPath()
		// Polecat returns each page oldest-first while paging backwards from newest.
		_ = json.NewEncoder(w).Encode([]polecatMsg{
			{ID: 1, Date: base - 48*3600*1000, Nick: "Destiny", Flairs: "admin,moderator", Text: "ok hello old"},
			{ID: 2, Date: base - 10*60*1000, Nick: "Destiny", Flairs: "admin", Text: "ok hello near"},
			{ID: 3, Date: base + 2*60*1000, Nick: "Destiny", Flairs: "admin", Text: "ok hello closest"},
		})
	}))
	defer srv.Close()

	p := NewPolecatProvider(srv.URL, srv.Client())
	p.minGap = 0

	// Window [base - 24h, base + 24h] around base: ID 1 should be excluded, ID 3 should be first (closest to base).
	msgs, err := p.SearchUserMessages(context.Background(), "Destiny", "ok hello", base-24*3600*1000, base+24*3600*1000, base, 10)
	if err != nil {
		t.Fatalf("SearchUserMessages error: %v", err)
	}
	if gotPath != "/stalksearch/Destiny/ok%20hello" {
		t.Fatalf("unexpected request path: %q", gotPath)
	}
	if len(msgs) != 2 {
		t.Fatalf("expected 2 in-window messages, got %d: %+v", len(msgs), msgs)
	}
	if msgs[0].ID != 3 || msgs[1].ID != 2 {
		t.Fatalf("expected closest-first ordering [3, 2], got [%d, %d]", msgs[0].ID, msgs[1].ID)
	}
	if msgs[0].Flairs != "admin" {
		t.Fatalf("expected flairs %q, got %q", "admin", msgs[0].Flairs)
	}

	// Unbounded search (startMs=0, endMs=0, aroundMs=0) returns all 3 sorted newest-first.
	all, err := p.SearchUserMessages(context.Background(), "Destiny", "ok hello", 0, 0, 0, 10)
	if err != nil {
		t.Fatalf("unbounded SearchUserMessages error: %v", err)
	}
	if len(all) != 3 || all[0].ID != 3 || all[2].ID != 1 {
		t.Fatalf("expected newest-first [3,2,1], got %+v", all)
	}
}
