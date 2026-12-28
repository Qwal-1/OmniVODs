package chat

import (
	"context"
	"fmt"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Qwal-1/omnivods/internal/db"
)

type stubChatStore struct {
	db.Store
	mu              sync.Mutex
	hasWindowCalls  atomic.Int32
	saveCalls       atomic.Int32
	cachedWindows   map[string]bool
	savedMsgs       []db.ChatMessage
	lastSaveEnd     int64
}

func (s *stubChatStore) HasCachedChatWindow(_ context.Context, windowKey string) (bool, error) {
	s.hasWindowCalls.Add(1)
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.cachedWindows[windowKey], nil
}

func (s *stubChatStore) SaveChatMessages(_ context.Context, windowKey string, _, endMs int64, msgs []db.ChatMessage) error {
	s.saveCalls.Add(1)
	s.mu.Lock()
	defer s.mu.Unlock()
	s.lastSaveEnd = endMs
	if windowKey != "" {
		s.cachedWindows[windowKey] = true
	}
	s.savedMsgs = append(s.savedMsgs, msgs...)
	return nil
}

func (s *stubChatStore) InsertLiveChatMessages(_ context.Context, msgs []db.ChatMessage) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.savedMsgs = append(s.savedMsgs, msgs...)
	return nil
}

func (s *stubChatStore) MarkChatWindowComplete(_ context.Context, windowKey string, _, _ int64, _ int) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if windowKey != "" {
		s.cachedWindows[windowKey] = true
	}
	return nil
}

func (s *stubChatStore) GetChatMessages(_ context.Context, _, _ int64, _ int, _ db.ChatCursor) ([]db.ChatMessage, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]db.ChatMessage, len(s.savedMsgs))
	copy(out, s.savedMsgs)
	return out, nil
}

type stubChatProvider struct {
	fetchCalls atomic.Int32
	delay      time.Duration
}

func (p *stubChatProvider) Name() string { return "stub" }

func (p *stubChatProvider) FetchRange(_ context.Context, startMs, _ int64) ([]db.ChatMessage, error) {
	p.fetchCalls.Add(1)
	if p.delay > 0 {
		time.Sleep(p.delay)
	}
	return []db.ChatMessage{
		{ID: 1, TimestampMs: startMs + 1000, Nick: "alice", Text: "hello"},
	}, nil
}

func TestServiceSingleflightAndCompletedBucketCache(t *testing.T) {
	st := &stubChatStore{cachedWindows: map[string]bool{}}
	prov := &stubChatProvider{delay: 40 * time.Millisecond}
	svc := NewService(st, prov)

	// Historical 1-hour bucket well in the past.
	bStart := time.Date(2026, 1, 10, 14, 0, 0, 0, time.UTC).UnixMilli()
	bEnd := bStart + 5*60*1000 - 1

	const concurrency = 10
	var wg sync.WaitGroup
	errs := make(chan error, concurrency)
	for i := 0; i < concurrency; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			msgs, err := svc.GetMessages(context.Background(), bStart, bEnd, 500, db.ChatCursor{})
			if err != nil {
				errs <- err
				return
			}
			if len(msgs) != 1 {
				errs <- context.DeadlineExceeded
			}
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Fatalf("concurrent GetMessages failed: %v", err)
	}

	if got := prov.fetchCalls.Load(); got != 1 {
		t.Fatalf("expected 1 upstream FetchRange via singleflight, got %d", got)
	}
	if got := st.saveCalls.Load(); got != 1 {
		t.Fatalf("expected 1 SaveChatMessages call, got %d", got)
	}

	// Subsequent reads for the same historical bucket should hit the in-memory completed
	// bucket cache and avoid querying HasCachedChatWindow in Postgres.
	beforeChecks := st.hasWindowCalls.Load()
	for i := 0; i < 5; i++ {
		if _, err := svc.GetMessages(context.Background(), bStart, bEnd, 500, db.ChatCursor{}); err != nil {
			t.Fatalf("follow-up GetMessages failed: %v", err)
		}
	}
	if after := st.hasWindowCalls.Load(); after != beforeChecks {
		t.Fatalf("expected 0 additional HasCachedChatWindow DB calls, got %d", after-beforeChecks)
	}
}

