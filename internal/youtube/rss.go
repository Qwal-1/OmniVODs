package youtube

import (
	"context"
	"encoding/xml"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/Qwal-1/omnivods/internal/db"
)

type atomFeed struct {
	Entries []struct {
		VideoID   string `xml:"http://www.youtube.com/xml/schemas/2015 videoId"`
		Title     string `xml:"title"`
		Published string `xml:"published"`
	} `xml:"entry"`
}

// omniTitleRe matches @OmniBased Destiny uploads: "YYYY-MM-DD destiny <title>".
// Requiring "destiny" filters out non-Destiny streamers uploaded to @OmniBased (e.g. dariusirl, connorpoints, hasanabi)
// and undated/legacy uploads.
var omniTitleRe = regexp.MustCompile(`^(\d{4}-\d{2}-\d{2})\s+(?i)destiny(?:\s+(.*))?$`)

func FetchChannelRSS(ctx context.Context, client *http.Client, channelID string) ([]db.VOD, error) {
	if client == nil {
		client = &http.Client{Timeout: 20 * time.Second}
	}
	endpoint := fmt.Sprintf("https://www.youtube.com/feeds/videos.xml?channel_id=%s", url.QueryEscape(channelID))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "omnivods/1.0")

	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("fetch youtube rss: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("youtube rss returned status %d", resp.StatusCode)
	}

	var feed atomFeed
	if err := xml.NewDecoder(resp.Body).Decode(&feed); err != nil {
		return nil, fmt.Errorf("decode youtube rss: %w", err)
	}

	out := make([]db.VOD, 0, len(feed.Entries))
	for _, e := range feed.Entries {
		vid := strings.TrimSpace(e.VideoID)
		if vid == "" {
			continue
		}
		vod, ok := buildOmniVOD(vid, e.Title, 0)
		if !ok {
			continue
		}
		out = append(out, vod)
	}
	return out, nil
}
