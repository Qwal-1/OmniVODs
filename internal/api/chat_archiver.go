package api

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"time"

	"github.com/Qwal-1/omnivods/internal/db"
)

const (
	chatArchiverHourMs        = int64(time.Hour / time.Millisecond)
	chatArchiverFlushInterval = 3 * time.Second
	chatArchiverFlushBatch    = 200
	chatArchiverMaxBuffer     = 5000
	chatArchiverSealGraceMs   = int64(10 * time.Second / time.Millisecond)
	chatArchiverConnectMargin = int64(2 * time.Second / time.Millisecond)
)

type dggRawMsgFrame struct {
	Nick      string   `json:"nick"`
	Features  []string `json:"features"`
	Timestamp int64    `json:"timestamp"`
	Data      string   `json:"data"`
}

func parseDggMsgFrame(rawJSON string, now time.Time) (db.ChatMessage, bool) {
	var f dggRawMsgFrame
	if err := json.Unmarshal([]byte(rawJSON), &f); err != nil {
		return db.ChatMessage{}, false
	}
	nick := strings.TrimSpace(f.Nick)
	if nick == "" {
		return db.ChatMessage{}, false
	}
	ts := f.Timestamp
	if ts <= 0 {
		ts = now.UnixMilli()
	}
	return db.ChatMessage{
		TimestampMs: ts,
		Nick:        nick,
		Flairs:      strings.Join(f.Features, ","),
		Text:        f.Data,
		Provider:    "dgg",
	}, true
}

// liveChatArchiver buffers live DGG MSG frames from the shared WebSocket,
// batch-inserts them into PostgreSQL, and seals completed 1-hour windows
// whenever the WebSocket stayed continuously connected across the full hour.
type liveChatArchiver struct {
	store db.Store
	now   func() time.Time

	mu               sync.Mutex
	flushMu          sync.Mutex
	buf              []db.ChatMessage
	connected        bool
	connectedSinceMs int64
	lastSealedBucket int64
	lastLiveBlock    int64
	queueLive        func(context.Context, int64) error
	bucketCounts     map[int64]int

	flushCh chan struct{}
}

func newLiveChatArchiver(store db.Store) *liveChatArchiver {
	return &liveChatArchiver{
		store:        store,
		now:          func() time.Time { return time.Now().UTC() },
		bucketCounts: make(map[int64]int),
		flushCh:      make(chan struct{}, 1),
	}
}

func (a *liveChatArchiver) Start(ctx context.Context) {
	if ctx == nil || a.store == nil {
		return
	}
	go a.run(ctx)
}

func (a *liveChatArchiver) OnConnected() {
	nowMs := a.now().UnixMilli()
	a.mu.Lock()
	a.connected = true
	a.connectedSinceMs = nowMs + chatArchiverConnectMargin
	a.mu.Unlock()
}

func (a *liveChatArchiver) OnDisconnected() {
	a.mu.Lock()
	a.connected = false
	a.connectedSinceMs = 0
	a.mu.Unlock()
}

func (a *liveChatArchiver) OnMessage(rawJSON string) {
	msg, ok := parseDggMsgFrame(rawJSON, a.now())
	if !ok {
		return
	}
	a.mu.Lock()
	if len(a.buf) >= chatArchiverMaxBuffer {
		// Buffer overflow (DB down): drop oldest and break continuity so Polecat heals this hour.
		a.buf = a.buf[len(a.buf)/2:]
		a.connectedSinceMs = a.now().UnixMilli() + chatArchiverConnectMargin
	}
	a.buf = append(a.buf, msg)
	shouldFlush := len(a.buf) >= chatArchiverFlushBatch
	a.mu.Unlock()

	if shouldFlush {
		select {
		case a.flushCh <- struct{}{}:
		default:
		}
	}
}

// CoversLiveBucket reports whether the archiver has been continuously connected
// since at or before bStart (so PostgreSQL already has complete live coverage
// for this hour without needing to query Polecat).
func (a *liveChatArchiver) CoversLiveBucket(bStart, bEnd int64) bool {
	nowMs := a.now().UnixMilli()
	a.mu.Lock()
	covered := a.connected && a.connectedSinceMs > 0 && a.connectedSinceMs <= bStart && bStart <= nowMs
	a.mu.Unlock()
	if !covered {
		return false
	}
	// Flush any buffered messages synchronously so live replay is immediately up to date.
	flushCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if err := a.flushOnce(flushCtx); err != nil {
		return false
	}
	return true
}

