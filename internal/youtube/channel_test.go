package youtube

import (
	"encoding/json"
	"testing"
)

func TestCollectChannelVideosLockupAndLegacy(t *testing.T) {
	raw := `{
		"contents": {
			"items": [
				{
					"lockupViewModel": {
						"contentId": "SwpVKIXdQDo",
						"metadata": {
							"lockupMetadataViewModel": {
								"title": {"content": "2026-12-05 destiny bing chilling!"}
							}
						},
						"contentImage": {
							"thumbnailViewModel": {
								"overlays": [
									{
										"thumbnailBottomOverlayViewModel": {
											"badges": [
												{"thumbnailBadgeViewModel": {"text": "6:58:01"}}
											]
										}
									}
								]
							}
						}
					}
				},
				{
					"playlistVideoRenderer": {
						"videoId": "W49u4gamxD8",
						"title": {"runs": [{"text": "2026-12-04 destiny Supreme Court"}]},
						"lengthSeconds": "3665"
					}
				},
				{
					"continuationItemViewModel": {
						"continuationEndpoint": {
							"continuationCommand": {"token": "NEXT_PAGE_TOKEN_123"}
						}
					}
				}
			]
		}
	}`

	var root any
	if err := json.Unmarshal([]byte(raw), &root); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}

	var videos []rawChannelVideo
	collectChannelVideos(root, &videos)
	if len(videos) != 2 {
		t.Fatalf("expected 2 videos, got %d", len(videos))
	}

	if videos[0].VideoID != "SwpVKIXdQDo" || videos[0].DurationSec != 6*3600+58*60+1 {
		t.Fatalf("unexpected lockup video: %+v", videos[0])
	}
	if videos[1].VideoID != "W49u4gamxD8" || videos[1].DurationSec != 3665 {
		t.Fatalf("unexpected legacy video: %+v", videos[1])
	}

	tok := findContinuationToken(root)
	if tok != "NEXT_PAGE_TOKEN_123" {
		t.Fatalf("expected token NEXT_PAGE_TOKEN_123, got %q", tok)
	}

	vod, ok := buildOmniVOD(videos[0].VideoID, videos[0].Title, videos[0].DurationSec)
	if !ok || vod.ID != "yt:SwpVKIXdQDo" || vod.Date != "2026-12-05" || vod.Title != "bing chilling!" || !vod.FromYouTubeRSS {
		t.Fatalf("unexpected built vod: ok=%v vod=%+v", ok, vod)
	}

	// Non-Destiny uploads and undated uploads must be filtered out.
	if _, ok := buildOmniVOD("NxCjfZSzGSU", "2026-08-29 dariusirl Day 3 SNARKTEMBER", 34351); ok {
		t.Fatalf("expected non-Destiny upload to be skipped")
	}
	if _, ok := buildOmniVOD("9RnxMtueIv0", "2018 Dec 28 Destiny setting up desk", 7242); ok {
		t.Fatalf("expected undated/non-ISO upload to be skipped")
	}
}

func TestParseDurationText(t *testing.T) {
	cases := map[string]int{
		"6:58:01": 6*3600 + 58*60 + 1,
		"45:12":   45*60 + 12,
		"0:09":    9,
		"LIVE":    0,
		"":        0,
	}
	for in, want := range cases {
		if got := parseDurationText(in); got != want {
			t.Errorf("parseDurationText(%q) = %d, want %d", in, got, want)
		}
	}
}
