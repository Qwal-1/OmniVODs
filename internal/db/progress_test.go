package db

import (
	"context"
	"os"
	"testing"
	"time"
)

func TestKickProgressMovesToLinkedYouTubeVOD(t *testing.T) {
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
		kickUUID = "__test_kick_progress__"
		kickID   = "kick:" + kickUUID
		ytID     = "yt:__test_kick_progress__"
	)
	users := []string{"__test_progress_new__", "__test_progress_older__", "__test_progress_newer__"}
	cleanup := func() {
		_, _ = store.pool.Exec(ctx, `DELETE FROM vods WHERE id IN ($1, $2)`, kickID, ytID)
		_, _ = store.pool.Exec(ctx, `DELETE FROM users WHERE id = ANY($1)`, users)
	}
	cleanup()
	defer cleanup()

	for _, u := range users {
		if _, err := store.pool.Exec(ctx, `INSERT INTO users (id, display_name) VALUES ($1, $1)`, u); err != nil {
			t.Fatalf("insert user: %v", err)
		}
	}
	kick := VOD{ID: kickID, Source: "kick", ExternalID: kickUUID, KickVODID: kickUUID, Title: "Stream", Date: "1999-01-02"}
	yt := VOD{ID: ytID, Source: "youtube", ExternalID: "__test_kick_progress__", Title: "Stream", Date: "1999-01-02"}
	for _, v := range []VOD{kick, yt} {
		if err := store.UpsertVODWithChapters(ctx, v, nil); err != nil {
			t.Fatal(err)
		}
	}
	at := time.Now().Add(-time.Hour)
	set := func(user, vod string, sec int, when time.Time) {
		t.Helper()
		if _, err := store.pool.Exec(ctx, `INSERT INTO user_vod_progress (user_id, vod_id, watched_sec, last_watched_at) VALUES ($1,$2,$3,$4)`, user, vod, sec, when); err != nil {
			t.Fatal(err)
		}
	}
	set(users[0], kickID, 600, at)
	set(users[1], kickID, 600, at)
	set(users[1], ytID, 100, at.Add(-time.Minute))
	set(users[2], kickID, 600, at)
	set(users[2], ytID, 100, at.Add(time.Minute))

	watched := func(user, vod string) int {
		t.Helper()
		sec := -1
		_ = store.pool.QueryRow(ctx, `SELECT watched_sec FROM user_vod_progress WHERE user_id=$1 AND vod_id=$2`, user, vod).Scan(&sec)
		return sec
	}
	yt.KickVODID = kickUUID
	if err := store.UpsertVODWithChapters(ctx, yt, nil); err != nil {
		t.Fatal(err)
	}
	for i, want := range []int{600, 600, 100} {
		if got := watched(users[i], ytID); got != want {
			t.Errorf("%s: youtube progress = %d, want %d", users[i], got, want)
		}
		if got := watched(users[i], kickID); got != -1 {
			t.Errorf("%s: kick progress left behind: %d", users[i], got)
		}
	}

	// Clearing progress must survive the next sync.
	if err := store.DeleteUserVODProgress(ctx, users[0], ytID); err != nil {
		t.Fatal(err)
	}
	if err := store.UpdateVODKickMatch(ctx, ytID, kickUUID, nil, 1, ""); err != nil {
		t.Fatal(err)
	}
	if got := watched(users[0], ytID); got != -1 {
		t.Errorf("cleared progress came back as %d", got)
	}
}