func (a *liveChatArchiver) run(ctx context.Context) {
	ticker := time.NewTicker(chatArchiverFlushInterval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			flushCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			_ = a.flushOnce(flushCtx)
			cancel()
			return
		case <-a.flushCh:
			flushCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
			_ = a.flushOnce(flushCtx)
			cancel()
		case <-ticker.C:
			tickCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
			if err := a.flushOnce(tickCtx); err == nil {
				a.maybeSealCompletedHour(tickCtx)
				a.maybeQueueLiveBlock(tickCtx)
			}
			cancel()
		}
	}
}

func (a *liveChatArchiver) flushOnce(ctx context.Context) error {
	a.flushMu.Lock()
	defer a.flushMu.Unlock()

	a.mu.Lock()
	if len(a.buf) == 0 {
		a.mu.Unlock()
		return nil
	}
	batch := a.buf
	a.buf = nil
	a.mu.Unlock()

	if err := a.store.InsertLiveChatMessages(ctx, batch); err != nil {
		slog.Warn("live chat archive flush failed", "count", len(batch), "err", err)
		a.mu.Lock()
		// Break continuity so Polecat heals this hour on read.
		if a.connected {
			a.connectedSinceMs = a.now().UnixMilli() + chatArchiverConnectMargin
		}
		a.mu.Unlock()
		return err
	}

	a.mu.Lock()
	for _, m := range batch {
		bStart := (m.TimestampMs / chatArchiverHourMs) * chatArchiverHourMs
		a.bucketCounts[bStart]++
	}
	a.mu.Unlock()
	return nil
}

// Called only by the flush loop. Leave partial or disconnected blocks blank.
func (a *liveChatArchiver) maybeQueueLiveBlock(ctx context.Context) {
	if a.queueLive == nil {
		return
	}
	start := (a.now().UnixMilli()-chatArchiverSealGraceMs)/db.LiveActivityMS*db.LiveActivityMS - db.LiveActivityMS
	if start <= a.lastLiveBlock {
		return
	}
	a.mu.Lock()
	ready := a.connected && a.connectedSinceMs > 0 && a.connectedSinceMs <= start && len(a.buf) == 0
	a.mu.Unlock()
	if !ready {
		return
	}
	if err := a.queueLive(ctx, start); err != nil {
		slog.Warn("queue live activity failed", "start", start, "err", err)
		return
	}
	a.lastLiveBlock = start
}

func (a *liveChatArchiver) maybeSealCompletedHour(ctx context.Context) {
	nowMs := a.now().UnixMilli()
	prevBucket := ((nowMs / chatArchiverHourMs) - 1) * chatArchiverHourMs
	if prevBucket <= 0 || nowMs < prevBucket+chatArchiverHourMs+chatArchiverSealGraceMs {
		return
	}

	a.mu.Lock()
	canSeal := a.connected &&
		a.connectedSinceMs > 0 &&
		a.connectedSinceMs <= prevBucket &&
		prevBucket > a.lastSealedBucket &&
		len(a.buf) == 0
	count := a.bucketCounts[prevBucket]
	a.mu.Unlock()

	if !canSeal {
		return
	}

	key := fmt.Sprintf("dgg:1h:%d", prevBucket)
	if err := a.store.MarkChatWindowComplete(ctx, key, prevBucket, prevBucket+chatArchiverHourMs-1, count); err != nil {
		slog.Warn("seal self-archived dgg chat hour failed", "window", key, "err", err)
		return
	}

	a.mu.Lock()
	a.lastSealedBucket = prevBucket
	// Prune old bucket counts older than 2 hours
	cutoff := prevBucket - chatArchiverHourMs
	for k := range a.bucketCounts {
		if k < cutoff {
			delete(a.bucketCounts, k)
		}
	}
	a.mu.Unlock()

	slog.Info("sealed self-archived dgg chat hour", "window", key, "messages", count)
}
