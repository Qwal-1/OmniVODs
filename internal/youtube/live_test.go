package youtube

import (
	"testing"
	"time"
)

func TestParseLiveStreamHTML(t *testing.T) {
	liveHTML := `<html><head>
		<link rel="canonical" href="https://www.youtube.com/watch?v=Y7ZsYPXlxpo">
		<meta name="title" content="The Arsenal of Liberalism &amp; Friends">
	</head><body>
		<script>var ytInitialPlayerResponse = {"microformat":{"playerMicroformatRenderer":{"liveBroadcastDetails":{"isLiveNow":true,"startTimestamp":"2026-12-09T15:40:32+00:00"}}}};</script>
	</body></html>`

	info := parseLiveStreamHTML(liveHTML)
	if info == nil {
		t.Fatalf("expected live stream info, got nil")
	}
	if info.VideoID != "Y7ZsYPXlxpo" {
		t.Fatalf("videoID = %q, want Y7ZsYPXlxpo", info.VideoID)
	}
	if info.Title != "The Arsenal of Liberalism & Friends" {
		t.Fatalf("title = %q", info.Title)
	}
	wantMs := time.Date(2026, 12, 9, 15, 40, 32, 0, time.UTC).UnixMilli()
	if info.StartMs == nil || *info.StartMs != wantMs {
		t.Fatalf("startMs = %v, want %d", info.StartMs, wantMs)
	}

	// Scheduled upcoming stream (isLiveNow:false) must return nil.
	scheduledHTML := `<html><head>
		<link rel="canonical" href="https://www.youtube.com/watch?v=Y7ZsYPXlxpo">
	</head><body>"isLiveNow":false</body></html>`
	if got := parseLiveStreamHTML(scheduledHTML); got != nil {
		t.Fatalf("expected nil for scheduled stream, got %+v", got)
	}

	// Offline channel page (no canonical watch URL) must return nil.
	offlineHTML := `<html><head>
		<link rel="canonical" href="https://www.youtube.com/channel/UC554eY5jNUfDq3yDOJYirOQ">
	</head><body>"isLiveNow":true</body></html>`
	if got := parseLiveStreamHTML(offlineHTML); got != nil {
		t.Fatalf("expected nil for offline channel page, got %+v", got)
	}
}
