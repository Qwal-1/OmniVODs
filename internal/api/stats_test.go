package api

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/Qwal-1/omnivods/internal/db"
)

func TestTrafficTrackerUniqueVODViewers(t *testing.T) {
	tr := NewTrafficTracker()

	// Same IP opening the same VOD multiple times should queue only 1 pair.
	tr.Record("1.2.3.4", "/api/vods/yt:abc123", "")
	tr.Record("1.2.3.4", "/api/vods/yt:abc123", "")
	tr.Record("1.2.3.4", "/api/vods/yt:abc123", "refresh=1")

	// Different IP opening the same VOD should queue a second pair.
	tr.Record("5.6.7.8", "/api/vods/yt:abc123", "")

	// Refresh-only request from a third IP should not queue a VOD view.
	tr.Record("9.9.9.9", "/api/vods/yt:abc123", "refresh=1")

	// Progress update and frontpage chapter preview should not queue a VOD view.
	tr.Record("10.0.0.1", "/api/vods/yt:abc123/progress", "")
	tr.Record("10.0.0.2", "/api/vods/yt:abc123/chapters", "")

	delta := tr.takeDelta()
	if len(delta.VODViewers) != 2 {
		t.Fatalf("expected 2 unique VODViewer pairs, got %d: %+v", len(delta.VODViewers), delta.VODViewers)
	}

	// Re-opening after flush from the same IP should still be skipped by in-memory cache.
	tr.Record("1.2.3.4", "/api/vods/yt:abc123", "")
	delta2 := tr.takeDelta()
	if len(delta2.VODViewers) != 0 {
		t.Fatalf("expected 0 VODViewer pairs on repeat open, got %d", len(delta2.VODViewers))
	}
}

type failingFlushStore struct {
	*memStore
	fail bool
	got  []db.TrafficDelta
}

func (f *failingFlushStore) FlushTrafficDelta(ctx context.Context, d db.TrafficDelta) error {
	if f.fail {
		return errors.New("transient db error")
	}
	f.got = append(f.got, d)
	return nil
}

func TestTrafficTrackerRestoreDeltaOnFlushError(t *testing.T) {
	tr := NewTrafficTracker()
	tr.Record("1.2.3.4", "/api/vods/yt:xyz", "")

	store := &failingFlushStore{memStore: newMemStore(), fail: true}
	if err := tr.FlushToStore(context.Background(), store); err == nil {
		t.Fatalf("expected flush error")
	}

	store.fail = false
	if err := tr.FlushToStore(context.Background(), store); err != nil {
		t.Fatalf("unexpected retry flush error: %v", err)
	}
	if len(store.got) != 1 || len(store.got[0].VODViewers) != 1 {
		t.Fatalf("expected restored VODViewer pair on retry, got %+v", store.got)
	}
}

func TestTrafficMiddlewareIgnoresOptionsAndHead(t *testing.T) {
	s := &Server{traffic: NewTrafficTracker()}
	h := s.trafficMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))

	for _, method := range []string{http.MethodOptions, http.MethodHead} {
		req := httptest.NewRequest(method, "/api/vods/yt:abc123", nil)
		req.RemoteAddr = "1.2.3.4:12345"
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
	}

	delta := s.traffic.takeDelta()
	if len(delta.VODViewers) != 0 || delta.TotalRequests != 0 {
		t.Fatalf("expected OPTIONS/HEAD to be ignored, got views=%d reqs=%d", len(delta.VODViewers), delta.TotalRequests)
	}

	req := httptest.NewRequest(http.MethodGet, "/api/vods/yt:abc123", nil)
	req.RemoteAddr = "1.2.3.4:12345"
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)

	delta = s.traffic.takeDelta()
	if len(delta.VODViewers) != 1 || delta.TotalRequests != 1 {
		t.Fatalf("expected GET to be recorded once, got views=%d reqs=%d", len(delta.VODViewers), delta.TotalRequests)
	}
}
