package chat

import (
	"context"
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
}

func (s *stubChatStore) HasCachedChatWindow(_ context.Context, windowKey string) (bool, error) {
	s.hasWindowCalls.Add(1)
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.cachedWindows[windowKey], nil
}

func (s *stubChatStore) SaveChatMessages(_ context.Context, windowKey string, _, _ int64, msgs []db.ChatMessage) error {
	s.saveCalls.Add(1)
	s.mu.Lock()
	defer s.mu.Unlock()
	if windowKey != "" {
		s.cachedWindows[windowKey] = true
	}
	s.savedMsgs = append(s.savedMsgs, msgs...)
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
