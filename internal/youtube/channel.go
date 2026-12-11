package youtube

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/Qwal-1/omnivods/internal/db"
)

const (
	innerTubeBrowseURL = "https://www.youtube.com/youtubei/v1/browse?prettyPrint=false"
	maxChannelPages    = 100
)

type innerTubeBrowseReq struct {
	Context      innerTubeContext `json:"context"`
	BrowseID     string           `json:"browseId,omitempty"`
	Continuation string           `json:"continuation,omitempty"`
}

type innerTubeContext struct {
	Client innerTubeClient `json:"client"`
}

type innerTubeClient struct {
	ClientName    string `json:"clientName"`
	ClientVersion string `json:"clientVersion"`
}

// FetchAllChannelVideos paginates through a YouTube channel's full uploads playlist
// using YouTube's public InnerTube browse API (no API key required).
// onPage, if non-nil, is called after each page with (pageNum, totalVideosSoFar).
func FetchAllChannelVideos(ctx context.Context, client *http.Client, channelID string, onPage func(page, total int)) ([]db.VOD, error) {
	return fetchChannelVideos(ctx, client, channelID, maxChannelPages, onPage)
}

// FetchRecentChannelVideos reads a single uploads page for the regular sync.
func FetchRecentChannelVideos(ctx context.Context, client *http.Client, channelID string) ([]db.VOD, error) {
	return fetchChannelVideos(ctx, client, channelID, 1, nil)
}

func fetchChannelVideos(ctx context.Context, client *http.Client, channelID string, pages int, onPage func(int, int)) ([]db.VOD, error) {
	channelID = strings.TrimSpace(channelID)
	if channelID == "" {
		return nil, fmt.Errorf("channelID is required")
	}
	if client == nil {
		client = &http.Client{Timeout: 30 * time.Second}
	}

	// Every YouTube channel UC... has an automatic Uploads playlist UU...,
	// accessed in InnerTube browse as VLUU...
	browseID := channelID
	if strings.HasPrefix(channelID, "UC") {
		browseID = "VLUU" + channelID[2:]
	} else if strings.HasPrefix(channelID, "UU") {
		browseID = "VL" + channelID
	}

	reqCtx := innerTubeContext{
		Client: innerTubeClient{
			ClientName:    "WEB",
			ClientVersion: "2.20250101.00.00",
		},
	}

	seen := make(map[string]struct{}, 256)
	var out []db.VOD
	continuation := ""

	for page := 1; page <= pages; page++ {
		if ctx.Err() != nil {
			return out, ctx.Err()
		}

		payload := innerTubeBrowseReq{Context: reqCtx}
		if continuation == "" {
			payload.BrowseID = browseID
		} else {
			payload.Continuation = continuation
		}

		body, err := doInnerTubeBrowse(ctx, client, payload)
		if err != nil {
			if len(out) > 0 {
				return out, fmt.Errorf("page %d: %w", page, err)
			}
			return nil, err
		}

		var root any
		if err := json.Unmarshal(body, &root); err != nil {
			return out, fmt.Errorf("decode innertube page %d: %w", page, err)
		}

		var pageVideos []rawChannelVideo
		collectChannelVideos(root, &pageVideos)
		for _, rv := range pageVideos {
			if rv.VideoID == "" {
				continue
			}
			if _, dup := seen[rv.VideoID]; dup {
				continue
			}
			seen[rv.VideoID] = struct{}{}
			if vod, ok := buildOmniVOD(rv.VideoID, rv.Title, rv.DurationSec); ok {
				out = append(out, vod)
			}
		}

		if onPage != nil {
			onPage(page, len(out))
		}

		nextTok := findContinuationToken(root)
		if page == pages || nextTok == "" || nextTok == continuation || len(pageVideos) == 0 {
			break
		}
		continuation = nextTok

		// Polite pacing between pages.
		select {
		case <-ctx.Done():
			return out, ctx.Err()
		case <-time.After(150 * time.Millisecond):
		}
	}

	return out, nil
}

func doInnerTubeBrowse(ctx context.Context, client *http.Client, payload innerTubeBrowseReq) ([]byte, error) {
	rawReq, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, innerTubeBrowseURL, bytes.NewReader(rawReq))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
	req.Header.Set("Accept-Language", "en-US,en;q=0.9")

	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("innertube browse request: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("innertube browse returned status %d", resp.StatusCode)
	}
	return io.ReadAll(io.LimitReader(resp.Body, 8*1024*1024))
}

type rawChannelVideo struct {
	VideoID     string
	Title       string
	DurationSec int
}

