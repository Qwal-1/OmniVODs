package sync

import (
	"testing"
	"time"

	"github.com/Qwal-1/omnivods/internal/db"
)

func TestMatchKickVOD(t *testing.T) {
	sheetStart := time.Date(2026, 12, 2, 19, 15, 0, 0, time.UTC).UnixMilli()
	kickStart := time.Date(2026, 12, 2, 19, 20, 13, 0, time.UTC).UnixMilli()
	otherDay := time.Date(2026, 11, 20, 19, 20, 13, 0, time.UTC).UnixMilli()

	yt := db.VOD{
		ID:           "yt:abc123",
		Title:        "chillin' breh",
		Date:         "2026-12-02",
		SheetStartMs: &sheetStart,
	}

	candidates := []db.KickVOD{
		{UUID: "old-uuid", Title: "chillin' breh", StartMs: otherDay},
		{UUID: "match-uuid", Title: "chillin' breh", StartMs: kickStart},
	}

	got := MatchKickVOD(yt, candidates)
	if got == nil {
		t.Fatalf("expected match, got nil")
	}
	if got.UUID != "match-uuid" {
		t.Errorf("got uuid %s, want match-uuid", got.UUID)
	}
}
