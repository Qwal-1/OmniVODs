package kick

import (
	"context"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestKickCacheDeduplicatesAndExpires(t *testing.T) {
	c := NewCache(nil)
	c.playbackTTL = 80 * time.Millisecond

	var calls atomic.Int32
	c.fetchPlayback = func(ctx context.Context, uuid string) (*PlaybackInfo, error) {
		calls.Add(1)
		time.Sleep(15 * time.Millisecond)
		return &PlaybackInfo{PlaybackURL: "https://example.com/" + uuid + ".m3u8"}, nil
	}

	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			info, err := c.GetPlaybackInfo(context.Background(), "uuid-1")
			if err != nil || info.PlaybackURL != "https://example.com/uuid-1.m3u8" {
				t.Errorf("unexpected result: info=%+v err=%v", info, err)
			}
		}()
	}
	wg.Wait()

	if got := calls.Load(); got != 1 {
		t.Fatalf("expected 1 upstream call for 8 concurrent viewers, got %d", got)
	}

	// Wait for TTL expiry and ensure it refetches.
	time.Sleep(100 * time.Millisecond)
	if _, err := c.GetPlaybackInfo(context.Background(), "uuid-1"); err != nil {
		t.Fatalf("post-expiry fetch failed: %v", err)
	}
	if got := calls.Load(); got != 2 {
		t.Fatalf("expected 2 upstream calls after expiry, got %d", got)
	}
}
