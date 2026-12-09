package youtube

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"html"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
)

type LiveStreamInfo struct {
	VideoID      string
	Title        string
	StartMs      *int64
	ThumbnailURL string
}

const (
	destinyMainChannelID = "UC554eY5jNUfDq3yDOJYirOQ"
	streamsTabParams     = "EgdzdHJlYW1z8gYECgJ6AA%3D%3D"
	innerTubePlayerURL   = "https://www.youtube.com/youtubei/v1/player?prettyPrint=false"
	ytConsentCookie      = "SOCS=CAESHAgBEhJnd3NfMjAyMzA4MTAtMF9SQzIaAmVuIAEaBgiAo_CmBg; CONSENT=YES+cb"
)

var (
	canonicalWatchRe = regexp.MustCompile(`<link\s+rel="canonical"\s+href="https://www\.youtube\.com/watch\?v=([A-Za-z0-9_-]{11})"`)
	isLiveNowTrueRe  = regexp.MustCompile(`"isLiveNow"\s*:\s*true\b`)
)

// FetchChannelLiveStream checks a YouTube channel (handle like "@destiny" or channel ID "UC...")
// and returns active livestream info if the channel is currently broadcasting live.
// Primary path uses YouTube's InnerTube browse API on the channel's Streams tab, which works
// reliably from datacenter IPs where /player and /live HTML return LOGIN_REQUIRED or consent walls.
// Returns (nil, nil) when the channel is offline or only has a scheduled upcoming stream.
func FetchChannelLiveStream(ctx context.Context, client *http.Client, channelRef string) (*LiveStreamInfo, error) {
	channelRef = strings.TrimSpace(channelRef)
	if channelRef == "" || strings.EqualFold(channelRef, "none") || strings.EqualFold(channelRef, "off") {
		return nil, nil
	}
	if client == nil {
		client = &http.Client{Timeout: 15 * time.Second}
	}

	// 1. Primary path: InnerTube browse API on the channel's Streams tab (works on datacenter IPs).
	channelID := resolveLiveChannelID(channelRef)
	if channelID != "" {
		info, err := fetchLiveViaInnerTubeBrowse(ctx, client, channelID)
		if err != nil {
			slog.Warn("youtube live innertube browse failed, falling back to /live html", "channel_id", channelID, "err", err)
		} else if info != nil {
			// Best-effort enrichment for exact startTimestamp when /player isn't bot-gated.
			if info.StartMs == nil {
				if extra, _ := checkVideoLiveInnerTube(ctx, client, info.VideoID, info.Title); extra != nil && extra.StartMs != nil {
					info.StartMs = extra.StartMs
				}
			}
			return info, nil
		} else {
			// Browse succeeded and showed no active LIVE badge on the Streams tab.
			return nil, nil
		}
	}

	// 2. Fallback path: /live HTML page (for custom handles without a known UC... channel ID).
	return fetchLiveViaHTML(ctx, client, channelRef)
}

func resolveLiveChannelID(channelRef string) string {
	trimmed := strings.TrimSpace(channelRef)
	if strings.HasPrefix(trimmed, "UC") && !strings.Contains(trimmed, "/") {
		return trimmed
	}
	lower := strings.ToLower(strings.TrimPrefix(trimmed, "@"))
	if lower == "destiny" {
		return destinyMainChannelID
	}
	return ""
}

func fetchLiveViaInnerTubeBrowse(ctx context.Context, client *http.Client, channelID string) (*LiveStreamInfo, error) {
	payload, _ := json.Marshal(map[string]any{
		"browseId": channelID,
		"params":   streamsTabParams,
		"context": map[string]any{
			"client": map[string]any{
				"clientName":    "WEB",
				"clientVersion": "2.20250101.00.00",
				"hl":            "en",
				"gl":            "US",
			},
		},
	})

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, innerTubeBrowseURL, bytes.NewReader(payload))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
	req.Header.Set("Accept-Language", "en-US,en;q=0.9")

	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("innertube browse streams tab: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("innertube browse returned status %d", resp.StatusCode)
	}

	raw, err := io.ReadAll(io.LimitReader(resp.Body, 4*1024*1024))
	if err != nil {
		return nil, err
	}
	return parseInnerTubeBrowseLive(raw), nil
}

// parseInnerTubeBrowseLive inspects a YouTube InnerTube Streams-tab browse response and
// returns the first item marked as currently LIVE (supporting both modern lockupViewModel
// and legacy videoRenderer formats).
func parseInnerTubeBrowseLive(raw []byte) *LiveStreamInfo {
	var root any
	if err := json.Unmarshal(raw, &root); err != nil {
		return nil
	}
	return findLiveInBrowseTree(root)
}

