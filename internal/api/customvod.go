package api

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
)

var (
	twitchVideoRe    = regexp.MustCompile(`(?i)twitch\.tv/videos/(\d+)`)
	rumbleURLRe      = regexp.MustCompile(`(?i)rumble\.com/(?:embed/)?(v[a-z0-9]+)`)
	rumbleEmbedSrcRe = regexp.MustCompile(`(?i)rumble\.com/embed/(v[a-z0-9]+)`)
)

const twitchPublicWebClientID = "kimne78kx3ncx6brgo4mv6wki5h1ko"

type externalVODMeta struct {
	Title        string
	DurationSec  int
	ThumbnailURL string
	StartMs      *int64
	PlaybackURL  string
	EmbedID      string
}

func extractTwitchVideoID(rawURL string) string {
	if m := twitchVideoRe.FindStringSubmatch(rawURL); len(m) == 2 {
		return m[1]
	}
	return ""
}

func extractRumbleID(rawURL string) (id string, isEmbed bool) {
	if m := rumbleEmbedSrcRe.FindStringSubmatch(rawURL); len(m) == 2 {
		return m[1], true
	}
	if m := rumbleURLRe.FindStringSubmatch(rawURL); len(m) == 2 {
		return m[1], false
	}
	return "", false
}

func fetchTwitchVODMetadata(ctx context.Context, videoID string) (*externalVODMeta, error) {
	client := &http.Client{Timeout: 10 * time.Second}
	payload := map[string]any{
		"query": `query($id:ID!){video(id:$id){title lengthSeconds createdAt publishedAt previewThumbnailURL(width:640,height:360) owner{displayName}}}`,
		"variables": map[string]string{
			"id": videoID,
		},
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://gql.twitch.tv/gql", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Client-ID", twitchPublicWebClientID)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36")

	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("twitch gql status %d", resp.StatusCode)
	}

	var gqlResp struct {
		Data struct {
			Video *struct {
				Title               string `json:"title"`
				LengthSeconds       int    `json:"lengthSeconds"`
				CreatedAt           string `json:"createdAt"`
				PublishedAt         string `json:"publishedAt"`
				PreviewThumbnailURL string `json:"previewThumbnailURL"`
				Owner               *struct {
					DisplayName string `json:"displayName"`
				} `json:"owner"`
			} `json:"video"`
		} `json:"data"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&gqlResp); err != nil {
		return nil, err
	}
	if gqlResp.Data.Video == nil {
		return nil, fmt.Errorf("twitch video %s not found", videoID)
	}

	v := gqlResp.Data.Video
	meta := &externalVODMeta{
		Title:        strings.TrimSpace(v.Title),
		DurationSec:  v.LengthSeconds,
		ThumbnailURL: strings.TrimSpace(v.PreviewThumbnailURL),
	}
	rawStart := strings.TrimSpace(v.CreatedAt)
	if rawStart == "" {
		rawStart = strings.TrimSpace(v.PublishedAt)
	}
	if rawStart != "" {
		if t, err := time.Parse(time.RFC3339, rawStart); err == nil {
			ms := t.UTC().UnixMilli()
			meta.StartMs = &ms
		}
	}
	return meta, nil
}

func fetchRumbleVODMetadata(ctx context.Context, rawURL string, pageID string, isEmbed bool) (*externalVODMeta, error) {
	client := &http.Client{Timeout: 8 * time.Second}
	ua := "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

	meta := &externalVODMeta{EmbedID: pageID}
	if isEmbed {
		return meta, nil
	}

	oembedURL := "https://rumble.com/api/Media/oembed.json?url=" + url.QueryEscape(rawURL)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, oembedURL, nil)
	if err != nil {
		return meta, err
	}
	req.Header.Set("User-Agent", ua)
	req.Header.Set("Accept", "application/json")

	resp, err := client.Do(req)
	if err != nil {
		return meta, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return meta, fmt.Errorf("rumble oembed status %d", resp.StatusCode)
	}

	var oe struct {
		Title        string `json:"title"`
		ThumbnailURL string `json:"thumbnail_url"`
		Duration     int    `json:"duration"`
		HTML         string `json:"html"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&oe); err != nil {
		return meta, err
	}
	meta.Title = strings.TrimSpace(oe.Title)
	meta.ThumbnailURL = strings.TrimSpace(oe.ThumbnailURL)
	meta.DurationSec = oe.Duration
	if m := rumbleEmbedSrcRe.FindStringSubmatch(oe.HTML); len(m) == 2 {
		meta.EmbedID = m[1]
	}
	return meta, nil
}
