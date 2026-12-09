package youtube

import (
	"context"
	"fmt"
	"html"
	"io"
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

var (
	canonicalWatchRe = regexp.MustCompile(`<link\s+rel="canonical"\s+href="https://www\.youtube\.com/watch\?v=([A-Za-z0-9_-]{11})"`)
	isLiveNowTrueRe  = regexp.MustCompile(`"isLiveNow"\s*:\s*true\b`)
)

// FetchChannelLiveStream checks a YouTube channel's /live URL (handle like "@destiny"
// or channel ID like "UC...") and returns active livestream info if the channel is
// currently broadcasting live. Returns (nil, nil) when the channel is offline or only
// has a scheduled upcoming stream.
func FetchChannelLiveStream(ctx context.Context, client *http.Client, channelRef string) (*LiveStreamInfo, error) {
	channelRef = strings.TrimSpace(channelRef)
	if channelRef == "" || strings.EqualFold(channelRef, "none") || strings.EqualFold(channelRef, "off") {
		return nil, nil
	}
	if client == nil {
		client = &http.Client{Timeout: 15 * time.Second}
	}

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
	req.Header.Set("Cookie", "CONSENT=YES+cb")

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
