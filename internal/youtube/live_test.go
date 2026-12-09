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

func TestParseInnerTubePlayerLive(t *testing.T) {
	liveJSON := []byte(`{
		"videoDetails": {"videoId": "Y7ZsYPXlxpo", "title": "Live Stream Title", "isLive": true},
		"microformat": {"playerMicroformatRenderer": {"liveBroadcastDetails": {"isLiveNow": true, "startTimestamp": "2026-12-09T15:40:32+00:00"}}}
	}`)
	info := parseInnerTubePlayerLive(liveJSON, "Y7ZsYPXlxpo", "Fallback")
	if info == nil || info.VideoID != "Y7ZsYPXlxpo" || info.Title != "Live Stream Title" || info.StartMs == nil {
		t.Fatalf("unexpected live info: %+v", info)
	}

	vodJSON := []byte(`{
		"videoDetails": {"videoId": "FAkysQx4p8A", "title": "Regular Upload", "isLive": false},
		"microformat": {"playerMicroformatRenderer": {"liveBroadcastDetails": {"isLiveNow": false}}}
	}`)
	if got := parseInnerTubePlayerLive(vodJSON, "FAkysQx4p8A", ""); got != nil {
		t.Fatalf("expected nil for non-live video, got %+v", got)
	}
}

func TestParseInnerTubeBrowseLive(t *testing.T) {
	browseJSON := []byte(`{
		"contents": {
			"twoColumnBrowseResultsRenderer": {
				"tabs": [{
					"tabRenderer": {
						"content": {
							"richGridRenderer": {
								"contents": [{
									"richItemRenderer": {
										"content": {
											"lockupViewModel": {
												"contentId": "Y7ZsYPXlxpo",
												"metadata": {
													"lockupMetadataViewModel": {
														"title": {"content": "The Arsenal of Liberalism: Livestream at FoFCon 2026"}
													}
												},
												"contentImage": {
													"thumbnailViewModel": {
														"overlays": [{
															"thumbnailBottomOverlayViewModel": {
																"badges": [{
																	"thumbnailBadgeViewModel": {
																		"text": "LIVE",
																		"badgeStyle": "THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE"
																	}
																}]
															}
														}]
													}
												}
											}
										}
									}
								}]
							}
						}
					}
				}]
			}
		}
	}`)
	info := parseInnerTubeBrowseLive(browseJSON)
	if info == nil || info.VideoID != "Y7ZsYPXlxpo" || info.Title != "The Arsenal of Liberalism: Livestream at FoFCon 2026" {
		t.Fatalf("unexpected browse live info: %+v", info)
	}

	offlineJSON := []byte(`{"contents":{"richItemRenderer":{"content":{"lockupViewModel":{"contentId":"FAkysQx4p8A","contentImage":{"thumbnailViewModel":{"overlays":[{"thumbnailBottomOverlayViewModel":{"badges":[{"thumbnailBadgeViewModel":{"text":"4:12:00","badgeStyle":"THUMBNAIL_OVERLAY_BADGE_STYLE_DEFAULT"}}]}}]}}}}}}}`)
	if got := parseInnerTubeBrowseLive(offlineJSON); got != nil {
		t.Fatalf("expected nil when no LIVE badge, got %+v", got)
	}
}
