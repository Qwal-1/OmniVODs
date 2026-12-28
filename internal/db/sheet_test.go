package db

import (
	"context"
	"os"
	"testing"
)

func TestClearSheetChapters(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	store, err := NewPostgresStore(ctx, dsn, 4)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()

	add := func(id string, upload bool) {
		t.Helper()
		t.Cleanup(func() { _ = store.DeleteVOD(ctx, id) })
		v := VOD{ID: id, Source: "youtube", ExternalID: id, Title: "Test", Date: "2000-01-01", SheetID: "s", SheetGID: "1", SheetRow: 5, FromYouTubeRSS: upload}
		if err := store.UpsertVODWithChapters(ctx, v, []Chapter{{Topic: "a"}, {StartSec: 5, Topic: "b"}}); err != nil {
			t.Fatal(err)
		}
	}
	add("yt:__clear_live__", false)
	add("yt:__clear_upload__", true)

	for _, tc := range []struct {
		id, gid string
		want    int
	}{
		{"yt:__clear_live__", "2", 2}, // now filled from another tab
		{"yt:__clear_upload__", "1", 2},
		{"yt:__clear_live__", "1", 0},
	} {
		if err := store.ClearSheetChapters(ctx, tc.id, "s", tc.gid); err != nil {
			t.Fatal(err)
		}
		d, err := store.GetVODDetail(ctx, tc.id, "")
		if err != nil {
			t.Fatal(err)
		}
		if len(d.Chapters) != tc.want || (d.SheetID == "") != (tc.want == 0) {
			t.Fatalf("%s gid %s: %d chapters, sheet %q", tc.id, tc.gid, len(d.Chapters), d.SheetID)
		}
	}
}
