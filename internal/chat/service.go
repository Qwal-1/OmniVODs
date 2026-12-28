package chat

import (
	"context"
	"errors"
	"fmt"
	"math"
	"sync"
	"time"

	"golang.org/x/sync/singleflight"

	"github.com/Qwal-1/omnivods/internal/db"
)

var errMissingDay = errors.New("archive day unavailable")

const (
	cacheBucketMs           = int64(60 * time.Minute / time.Millisecond)
	liveBucketRefreshWindow = 30 * time.Second
	completedBucketCacheTTL = 30 * time.Minute
	completedBucketMaxKeys  = 4096
)

// Service coordinates cached PostgreSQL reads with the plug-and-play Provider.
type Service struct {
	store        db.Store
	provider     Provider
	liveCoverage func(bStart, bEnd int64) bool

	bucketSF         singleflight.Group
	completedMu      sync.RWMutex
	completedBuckets map[string]time.Time
	recentMu         sync.Mutex
	recentFetched    map[string]time.Time
	// The last bucket that was fetched while still filling up, and its newest upstream message.
	healedBucket int64
	healedUntil  int64
}

func NewService(store db.Store, provider Provider) *Service {
	return &Service{
		store:            store,
		provider:         provider,
		completedBuckets: make(map[string]time.Time),
		recentFetched:    make(map[string]time.Time),
	}
}

// SetLiveCoverage registers a callback that reports whether a live self-archiver
// has continuous coverage for [bStart, bEnd] in PostgreSQL (skipping upstream fallback).
func (s *Service) SetLiveCoverage(fn func(bStart, bEnd int64) bool) {
	s.liveCoverage = fn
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
		if err := s.ensureBucketCached(ctx, b, bEnd); err != nil && !errors.Is(err, errMissingDay) {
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
			if err := s.ensureBucketCached(ctx, b, bEnd); err != nil && !errors.Is(err, errMissingDay) {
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
	dggKey := fmt.Sprintf("dgg:1h:%d", bStart)

	if s.isCompletedInMemory(key) {
		return nil
	}

	if s.liveCoverage != nil && s.liveCoverage(bStart, bEnd) {
		return nil
	}

	isRecent := bEnd > time.Now().UTC().Add(-2*time.Minute).UnixMilli()
	// After a restart or reconnect the live archive misses the start of the hour. Once upstream
	// has filled that in, the archive has everything newer and upstream isn't needed again.
	if isRecent && s.liveCoverage != nil {
		if until := s.recentlyHealedUntil(bStart); until > 0 && s.liveCoverage(until, bEnd) {
			return nil
		}
	}
	if isRecent && s.wasRecentlyFetched(key) {
		return nil
	}

	ch := s.bucketSF.DoChan(key, func() (any, error) {
		if s.isCompletedInMemory(key) {
			return nil, nil
		}

		fetchCtx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
		defer cancel()

		if archived, err := s.store.HasCachedChatWindow(fetchCtx, dggKey); err != nil {
			return nil, err
		} else if archived {
			s.markCompletedInMemory(key)
			return nil, nil
		}

		cached, err := s.store.HasCachedChatWindow(fetchCtx, key)
		if err != nil {
			return nil, err
		}
		if cached {
			s.markCompletedInMemory(key)
			return nil, nil
		}

		isRecentNow := bEnd > time.Now().UTC().Add(-2*time.Minute).UnixMilli()
		if isRecentNow && s.wasRecentlyFetched(key) {
			return nil, nil
		}

		missingKey := fmt.Sprintf("missing:%d", bStart/(24*cacheBucketMs))
		if s.wasRecentlyFetched(missingKey) {
			return nil, errMissingDay
		}
		msgs, err := s.provider.FetchRange(fetchCtx, bStart, bEnd)
		if errors.Is(err, errMissingDay) {
			s.markRecentlyFetched(missingKey)
		}
		if err != nil {
			return nil, err
		}

		// For recent/in-progress buckets, persist messages into PostgreSQL so replay and
		// search return them immediately, but pass an empty windowKey so the bucket stays
		// eligible for refresh once more messages arrive (throttled by liveBucketRefreshWindow).
		if isRecentNow {
			// Upstream trails the live archive. Saving replaces archived messages in the range, so
			// stop at the newest upstream message to keep the ones only the archive has so far.
			saveEnd := bEnd
			if len(msgs) > 0 {
				saveEnd = bStart
				for _, m := range msgs {
					saveEnd = max(saveEnd, m.TimestampMs)
				}
			}
			if err := s.store.SaveChatMessages(fetchCtx, "", bStart, saveEnd, msgs); err != nil {
				return nil, err
			}
			if len(msgs) > 0 {
				s.markHealed(bStart, saveEnd)
			}
			s.markRecentlyFetched(key)
			return nil, nil
		}

		s.clearRecentlyFetched(key)
		if err := s.store.SaveChatMessages(fetchCtx, key, bStart, bEnd, msgs); err != nil {
			return nil, err
		}
		s.markCompletedInMemory(key)
		return nil, nil
	})

	select {
	case <-ctx.Done():
		return ctx.Err()
	case res := <-ch:
		return res.Err
	}
}

func (s *Service) isCompletedInMemory(key string) bool {
	s.completedMu.RLock()
	exp, ok := s.completedBuckets[key]
	s.completedMu.RUnlock()
	return ok && time.Now().Before(exp)
}

func (s *Service) markCompletedInMemory(key string) {
	now := time.Now()
	s.completedMu.Lock()
	if s.completedBuckets == nil {
		s.completedBuckets = make(map[string]time.Time)
	}
	if len(s.completedBuckets) >= completedBucketMaxKeys {
		for k, exp := range s.completedBuckets {
			if !now.Before(exp) {
				delete(s.completedBuckets, k)
			}
		}
		if len(s.completedBuckets) >= completedBucketMaxKeys {
			clear(s.completedBuckets)
		}
	}
	s.completedBuckets[key] = now.Add(completedBucketCacheTTL)
	s.completedMu.Unlock()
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

func (s *Service) markHealed(bStart, untilMs int64) {
	s.recentMu.Lock()
	defer s.recentMu.Unlock()
	s.healedBucket, s.healedUntil = bStart, untilMs
}

func (s *Service) recentlyHealedUntil(bStart int64) int64 {
	s.recentMu.Lock()
	defer s.recentMu.Unlock()
	if s.healedBucket != bStart {
		return 0
	}
	return s.healedUntil
}

func (s *Service) clearRecentlyFetched(key string) {
	s.recentMu.Lock()
	defer s.recentMu.Unlock()
	delete(s.recentFetched, key)
}
