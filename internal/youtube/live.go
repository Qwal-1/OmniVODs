package youtube

import (
	"bytes"
	"context"
	"encoding/json"
	"encoding/xml"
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
	innerTubePlayerURL   = "https://www.youtube.com/youtubei/v1/player?prettyPrint=false"
	ytConsentCookie      = "SOCS=CAESHAgBEhJnd3NfMjAyMzA4MTAtMF9SQzIaAmVuIAEaBgiAo_CmBg; CONSENT=YES+cb"
)

var (
	canonicalWatchRe = regexp.MustCompile(`<link\s+rel="canonical"\s+href="https://www\.youtube\.com/watch\?v=([A-Za-z0-9_-]{11})"`)
	isLiveNowTrueRe  = regexp.MustCompile(`"isLiveNow"\s*:\s*true\b`)
)

// FetchChannelLiveStream checks a YouTube channel (handle like "@destiny" or channel ID "UC...")
// and returns active livestream info if the channel is currently broadcasting live.
// It uses the channel's RSS feed + InnerTube player API first (immune to EU HTML consent walls
// on datacenter IPs), falling back to the /live HTML page with modern SOCS consent cookies.
// Returns (nil, nil) when the channel is offline or only has a scheduled upcoming stream.
func FetchChannelLiveStream(ctx context.Context, client *http.Client, channelRef string) (*LiveStreamInfo, error) {
	channelRef = strings.TrimSpace(channelRef)
	if channelRef == "" || strings.EqualFold(channelRef, "none") || strings.EqualFold(channelRef, "off") {
		return nil, nil
	}
	if client == nil {
		client = &http.Client{Timeout: 15 * time.Second}
	}

	// 1. Primary path: RSS feed + InnerTube player JSON API (never blocked by EU HTML consent).
	channelID := resolveLiveChannelID(channelRef)
	if channelID != "" {
		info, err := fetchLiveViaRSSAndInnerTube(ctx, client, channelID)
		if err != nil {
			slog.Warn("youtube live rss/innertube check failed, falling back to /live html", "channel_id", channelID, "err", err)
		} else if info != nil {
			return info, nil
		}
	}

	// 2. Fallback path: /live HTML page (also catches unlisted/unlisted-from-RSS streams or custom handles).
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

func fetchLiveViaRSSAndInnerTube(ctx context.Context, client *http.Client, channelID string) (*LiveStreamInfo, error) {
	endpoint := fmt.Sprintf("https://www.youtube.com/feeds/videos.xml?channel_id=%s", url.QueryEscape(channelID))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "omnivods/1.0")

	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("fetch channel rss: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("channel rss returned status %d", resp.StatusCode)
	}

	var feed atomFeed
	if err := xml.NewDecoder(resp.Body).Decode(&feed); err != nil {
		return nil, fmt.Errorf("decode channel rss: %w", err)
	}

	// Check up to the 3 newest entries (active livestreams appear at the top of the RSS feed).
	checked := 0
	for _, entry := range feed.Entries {
		if checked >= 3 {
			break
		}
		vid := strings.TrimSpace(entry.VideoID)
		if vid == "" {
			continue
		}
		checked++
		info, err := checkVideoLiveInnerTube(ctx, client, vid, strings.TrimSpace(entry.Title))
		if err != nil {
			continue
		}
		if info != nil {
			return info, nil
		}
	}
	return nil, nil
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
