package youtube

import (
	"context"
	"fmt"
	"html"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
)

type VideoMetadata struct {
	Title       string
	DurationSec int
	// LiveStartMs is populated only for genuine YouTube livestream VODs (liveBroadcastDetails.startTimestamp).
	// Regular uploads/reuploads do not have startTimestamp, so LiveStartMs remains nil.
	LiveStartMs *int64
}

var (
	metaTitleRe      = regexp.MustCompile(`<meta\s+name="title"\s+content="([^"]+)"`)
	lengthSecondsRe  = regexp.MustCompile(`"lengthSeconds":"(\d+)"`)
	startTimestampRe = regexp.MustCompile(`"startTimestamp":"([^"]+)"`)
)

func FetchVideoMetadata(ctx context.Context, client *http.Client, videoID string) (*VideoMetadata, error) {
	if client == nil {
		client = &http.Client{Timeout: 15 * time.Second}
	}
	endpoint := "https://www.youtube.com/watch?v=" + url.QueryEscape(videoID)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
	req.Header.Set("Accept-Language", "en-US,en;q=0.9")

	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("fetch youtube watch page: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("youtube watch page returned status %d", resp.StatusCode)
	}

	raw, err := io.ReadAll(io.LimitReader(resp.Body, 2*1024*1024))
	if err != nil {
		return nil, err
	}
	body := string(raw)

	meta := &VideoMetadata{}
	if m := metaTitleRe.FindStringSubmatch(body); len(m) == 2 {
		meta.Title = strings.TrimSpace(html.UnescapeString(m[1]))
	}
	if m := lengthSecondsRe.FindStringSubmatch(body); len(m) == 2 {
		if sec, err := strconv.Atoi(m[1]); err == nil && sec > 0 {
			meta.DurationSec = sec
		}
	}
	if m := startTimestampRe.FindStringSubmatch(body); len(m) == 2 {
		if t, err := time.Parse(time.RFC3339, strings.TrimSpace(m[1])); err == nil {
			ms := t.UTC().UnixMilli()
			meta.LiveStartMs = &ms
		}
	}
	return meta, nil
}
