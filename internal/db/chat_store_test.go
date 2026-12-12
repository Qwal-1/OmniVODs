package db

import (
	"context"
	"os"
	"testing"
)

func TestSaveAndGetChatMessagesPostgres(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}

	ctx := context.Background()
	store, err := NewPostgresStore(ctx, dsn, 4)
	if err != nil {
		t.Fatalf("connect postgres: %v", err)
	}
	defer store.Close()

	const (
		windowKey = "__test_be4_unnest_window__"
		baseID    = int64(-9_000_000_000)
		baseTs    = int64(900_000_000_000) // 1998-07-09, well outside real DGG logs
		totalMsgs = 4500                   // exceeds 4000-row UNNEST chunkSize
	)

	cleanup := func() {
		_, _ = store.pool.Exec(ctx, `DELETE FROM chat_messages WHERE id <= $1 AND id > $2`, baseID, baseID-totalMsgs-100)
		_, _ = store.pool.Exec(ctx, `DELETE FROM chat_cache_windows WHERE window_key = $1`, windowKey)
	}
	cleanup()
	defer cleanup()

	msgs := make([]ChatMessage, totalMsgs)
	for i := 0; i < totalMsgs; i++ {
		msgs[i] = ChatMessage{
			ID:          baseID - int64(i),
			TimestampMs: baseTs + int64(i/5)*1000, // 5 messages per timestamp to exercise (timestamp_ms, id) tie-breaking
			Nick:        "tester",
			Flairs:      "subscriber",
			Text:        "hello",
			Provider:    "polecat",
		}
	}

	endTs := baseTs + int64((totalMsgs-1)/5)*1000
	if err := store.SaveChatMessages(ctx, windowKey, baseTs, endTs, msgs); err != nil {
		t.Fatalf("SaveChatMessages initial: %v", err)
	}
	// Re-inserting overlapping messages should succeed via ON CONFLICT (id) DO NOTHING.
	if err := store.SaveChatMessages(ctx, windowKey, baseTs, endTs, msgs[:100]); err != nil {
		t.Fatalf("SaveChatMessages duplicate: %v", err)
	}

	cached, err := store.HasCachedChatWindow(ctx, windowKey)
	if err != nil || !cached {
		t.Fatalf("expected window %q to be cached, got cached=%v err=%v", windowKey, cached, err)
	}

	var got []ChatMessage
	var cursor ChatCursor
	for {
		page, err := store.GetChatMessages(ctx, baseTs, endTs, 1000, cursor)
		if err != nil {
			t.Fatalf("GetChatMessages: %v", err)
		}
		if len(page) == 0 {
			break
		}
		got = append(got, page...)
		last := page[len(page)-1]
		cursor = ChatCursor{TimestampMs: last.TimestampMs, ID: last.ID}
		if len(page) < 1000 {
			break
		}
	}

	if len(got) != totalMsgs {
		t.Fatalf("expected %d messages, got %d", totalMsgs, len(got))
	}
	for i := 1; i < len(got); i++ {
		prev, cur := got[i-1], got[i]
		if cur.TimestampMs < prev.TimestampMs || (cur.TimestampMs == prev.TimestampMs && cur.ID <= prev.ID) {
			t.Fatalf("out of (timestamp_ms, id) order at %d: prev=(%d,%d) cur=(%d,%d)", i, prev.TimestampMs, prev.ID, cur.TimestampMs, cur.ID)
		}
	}
}