func findLiveInBrowseTree(node any) *LiveStreamInfo {
	switch v := node.(type) {
	case map[string]any:
		if lvm, ok := v["lockupViewModel"].(map[string]any); ok {
			if info := parseLockupViewModelLive(lvm); info != nil {
				return info
			}
		}
		if vr, ok := v["videoRenderer"].(map[string]any); ok {
			if info := parseVideoRendererLive(vr); info != nil {
				return info
			}
		}
		for _, child := range v {
			if info := findLiveInBrowseTree(child); info != nil {
				return info
			}
		}
	case []any:
		for _, child := range v {
			if info := findLiveInBrowseTree(child); info != nil {
				return info
			}
		}
	}
	return nil
}

func parseLockupViewModelLive(lvm map[string]any) *LiveStreamInfo {
	vid, _ := lvm["contentId"].(string)
	if len(vid) != 11 {
		return nil
	}
	isLive := false
	if ci, ok := lvm["contentImage"].(map[string]any); ok {
		if tvm, ok := ci["thumbnailViewModel"].(map[string]any); ok {
			if overlays, ok := tvm["overlays"].([]any); ok {
				for _, ov := range overlays {
					ovMap, _ := ov.(map[string]any)
					bottom, _ := ovMap["thumbnailBottomOverlayViewModel"].(map[string]any)
					badges, _ := bottom["badges"].([]any)
					for _, b := range badges {
						bm, _ := b.(map[string]any)
						tbvm, _ := bm["thumbnailBadgeViewModel"].(map[string]any)
						style, _ := tbvm["badgeStyle"].(string)
						text, _ := tbvm["text"].(string)
						if style == "THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE" || strings.EqualFold(strings.TrimSpace(text), "LIVE") {
							isLive = true
							break
						}
					}
					if isLive {
						break
					}
				}
			}
		}
	}
	if !isLive {
		return nil
	}
	title := ""
	if md, ok := lvm["metadata"].(map[string]any); ok {
		if lmd, ok := md["lockupMetadataViewModel"].(map[string]any); ok {
			if tm, ok := lmd["title"].(map[string]any); ok {
				title, _ = tm["content"].(string)
			}
		}
	}
	return &LiveStreamInfo{
		VideoID:      vid,
		Title:        strings.TrimSpace(title),
		ThumbnailURL: fmt.Sprintf("https://i.ytimg.com/vi/%s/hqdefault.jpg", vid),
	}
}

func parseVideoRendererLive(vr map[string]any) *LiveStreamInfo {
	vid, _ := vr["videoId"].(string)
	if len(vid) != 11 {
		return nil
	}
	isLive := false
	if badges, ok := vr["badges"].([]any); ok {
		for _, b := range badges {
			bm, _ := b.(map[string]any)
			mbr, _ := bm["metadataBadgeRenderer"].(map[string]any)
			style, _ := mbr["style"].(string)
			label, _ := mbr["label"].(string)
			if style == "BADGE_STYLE_TYPE_LIVE_NOW" || strings.EqualFold(strings.TrimSpace(label), "LIVE") {
				isLive = true
				break
			}
		}
	}
	if !isLive {
		if overlays, ok := vr["thumbnailOverlays"].([]any); ok {
			for _, ov := range overlays {
				ovMap, _ := ov.(map[string]any)
				ts, _ := ovMap["thumbnailOverlayTimeStatusRenderer"].(map[string]any)
				style, _ := ts["style"].(string)
				if style == "LIVE" {
					isLive = true
					break
				}
			}
		}
	}
	if !isLive {
		return nil
	}
	title := ""
	if tm, ok := vr["title"].(map[string]any); ok {
		if s, ok := tm["simpleText"].(string); ok {
			title = s
		} else if runs, ok := tm["runs"].([]any); ok && len(runs) > 0 {
			if r0, ok := runs[0].(map[string]any); ok {
				title, _ = r0["text"].(string)
			}
		}
	}
	return &LiveStreamInfo{
		VideoID:      vid,
		Title:        strings.TrimSpace(title),
		ThumbnailURL: fmt.Sprintf("https://i.ytimg.com/vi/%s/hqdefault.jpg", vid),
	}
}

