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
