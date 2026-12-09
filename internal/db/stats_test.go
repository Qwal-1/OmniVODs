package db

import (
	"context"
	"os"
	"testing"
)

func TestUniqueVODViewsAndMergePostgres(t *testing.T) {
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
		testDay   = "1999-01-01"
		kickUUID  = "__test_kick_uuid_unique_views__"
		kickID    = "kick:" + kickUUID
		liveYTID  = "yt:__test_live_unique_views__"
		omniYTID  = "yt:__test_omni_unique_views__"
		missingID = "yt:__test_missing_unique_views__"
	)

	cleanup := func() {
		_, _ = store.pool.Exec(ctx, `DELETE FROM vods WHERE id IN ($1, $2, $3)`, kickID, liveYTID, omniYTID)
		_, _ = store.pool.Exec(ctx, `DELETE FROM daily_stats WHERE day = $1`, testDay)
	}
	cleanup()
	defer cleanup()

	getViews := func(vodID string) int64 {
		t.Helper()
		var v int64
		_ = store.pool.QueryRow(ctx, `SELECT views FROM vod_stats WHERE vod_id = $1`, vodID).Scan(&v)
		return v
	}
	getDailyViews := func() int {
		t.Helper()
		var v int
		_ = store.pool.QueryRow(ctx, `SELECT vod_views FROM daily_stats WHERE day = $1`, testDay).Scan(&v)
		return v
	}

	// 1. Standalone Kick VOD gets viewed by IP 1 and IP 2.
	if err := store.UpsertVODWithChapters(ctx, VOD{
		ID:         kickID,
		Source:     "kick",
		ExternalID: kickUUID,
		KickVODID:  kickUUID,
		Title:      "Test Kick Stream",
		Date:       testDay,
	}, nil); err != nil {
		t.Fatalf("upsert kick vod: %v", err)
	}

	if err := store.FlushTrafficDelta(ctx, TrafficDelta{
		Day: testDay,
		VODViewers: []VODViewer{
			{VODID: kickID, IPHash: 101},
			{VODID: kickID, IPHash: 102},
		},
	}); err != nil {
		t.Fatalf("flush 1: %v", err)
	}
	if got := getViews(kickID); got != 2 {
		t.Fatalf("kick views = %d, want 2", got)
	}
	if got := getDailyViews(); got != 2 {
		t.Fatalf("daily views = %d, want 2", got)
	}

	// 2. Repeat view from IP 1 after "restart" + nonexistent VOD -> 0 new views.
	if err := store.FlushTrafficDelta(ctx, TrafficDelta{
		Day: testDay,
		VODViewers: []VODViewer{
			{VODID: kickID, IPHash: 101},
			{VODID: missingID, IPHash: 999},
		},
	}); err != nil {
		t.Fatalf("flush 2: %v", err)
	}
	if got := getViews(kickID); got != 2 {
		t.Fatalf("kick views after repeat = %d, want 2", got)
	}
	if got := getDailyViews(); got != 2 {
		t.Fatalf("daily views after repeat/missing = %d, want 2", got)
	}

	// 3. Live YouTube VOD linked to Kick -> Kick's 2 viewers migrate to live YT VOD, Kick stats cleared.
	if err := store.UpsertVODWithChapters(ctx, VOD{
		ID:         liveYTID,
		Source:     "youtube",
		ExternalID: "__test_live_unique_views__",
		KickVODID:  kickUUID,
		Title:      "Test Live YT",
		Date:       testDay,
	}, nil); err != nil {
		t.Fatalf("upsert live yt vod: %v", err)
	}
	if got := getViews(liveYTID); got != 2 {
		t.Fatalf("live yt views after kick link = %d, want 2", got)
	}
	if got := getViews(kickID); got != 0 {
		t.Fatalf("standalone kick views after link = %d, want 0", got)
	}

	// 4. Dual-source dedup: IP 2 opens live YT (already seen via Kick), IP 1 opens Kick (already seen), IP 3 opens live YT (new).
	if err := store.FlushTrafficDelta(ctx, TrafficDelta{
		Day: testDay,
		VODViewers: []VODViewer{
			{VODID: liveYTID, IPHash: 102},
			{VODID: kickID, IPHash: 101},
			{VODID: liveYTID, IPHash: 103},
		},
	}); err != nil {
		t.Fatalf("flush 3: %v", err)
	}
	if got := getViews(liveYTID); got != 3 {
		t.Fatalf("live yt views = %d, want 3", got)
	}
	if got := getDailyViews(); got != 3 {
		t.Fatalf("daily views = %d, want 3", got)
	}

	// 5. OmniBased upload appears, gets viewed by IP 3 (overlap) and IP 4 (new), then handover merges live -> omni.
	if err := store.UpsertVODWithChapters(ctx, VOD{
		ID:             omniYTID,
		Source:         "youtube",
		ExternalID:     "__test_omni_unique_views__",
		KickVODID:      kickUUID,
		Title:          "Test OmniBased",
		Date:           testDay,
		FromYouTubeRSS: true,
	}, nil); err != nil {
		t.Fatalf("upsert omni yt vod: %v", err)
	}
	if err := store.FlushTrafficDelta(ctx, TrafficDelta{
		Day: testDay,
		VODViewers: []VODViewer{
			{VODID: omniYTID, IPHash: 103},
			{VODID: omniYTID, IPHash: 104},
		},
	}); err != nil {
		t.Fatalf("flush 4: %v", err)
	}
	if err := store.MergeVODInto(ctx, liveYTID, omniYTID); err != nil {
		t.Fatalf("merge live -> omni: %v", err)
	}

	// Union of {101, 102, 103} and {103, 104} = 4 unique viewers!
	if got := getViews(omniYTID); got != 4 {
		t.Fatalf("omni yt views after handover = %d, want 4", got)
	}
	if got := getViews(liveYTID); got != 0 {
		t.Fatalf("superseded live yt views = %d, want 0", got)
	}

	adminStats, err := store.GetAdminStats(ctx)
	if err != nil {
		t.Fatalf("GetAdminStats: %v", err)
	}
	if len(adminStats.StorageBreakdown) == 0 {
		t.Fatalf("expected non-empty StorageBreakdown")
	}
	var sumBytes int64
	for _, cat := range adminStats.StorageBreakdown {
		sumBytes += cat.TotalBytes
	}
	if sumBytes < adminStats.DBSizeBytes {
		t.Fatalf("sum of storage breakdown (%d) < dbSizeBytes (%d)", sumBytes, adminStats.DBSizeBytes)
	}
}

