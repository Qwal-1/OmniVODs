package chat

import (
	"context"
	"fmt"
	"hash/fnv"
	"math"
	"sync"
	"time"

	"github.com/Qwal-1/omnivods/internal/db"
)

const (
	cacheBucketMs           = int64(60 * time.Minute / time.Millisecond)
	liveBucketRefreshWindow = 30 * time.Second
	bucketLockStripes       = 128
)

// Service coordinates cached PostgreSQL reads with the plug-and-play Provider.
type Service struct {
	store    db.Store
	provider Provider

	bucketLocks   [bucketLockStripes]sync.Mutex
	recentMu      sync.Mutex
	recentFetched map[string]time.Time
}

func NewService(store db.Store, provider Provider) *Service {
	return &Service{
		store:         store,
		provider:      provider,
		recentFetched: make(map[string]time.Time),
	}
}

func (s *Service) GetMessages(ctx context.Context, startMs, endMs int64, limit int, after db.ChatCursor) ([]db.ChatMessage, error) {
	if endMs < startMs {
		return []db.ChatMessage{}, nil
	}
	// Cap single request span to 60 minutes to prevent abuse.
	const maxSpanMs = int64(60 * time.Minute / time.Millisecond)
	if endMs-startMs > maxSpanMs {
		endMs = startMs + maxSpanMs
	}

	// Continuations read the rows cached by the first page, including for live buckets.
	if after.TimestampMs != 0 {
		return s.store.GetChatMessages(ctx, startMs, endMs, limit, after)
	}

	firstBucket := (startMs / cacheBucketMs) * cacheBucketMs
	lastBucket := (endMs / cacheBucketMs) * cacheBucketMs

	for b := firstBucket; b <= lastBucket; {
		bEnd := b + cacheBucketMs - 1
		if b > math.MaxInt64-(cacheBucketMs-1) {
			bEnd = math.MaxInt64
		}
		if err := s.ensureBucketCached(ctx, b, bEnd); err != nil {
			return nil, err
		}
		if b > lastBucket-cacheBucketMs {
			break
		}
		b += cacheBucketMs
	}

	return s.store.GetChatMessages(ctx, startMs, endMs, limit, after)
}

func (s *Service) SearchMessages(ctx context.Context, startMs, endMs int64, query, nick string, aroundMs int64, fetchMissing bool, limit int) ([]db.ChatMessage, error) {
	if endMs < startMs {
		return []db.ChatMessage{}, nil
	}
	if fetchMissing {
		// Cap live-fetching during search to at most 2 hours to stay gentle on upstream logs.
		const maxFetchSpanMs = int64(2 * time.Hour / time.Millisecond)
		fStart, fEnd := startMs, endMs
		if fEnd-fStart > maxFetchSpanMs {
			mid := aroundMs
			if mid < fStart || mid > fEnd {
				mid = (fStart + fEnd) / 2
			}
			fStart = mid - maxFetchSpanMs/2
			fEnd = mid + maxFetchSpanMs/2
		}
		firstBucket := (fStart / cacheBucketMs) * cacheBucketMs
		lastBucket := (fEnd / cacheBucketMs) * cacheBucketMs
		for b := firstBucket; b <= lastBucket; {
			bEnd := b + cacheBucketMs - 1
			if b > math.MaxInt64-(cacheBucketMs-1) {
				bEnd = math.MaxInt64
			}
			if err := s.ensureBucketCached(ctx, b, bEnd); err != nil {
				return nil, err
			}
			if b > lastBucket-cacheBucketMs {
				break
			}
			b += cacheBucketMs
		}
	}
	return s.store.SearchChatMessages(ctx, startMs, endMs, query, nick, aroundMs, limit)
}

func (s *Service) SearchUserMessages(ctx context.Context, nick, query string, startMs, endMs, aroundMs int64, limit int) ([]db.ChatMessage, error) {
	sp, ok := s.provider.(SearchProvider)
	if !ok {
		return nil, nil
	}
	return sp.SearchUserMessages(ctx, nick, query, startMs, endMs, aroundMs, limit)
}

func (s *Service) ensureBucketCached(ctx context.Context, bStart, bEnd int64) error {
	key := fmt.Sprintf("%s:1h:%d", s.provider.Name(), bStart)

	cached, err := s.store.HasCachedChatWindow(ctx, key)
	if err != nil {
		return err
	}
	if cached {
		return nil
	}

	mu := s.bucketLock(key)
	mu.Lock()
	defer mu.Unlock()

	// Re-check after acquiring per-bucket lock.
	cached, err = s.store.HasCachedChatWindow(ctx, key)
	if err != nil {
		return err
	}
	if cached {
		return nil
	}

	isRecent := bEnd > time.Now().UTC().Add(-2*time.Minute).UnixMilli()
	if isRecent && s.wasRecentlyFetched(key) {
		return nil
	}

	msgs, err := s.provider.FetchRange(ctx, bStart, bEnd)
	if err != nil {
		return err
	}

	// For recent/in-progress buckets, persist messages into PostgreSQL so replay and
	// search return them immediately, but pass an empty windowKey so the bucket stays
	// eligible for refresh once more messages arrive (throttled by liveBucketRefreshWindow).
	if isRecent {
		if err := s.store.SaveChatMessages(ctx, "", bStart, bEnd, msgs); err != nil {
			return err
		}
		s.markRecentlyFetched(key)
		return nil
	}

	s.clearRecentlyFetched(key)
	return s.store.SaveChatMessages(ctx, key, bStart, bEnd, msgs)
}

func (s *Service) wasRecentlyFetched(key string) bool {
	s.recentMu.Lock()
	defer s.recentMu.Unlock()
	ts, ok := s.recentFetched[key]
	return ok && time.Since(ts) < liveBucketRefreshWindow
}

func (s *Service) markRecentlyFetched(key string) {
	s.recentMu.Lock()
	defer s.recentMu.Unlock()
	now := time.Now()
	s.recentFetched[key] = now
	if len(s.recentFetched) > 256 {
		for k, ts := range s.recentFetched {
			if now.Sub(ts) >= liveBucketRefreshWindow {
				delete(s.recentFetched, k)
			}
		}
	}
}

func (s *Service) clearRecentlyFetched(key string) {
	s.recentMu.Lock()
	defer s.recentMu.Unlock()
	delete(s.recentFetched, key)
}

func (s *Service) bucketLock(key string) *sync.Mutex {
	h := fnv.New32a()
	_, _ = h.Write([]byte(key))
	return &s.bucketLocks[h.Sum32()%bucketLockStripes]
}
