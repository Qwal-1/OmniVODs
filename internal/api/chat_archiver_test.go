package api

import (
	"context"
	"fmt"
	"testing"
	"time"
)

func TestParseDggMsgFrame(t *testing.T) {
	now := time.Date(2026, 12, 16, 19, 10, 0, 0, time.UTC)

	msg, ok := parseDggMsgFrame(`{"nick":"Destiny","features":["flair13","admin"],"timestamp":1797448200123,"data":"hello chat"}`, now)
	if !ok {
		t.Fatalf("expected valid MSG frame to parse")
	}
	if msg.Nick != "Destiny" || msg.Flairs != "flair13,admin" || msg.TimestampMs != 1797448200123 || msg.Text != "hello chat" || msg.Provider != "dgg" {
		t.Fatalf("unexpected parsed msg: %+v", msg)
	}

	// Missing timestamp falls back to now
	msg2, ok := parseDggMsgFrame(`{"nick":"Qwal","features":[],"data":"hi"}`, now)
	if !ok || msg2.TimestampMs != now.UnixMilli() || msg2.Flairs != "" {
		t.Fatalf("unexpected fallback msg: ok=%v msg=%+v", ok, msg2)
	}

	// Empty nick rejected
	if _, ok := parseDggMsgFrame(`{"nick":"","data":"hi"}`, now); ok {
		t.Fatalf("expected empty nick to be rejected")
	}
}

func TestLiveChatArchiverCoverageAndSealing(t *testing.T) {
	store := newMemStore()
	arch := newLiveChatArchiver(store)

	// Start at 19:30:00 UTC (mid-hour)
	cur := time.Date(2026, 12, 16, 19, 30, 0, 0, time.UTC)
	arch.now = func() time.Time { return cur }

	hour19 := time.Date(2026, 12, 16, 19, 0, 0, 0, time.UTC).UnixMilli()
	hour20 := time.Date(2026, 12, 16, 20, 0, 0, 0, time.UTC).UnixMilli()
	hour21 := time.Date(2026, 12, 16, 21, 0, 0, 0, time.UTC).UnixMilli()

	// Before connect, nothing is covered.
	if arch.CoversLiveBucket(hour19, hour19+chatArchiverHourMs-1) {
		t.Fatalf("expected disconnected archiver not to cover hour19")
	}

	arch.OnConnected()

	// Connected at 19:30:00 -> hour19 is NOT fully covered (started mid-hour).
	if arch.CoversLiveBucket(hour19, hour19+chatArchiverHourMs-1) {
		t.Fatalf("expected partial hour19 not to be covered")
	}

	// Advance to 20:05:00 -> hour20 IS covered; hour19 should NOT be sealed.
	cur = time.Date(2026, 12, 16, 20, 5, 0, 0, time.UTC)
	arch.OnMessage(fmt.Sprintf(`{"nick":"UserA","features":["subscriber"],"timestamp":%d,"data":"first in 20h"}`, cur.UnixMilli()))
	if !arch.CoversLiveBucket(hour20, hour20+chatArchiverHourMs-1) {
		t.Fatalf("expected continuously connected hour20 to be covered")
	}
	if len(store.msgs) != 1 {
		t.Fatalf("expected CoversLiveBucket to flush buffered message, got %d", len(store.msgs))
	}
	arch.maybeSealCompletedHour(context.Background())
	if store.cached[fmt.Sprintf("dgg:1h:%d", hour19)] {
		t.Fatalf("expected partial hour19 NOT to be sealed")
	}

	// Advance to 21:00:15 (past 10s grace period) -> hour20 SHOULD be sealed!
	cur = time.Date(2026, 12, 16, 21, 0, 15, 0, time.UTC)
	arch.maybeSealCompletedHour(context.Background())
	if !store.cached[fmt.Sprintf("dgg:1h:%d", hour20)] {
		t.Fatalf("expected completed hour20 to be sealed")
	}

	// Disconnect briefly at 21:10:00 and reconnect at 21:10:02 -> hour21 must NOT be covered or sealed.
	cur = time.Date(2026, 12, 16, 21, 10, 0, 0, time.UTC)
	arch.OnDisconnected()
	cur = time.Date(2026, 12, 16, 21, 10, 2, 0, time.UTC)
	arch.OnConnected()
	if arch.CoversLiveBucket(hour21, hour21+chatArchiverHourMs-1) {
		t.Fatalf("expected disconnected hour21 not to be covered")
	}
	cur = time.Date(2026, 12, 16, 22, 0, 15, 0, time.UTC)
	arch.maybeSealCompletedHour(context.Background())
	if store.cached[fmt.Sprintf("dgg:1h:%d", hour21)] {
		t.Fatalf("expected hour21 with disconnect NOT to be sealed")
	}
}

func TestLiveActivityRequiresFullBlock(t *testing.T) {
	start := time.Date(2026, 12, 16, 10, 5, 0, 0, time.UTC)
	now := start.Add(5*time.Minute + 9*time.Second)
	a := newLiveChatArchiver(nil)
	a.now = func() time.Time { return now }
	a.connected = true
	a.connectedSinceMs = start.UnixMilli()
	var queued []int64
	a.queueLive = func(_ context.Context, h int64) error { queued = append(queued, h); return nil }
	a.maybeQueueLiveBlock(context.Background())
	now = now.Add(time.Second)
	a.connectedSinceMs++
	a.maybeQueueLiveBlock(context.Background())
	if len(queued) != 0 {
		t.Fatal("premature live job")
	}
	a.connectedSinceMs--
	a.maybeQueueLiveBlock(context.Background())
	a.maybeQueueLiveBlock(context.Background())
	if len(queued) != 1 || queued[0] != start.UnixMilli() {
		t.Fatal(queued)
	}
}
