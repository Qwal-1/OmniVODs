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

func TestSaveChatMessagesPartwayThroughASecond(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	store, err := NewPostgresStore(ctx, dsn, 2)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()

	const (
		start = int64(910_000_000_000)
		last  = start + 5000 // newest upstream message, rounded down to the second
	)
	cleanup := func() {
		_, _ = store.pool.Exec(ctx, `DELETE FROM chat_messages WHERE timestamp_ms BETWEEN $1 AND $2`, start, start+60_000)
	}
	cleanup()
	defer cleanup()

	if err := store.InsertLiveChatMessages(ctx, []ChatMessage{
		{TimestampMs: start + 1200, Nick: "a", Text: "old"},
		{TimestampMs: last + 927, Nick: "a", Text: "both have this"},
		{TimestampMs: last + 950, Nick: "b", Text: "both have this"},
		{TimestampMs: last + 1300, Nick: "a", Text: "both have this"},
	}); err != nil {
		t.Fatal(err)
	}
	if err := store.SaveChatMessages(ctx, "", start, last, []ChatMessage{
		{ID: -9_100_000_001, TimestampMs: start + 1000, Nick: "a", Text: "old", Provider: "polecat"},
		{ID: -9_100_000_002, TimestampMs: last, Nick: "a", Text: "both have this", Provider: "polecat"},
	}); err != nil {
		t.Fatal(err)
	}

	got, err := store.GetChatMessages(ctx, start, start+60_000, 100, ChatCursor{})
	if err != nil {
		t.Fatal(err)
	}
	// The copy from the same second is gone. Another person's message and a later repeat stay.
	want := []int64{start + 1000, last, last + 950, last + 1300}
	if len(got) != len(want) {
		t.Fatalf("got %d messages, want %d: %+v", len(got), len(want), got)
	}
	for i, m := range got {
		if m.TimestampMs != want[i] {
			t.Fatalf("message %d at %d, want %d", i, m.TimestampMs, want[i])
		}
	}
}

func TestGetChatMessagesStartsAtRequestedTime(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	store, err := NewPostgresStore(ctx, dsn, 2)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()

	const start = int64(920_000_000_000)
	cleanup := func() {
		_, _ = store.pool.Exec(ctx, `DELETE FROM chat_messages WHERE timestamp_ms BETWEEN $1 AND $2`, start-60_000, start+60_000)
	}
	cleanup()
	defer cleanup()

	if err := store.SaveChatMessages(ctx, "", start-1000, start+2000, []ChatMessage{
		{ID: 9_200_000_001, TimestampMs: start - 1, Nick: "a", Text: "too early", Provider: "polecat"},
		{ID: -9_200_000_002, TimestampMs: start, Nick: "a", Text: "first", Provider: "polecat"},
		{ID: 9_200_000_003, TimestampMs: start, Nick: "a", Text: "second", Provider: "polecat"},
		{ID: -9_200_000_004, TimestampMs: start + 1000, Nick: "a", Text: "third", Provider: "polecat"},
	}); err != nil {
		t.Fatal(err)
	}

	// No cursor, and one from before the window, both begin exactly at the window's start.
	for _, after := range []ChatCursor{{}, {TimestampMs: start - 5000, ID: 1}} {
		got, err := store.GetChatMessages(ctx, start, start+1000, 10, after)
		if err != nil {
			t.Fatal(err)
		}
		if len(got) != 3 || got[0].Text != "first" || got[1].Text != "second" || got[2].Text != "third" {
			t.Fatalf("after %+v: got %+v", after, got)
		}
	}
	got, err := store.GetChatMessages(ctx, start, start+1000, 10, ChatCursor{TimestampMs: start, ID: -9_200_000_002})
	if err != nil || len(got) != 2 || got[0].Text != "second" {
		t.Fatalf("next page: got %+v, err %v", got, err)
	}
}

func TestLiveHeatmapStaysVisibleWhileChatIsRefilled(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	store, err := NewPostgresStore(ctx, dsn, 2)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()

	const block = int64(930_000_000_000) / LiveActivityMS * LiveActivityMS
	cleanup := func() {
		_, _ = store.pool.Exec(ctx, `DELETE FROM chat_messages WHERE timestamp_ms BETWEEN $1 AND $2`, block, block+LiveActivityMS)
		_, _ = store.pool.Exec(ctx, `DELETE FROM chat_activity_live WHERE hour_ms = $1`, block)
	}
	cleanup()
	defer cleanup()

	if _, err := store.pool.Exec(ctx, `INSERT INTO chat_activity_live(hour_ms,dataset,rules,payload,due) VALUES($1,'live',$2,'[]',NULL)`, block, ActivityRules); err != nil {
		t.Fatal(err)
	}
	if err := store.SaveChatMessages(ctx, "", block, block+2000, []ChatMessage{
		{ID: -9_300_000_001, TimestampMs: block + 1000, Nick: "a", Text: "refilled", Provider: "polecat"},
	}); err != nil {
		t.Fatal(err)
	}
	got, err := store.Activity(ctx, block, block+LiveActivityMS)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || string(got[0].Payload) != "[]" || !got[0].Pending {
		t.Fatalf("want the old block, queued for a rebuild, got %+v", got)
	}
}