type innerTubePlayerResp struct {
	VideoDetails struct {
		VideoID string `json:"videoId"`
		Title   string `json:"title"`
		IsLive  bool   `json:"isLive"`
	} `json:"videoDetails"`
	Microformat struct {
		PlayerMicroformatRenderer struct {
			LiveBroadcastDetails struct {
				IsLiveNow      bool   `json:"isLiveNow"`
				StartTimestamp string `json:"startTimestamp"`
			} `json:"liveBroadcastDetails"`
		} `json:"playerMicroformatRenderer"`
	} `json:"microformat"`
}

func checkVideoLiveInnerTube(ctx context.Context, client *http.Client, videoID, fallbackTitle string) (*LiveStreamInfo, error) {
	payload, _ := json.Marshal(map[string]any{
		"videoId": videoID,
		"context": map[string]any{
			"client": map[string]any{
				"clientName":    "WEB",
				"clientVersion": "2.20250101.00.00",
				"hl":            "en",
				"gl":            "US",
			},
		},
	})

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, innerTubePlayerURL, bytes.NewReader(payload))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
	req.Header.Set("Accept-Language", "en-US,en;q=0.9")

	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("innertube player returned status %d", resp.StatusCode)
	}

	raw, err := io.ReadAll(io.LimitReader(resp.Body, 2*1024*1024))
	if err != nil {
		return nil, err
	}
	return parseInnerTubePlayerLive(raw, videoID, fallbackTitle), nil
}

func parseInnerTubePlayerLive(raw []byte, videoID, fallbackTitle string) *LiveStreamInfo {
	var pr innerTubePlayerResp
	if err := json.Unmarshal(raw, &pr); err != nil {
		return nil
	}
	lbd := pr.Microformat.PlayerMicroformatRenderer.LiveBroadcastDetails
	if !lbd.IsLiveNow && !pr.VideoDetails.IsLive {
		return nil
	}
	if pr.VideoDetails.VideoID != "" {
		videoID = pr.VideoDetails.VideoID
	}
	title := strings.TrimSpace(pr.VideoDetails.Title)
	if title == "" {
		title = fallbackTitle
	}
	info := &LiveStreamInfo{
		VideoID:      videoID,
		Title:        title,
		ThumbnailURL: fmt.Sprintf("https://i.ytimg.com/vi/%s/hqdefault.jpg", videoID),
	}
	if lbd.StartTimestamp != "" {
		if t, err := time.Parse(time.RFC3339, strings.TrimSpace(lbd.StartTimestamp)); err == nil {
			ms := t.UTC().UnixMilli()
			info.StartMs = &ms
		}
	}
	return info
}

func fetchLiveViaHTML(ctx context.Context, client *http.Client, channelRef string) (*LiveStreamInfo, error) {
	var endpoint string
	if strings.HasPrefix(channelRef, "UC") && !strings.Contains(channelRef, "/") {
		endpoint = "https://www.youtube.com/channel/" + url.PathEscape(channelRef) + "/live"
	} else if strings.HasPrefix(channelRef, "@") {
		endpoint = "https://www.youtube.com/" + url.PathEscape(channelRef) + "/live"
	} else {
		endpoint = "https://www.youtube.com/@" + url.PathEscape(channelRef) + "/live"
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
	req.Header.Set("Accept-Language", "en-US,en;q=0.9")
	req.Header.Set("Cookie", ytConsentCookie)

	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("fetch youtube live page: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("youtube live page returned status %d", resp.StatusCode)
	}

	raw, err := io.ReadAll(io.LimitReader(resp.Body, 2*1024*1024))
	if err != nil {
		return nil, err
	}
	return parseLiveStreamHTML(string(raw)), nil
}

func parseLiveStreamHTML(body string) *LiveStreamInfo {
	if !isLiveNowTrueRe.MatchString(body) {
		return nil
	}
	m := canonicalWatchRe.FindStringSubmatch(body)
	if len(m) != 2 {
		return nil
	}
	videoID := m[1]
	info := &LiveStreamInfo{
		VideoID:      videoID,
		ThumbnailURL: fmt.Sprintf("https://i.ytimg.com/vi/%s/hqdefault.jpg", videoID),
	}
	if tm := metaTitleRe.FindStringSubmatch(body); len(tm) == 2 {
		info.Title = strings.TrimSpace(html.UnescapeString(tm[1]))
	}
	if sm := startTimestampRe.FindStringSubmatch(body); len(sm) == 2 {
		if t, err := time.Parse(time.RFC3339, strings.TrimSpace(sm[1])); err == nil {
			ms := t.UTC().UnixMilli()
			info.StartMs = &ms
		}
	}
	return info
}
