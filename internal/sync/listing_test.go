package sync

import (
	"context"
	"fmt"
	"github.com/Qwal-1/omnivods/internal/config"
	"github.com/Qwal-1/omnivods/internal/db"
	"net/http"
	"testing"
)

func TestSplitStreamListingFallback(t *testing.T) {
	store := newSyncMemStore()
	const title = "FoFCon"
	const short = "hfURtf1QUvI"
	const long = "smfrws0j5Jw"
	store.kicks["first"] = db.KickVOD{UUID: "first", Title: title, StartMs: 1796917462000, DurationSec: 2479}
	store.kicks["restart"] = db.KickVOD{UUID: "restart", Title: title, StartMs: 1796920039000, DurationSec: 19298}
	listingCalls := 0
	syncer := NewSyncer(store, config.Config{YouTubeChannelID: "UCtest"})
	syncer.httpClient.Transport = roundTripFunc(func(r *http.Request) (*http.Response, error) {
		switch r.URL.Path {
		case "/feeds/videos.xml":
			entry := func(id string) string {
				return "<entry><yt:videoId>" + id + "</yt:videoId><title>2026-12-10 destiny FoFCon</title></entry>"
			}
			return httpResp(200, `<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015">`+entry(short)+entry(long)+"</feed>"), nil
		case "/watch":
			return httpResp(200, `var ytInitialPlayerResponse = {"playabilityStatus":{"status":"LOGIN_REQUIRED"}};`), nil
		case "/youtubei/v1/browse":
			listingCalls++
			row := func(id, duration string) string {
				return fmt.Sprintf(`{"lockupViewModel":{"contentId":"%s","metadata":{"lockupMetadataViewModel":{"title":{"content":"2026-12-10 destiny FoFCon"}}},"contentImage":{"thumbnailViewModel":{"overlays":[{"thumbnailBottomOverlayViewModel":{"badges":[{"thumbnailBadgeViewModel":{"text":"%s"}}]}}]}}}}`, id, duration)
			}
			return httpResp(200, "["+row(long, "5:21:39")+","+row(short, "41:20")+"]"), nil
		default:
			return nil, fmt.Errorf("unexpected request %s", r.URL)
		}
	})
	if _, err := syncer.RunTarget(context.Background(), "youtube"); err != nil {
		t.Fatal(err)
	}
	if listingCalls != 1 {
		t.Fatalf("listing fetched %d times", listingCalls)
	}
	for _, want := range []struct {
		id, kick string
		sec      int
	}{{short, "first", 2480}, {long, "restart", 19299}} {
		got := store.vods["yt:"+want.id]
		if got.DurationSource != db.DurationYouTubeListing || got.DurationSec != want.sec || got.KickVODID != want.kick {
			t.Errorf("%s: got source %d, seconds %d, kick %q", want.id, got.DurationSource, got.DurationSec, got.KickVODID)
		}
	}
}