func TestBuildStorageBreakdown(t *testing.T) {
	tables := []StorageTableStat{
		{Name: "chat_messages", Rows: 10000, TotalBytes: 5_000_000, TableBytes: 3_500_000, IndexBytes: 1_500_000},
		{Name: "chat_cache_windows", Rows: 40, TotalBytes: 32_768, TableBytes: 16_384, IndexBytes: 16_384},
		{Name: "chapters", Rows: 500, TotalBytes: 600_000, TableBytes: 200_000, IndexBytes: 400_000},
		{Name: "users", Rows: 120, TotalBytes: 98_304, TableBytes: 49_152, IndexBytes: 49_152},
		{Name: "sessions", Rows: 80, TotalBytes: 65_536, TableBytes: 32_768, IndexBytes: 32_768},
		{Name: "site_meta", Rows: 2, TotalBytes: 16_384, TableBytes: 8_192, IndexBytes: 8_192},
	}

	// dbSizeBytes is larger than sum of public tables -> overhead goes into "other"
	got := buildStorageBreakdown(tables, 7_000_000)
	if len(got) != 4 {
		t.Fatalf("len(categories) = %d, want 4", len(got))
	}
	if got[0].Key != "chat" || got[0].TotalBytes != 5_032_768 || got[0].Rows != 10040 || len(got[0].Tables) != 2 {
		t.Fatalf("unexpected top category: %+v", got[0])
	}
	if got[1].Key != "other" {
		t.Fatalf("expected 'other' (with overhead) second, got %+v", got[1])
	}
	var sum int64
	for _, c := range got {
		sum += c.TotalBytes
	}
	if sum != 7_000_000 {
		t.Fatalf("sum = %d, want 7000000", sum)
	}
}