func TestServiceSkipsPolecatWhenSelfArchivedOrLiveCovered(t *testing.T) {
	bStart := time.Date(2026, 12, 16, 10, 0, 0, 0, time.UTC).UnixMilli()
	bEnd := bStart + cacheBucketMs - 1

	// Case 1: Sealed dgg:1h window in DB skips upstream provider completely.
	st := &stubChatStore{
		cachedWindows: map[string]bool{
			fmt.Sprintf("dgg:1h:%d", bStart): true,
		},
		savedMsgs: []db.ChatMessage{
			{ID: -9000000000000000, TimestampMs: bStart + 500, Nick: "Qwal", Text: "archived", Provider: "dgg"},
		},
	}
	prov := &stubChatProvider{}
	svc := NewService(st, prov)

	msgs, err := svc.GetMessages(context.Background(), bStart, bEnd, 500, db.ChatCursor{})
	if err != nil {
		t.Fatalf("GetMessages failed: %v", err)
	}
	if len(msgs) != 1 || msgs[0].ID != -9000000000000000 {
		t.Fatalf("unexpected msgs: %+v", msgs)
	}
	if got := prov.fetchCalls.Load(); got != 0 {
		t.Fatalf("expected 0 Polecat calls for self-archived hour, got %d", got)
	}

	// Case 2: Live coverage callback skips upstream provider for in-progress hour.
	liveStart := time.Now().UTC().Truncate(time.Hour).UnixMilli()
	liveEnd := liveStart + cacheBucketMs - 1
	st2 := &stubChatStore{
		cachedWindows: map[string]bool{},
		savedMsgs: []db.ChatMessage{
			{ID: -8999999999999999, TimestampMs: liveStart + 1000, Nick: "LiveUser", Text: "live", Provider: "dgg"},
		},
	}
	prov2 := &stubChatProvider{}
	svc2 := NewService(st2, prov2)
	svc2.SetLiveCoverage(func(start, _ int64) bool { return start == liveStart })

	msgs2, err := svc2.GetMessages(context.Background(), liveStart, liveEnd, 500, db.ChatCursor{})
	if err != nil {
		t.Fatalf("live GetMessages failed: %v", err)
	}
	if len(msgs2) != 1 || msgs2[0].Nick != "LiveUser" {
		t.Fatalf("unexpected live msgs: %+v", msgs2)
	}
	if got := prov2.fetchCalls.Load(); got != 0 {
		t.Fatalf("expected 0 Polecat calls when live-covered, got %d", got)
	}
}

func TestServiceKeepsLiveMessagesUpstreamDoesNotHaveYet(t *testing.T) {
	bStart := time.Now().UTC().Truncate(time.Hour).UnixMilli()
	bEnd := bStart + cacheBucketMs - 1
	st := &stubChatStore{cachedWindows: map[string]bool{}}
	prov := &stubChatProvider{}
	svc := NewService(st, prov)
	// The archive reconnected during this hour, so it only covers what came after that.
	connectedSince := bStart + 5000
	svc.SetLiveCoverage(func(start, _ int64) bool { return connectedSince <= start })

	read := func() {
		t.Helper()
		if _, err := svc.GetMessages(context.Background(), bStart, bEnd, 500, db.ChatCursor{}); err != nil {
			t.Fatal(err)
		}
	}
	read()
	// The stub's newest upstream message is one second into the hour.
	if st.lastSaveEnd != bStart+1000 {
		t.Fatalf("save replaced messages up to %d, want %d", st.lastSaveEnd, bStart+1000)
	}

	// Upstream has not reached the reconnect yet, so it is asked again.
	svc.clearRecentlyFetched(fmt.Sprintf("stub:1h:%d", bStart))
	read()
	if got := prov.fetchCalls.Load(); got != 2 {
		t.Fatalf("fetched upstream %d times, want 2", got)
	}

	// Once it has, the live archive covers the rest of the hour.
	connectedSince = bStart + 500
	svc.clearRecentlyFetched(fmt.Sprintf("stub:1h:%d", bStart))
	read()
	if got := prov.fetchCalls.Load(); got != 2 {
		t.Fatalf("fetched upstream %d times after it caught up, want 2", got)
	}
}