func collectChannelVideos(node any, out *[]rawChannelVideo) {
	switch v := node.(type) {
	case map[string]any:
		// Modern YouTube WEB format: lockupViewModel
		if lv, ok := v["lockupViewModel"].(map[string]any); ok {
			vid, _ := lv["contentId"].(string)
			vid = strings.TrimSpace(vid)
			if vid != "" {
				title := extractLockupTitle(lv)
				dur := extractLockupDuration(lv)
				*out = append(*out, rawChannelVideo{
					VideoID:     vid,
					Title:       title,
					DurationSec: dur,
				})
			}
			return
		}
		// Legacy / playlist format: playlistVideoRenderer
		if pv, ok := v["playlistVideoRenderer"].(map[string]any); ok {
			vid, _ := pv["videoId"].(string)
			vid = strings.TrimSpace(vid)
			if vid != "" {
				title := extractRunsText(pv["title"])
				dur := 0
				if ls, ok := pv["lengthSeconds"].(string); ok {
					dur, _ = strconv.Atoi(strings.TrimSpace(ls))
				}
				if dur == 0 {
					if lt, ok := pv["lengthText"].(map[string]any); ok {
						if st, ok := lt["simpleText"].(string); ok {
							dur = parseDurationText(st)
						}
					}
				}
				*out = append(*out, rawChannelVideo{
					VideoID:     vid,
					Title:       title,
					DurationSec: dur,
				})
			}
			return
		}
		for _, child := range v {
			collectChannelVideos(child, out)
		}
	case []any:
		for _, child := range v {
			collectChannelVideos(child, out)
		}
	}
}

func extractLockupTitle(lv map[string]any) string {
	meta, _ := lv["metadata"].(map[string]any)
	lvm, _ := meta["lockupMetadataViewModel"].(map[string]any)
	titleObj, _ := lvm["title"].(map[string]any)
	content, _ := titleObj["content"].(string)
	return strings.TrimSpace(content)
}

func extractLockupDuration(lv map[string]any) int {
	ci, _ := lv["contentImage"].(map[string]any)
	tvm, _ := ci["thumbnailViewModel"].(map[string]any)
	overlays, _ := tvm["overlays"].([]any)
	for _, ov := range overlays {
		ovMap, _ := ov.(map[string]any)
		bottom, _ := ovMap["thumbnailBottomOverlayViewModel"].(map[string]any)
		badges, _ := bottom["badges"].([]any)
		for _, b := range badges {
			bMap, _ := b.(map[string]any)
			tb, _ := bMap["thumbnailBadgeViewModel"].(map[string]any)
			if txt, ok := tb["text"].(string); ok {
				if sec := parseDurationText(txt); sec > 0 {
					return sec
				}
			}
		}
	}
	return 0
}

func extractRunsText(node any) string {
	m, _ := node.(map[string]any)
	if st, ok := m["simpleText"].(string); ok && st != "" {
		return strings.TrimSpace(st)
	}
	runs, _ := m["runs"].([]any)
	var b strings.Builder
	for _, r := range runs {
		rm, _ := r.(map[string]any)
		if t, ok := rm["text"].(string); ok {
			b.WriteString(t)
		}
	}
	return strings.TrimSpace(b.String())
}

func findContinuationToken(node any) string {
	switch v := node.(type) {
	case map[string]any:
		if cc, ok := v["continuationCommand"].(map[string]any); ok {
			if tok, ok := cc["token"].(string); ok && tok != "" {
				return tok
			}
		}
		for _, child := range v {
			if tok := findContinuationToken(child); tok != "" {
				return tok
			}
		}
	case []any:
		for _, child := range v {
			if tok := findContinuationToken(child); tok != "" {
				return tok
			}
		}
	}
	return ""
}

// parseDurationText parses YouTube duration badges such as "6:58:01" or "45:12".
func parseDurationText(s string) int {
	s = strings.TrimSpace(s)
	if s == "" {
		return 0
	}
	parts := strings.Split(s, ":")
	if len(parts) < 2 || len(parts) > 3 {
		return 0
	}
	nums := make([]int, len(parts))
	for i, p := range parts {
		n, err := strconv.Atoi(strings.TrimSpace(p))
		if err != nil || n < 0 {
			return 0
		}
		nums[i] = n
	}
	if len(nums) == 3 {
		return nums[0]*3600 + nums[1]*60 + nums[2]
	}
	return nums[0]*60 + nums[1]
}

func buildOmniVOD(videoID, rawTitle string, durationSec int) (db.VOD, bool) {
	rawTitle = strings.TrimSpace(rawTitle)
	m := omniTitleRe.FindStringSubmatch(rawTitle)
	if len(m) != 3 {
		return db.VOD{}, false
	}
	date := m[1]
	title := strings.TrimSpace(m[2])
	if title == "" {
		title = fmt.Sprintf("Destiny VOD (%s)", date)
	}

	return db.VOD{
		ID:             "yt:" + videoID,
		Source:         "youtube",
		ExternalID:     videoID,
		Title:          title,
		Date:           date,
		DurationSec:    durationSec,
		ThumbnailURL:   fmt.Sprintf("https://i.ytimg.com/vi/%s/hqdefault.jpg", videoID),
		FromYouTubeRSS: true,
	}, true
}
