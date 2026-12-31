package kick

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/Qwal-1/omnivods/internal/db"
)

const defaultUA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

type channelInfoResp struct {
	ID         int64  `json:"id"`
	Slug       string `json:"slug"`
	Livestream *struct {
		IsLive    bool   `json:"is_live"`
		StartTime string `json:"start_time"`
		CreatedAt string `json:"created_at"`
	} `json:"livestream"`
}

type v1VideosResp struct {
	Data []struct {
		ID        string `json:"id"`
		Title     string `json:"title"`
		StartTime string `json:"start_time"`
		Duration  int    `json:"duration"` // seconds
		Status    string `json:"status"`
		Thumbnail struct {
			Src string `json:"src"`
		} `json:"thumbnail"`
	} `json:"data"`
}

type playbackResp struct {
	PlaybackURL struct {
		VOD       string `json:"vod"`
		Thumbnail string `json:"thumbnail"`
	} `json:"playback_url"`
	VideoSession *struct {
		VideoDuration int    `json:"video_duration"`
		VideoTitle    string `json:"video_title"`
		CreatorID     string `json:"creator_id"`
	} `json:"video_session"`
	Data *struct {
		Type    string `json:"type"`
		Details string `json:"details"`
	} `json:"data"`
}

type PlaybackInfo struct {
	PlaybackURL       string `json:"playbackUrl"`
	ThumbnailTemplate string `json:"thumbnailTemplate,omitempty"`
	DurationSec       int    `json:"durationSec,omitempty"`
	Title             string `json:"title,omitempty"`
	CreatorID         string `json:"-"`
}

func FetchChannelVODs(ctx context.Context, client *http.Client, channel string) ([]db.KickVOD, error) {
	if client == nil {
		client = &http.Client{Timeout: 20 * time.Second}
	}

	channelID, liveStartMs, channelIsLive, err := fetchChannelInfo(ctx, client, channel)
	if err != nil {
		return nil, err
	}

	endpoint := fmt.Sprintf("https://web.kick.com/api/v1/channels/%d/videos", channelID)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", defaultUA)
	req.Header.Set("Accept", "application/json")

	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("fetch kick v1 videos: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("kick v1 videos returned status %d", resp.StatusCode)
	}

	var payload v1VideosResp
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return nil, fmt.Errorf("decode kick v1 videos: %w", err)
	}

	out := make([]db.KickVOD, 0, len(payload.Data))
	nowMs := time.Now().UTC().UnixMilli()
	for _, it := range payload.Data {
		uuid := strings.TrimSpace(it.ID)
		if uuid == "" {
			continue
		}
		startMs := parseKickTime(it.StartTime)
		if startMs == 0 {
			continue
		}
		isLive := false
		if channelIsLive && it.Duration == 0 {
			if liveStartMs > 0 {
				diff := startMs - liveStartMs
				if diff < 0 {
					diff = -diff
				}
				isLive = diff <= 5*time.Minute.Milliseconds()
			} else if nowMs-startMs <= 18*time.Hour.Milliseconds() {
				isLive = true
			}
		}
		out = append(out, db.KickVOD{
			UUID:         uuid,
			Slug:         channel,
			Title:        strings.TrimSpace(it.Title),
			StartMs:      startMs,
			DurationSec:  it.Duration,
			ThumbnailURL: it.Thumbnail.Src,
			IsLive:       isLive,
		})
	}
	return out, nil
}

// ErrGone means that Kick no longer has the recording.
var ErrGone = errors.New("kick recording is gone")

func isGone(status int) bool {
	return status == http.StatusNotFound || status == http.StatusGone
}

// FetchPlaybackInfo requests a fresh signed HLS (.m3u8) manifest URL and sprite-sheet
// thumbnail template for a Kick v1 VOD UUID.
func FetchPlaybackInfo(ctx context.Context, client *http.Client, uuid string) (*PlaybackInfo, error) {
	if client == nil {
		client = &http.Client{Timeout: 15 * time.Second}
	}
	endpoint := fmt.Sprintf("https://web.kick.com/api/v1/stream/%s/playback", url.PathEscape(uuid))
	body := []byte(`{"video_player":{"player":{}},"video_session":{},"user_session":{"non_personalised_ads":true}}`)

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", defaultUA)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")

	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("fetch kick playback: %w", err)
	}
	defer resp.Body.Close()

	if isGone(resp.StatusCode) {
		return nil, fmt.Errorf("kick playback returned status %d: %w", resp.StatusCode, ErrGone)
	}
	var payload playbackResp
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return nil, fmt.Errorf("decode kick playback: %w", err)
	}
	if resp.StatusCode != http.StatusOK {
		if payload.Data != nil && payload.Data.Details != "" {
			return nil, fmt.Errorf("kick playback error (%d): %s", resp.StatusCode, payload.Data.Details)
		}
		return nil, fmt.Errorf("kick playback returned status %d", resp.StatusCode)
	}
	if payload.PlaybackURL.VOD == "" {
		return nil, fmt.Errorf("kick playback response contained no VOD m3u8 URL")
	}
	info := &PlaybackInfo{
		PlaybackURL:       payload.PlaybackURL.VOD,
		ThumbnailTemplate: strings.TrimSpace(payload.PlaybackURL.Thumbnail),
	}
	if payload.VideoSession != nil {
		if payload.VideoSession.VideoDuration > 0 {
			info.DurationSec = payload.VideoSession.VideoDuration
		}
		info.Title = strings.TrimSpace(payload.VideoSession.VideoTitle)
		info.CreatorID = strings.TrimSpace(payload.VideoSession.CreatorID)
	}
	return info, nil
}

// CheckVODPlayable checks whether a Kick VOD UUID is still playable via Kick's playback API.
// Returns (false, nil) ONLY when Kick explicitly reports 404 Not Found or 410 Gone (expired/deleted).
// Returns (true, err) on transient errors (429/5xx/network) so callers never delete on uncertainty.
func CheckVODPlayable(ctx context.Context, client *http.Client, uuid string) (bool, error) {
	if client == nil {
		client = &http.Client{Timeout: 15 * time.Second}
	}
	endpoint := fmt.Sprintf("https://web.kick.com/api/v1/stream/%s/playback", url.PathEscape(uuid))
	body := []byte(`{"video_player":{"player":{}},"video_session":{},"user_session":{"non_personalised_ads":true}}`)

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return true, err
	}
	req.Header.Set("User-Agent", defaultUA)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")

	resp, err := client.Do(req)
	if err != nil {
		return true, fmt.Errorf("check kick playable: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusGone {
		return false, nil
	}
	if resp.StatusCode != http.StatusOK {
		return true, fmt.Errorf("check kick playable returned status %d", resp.StatusCode)
	}
	var payload playbackResp
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return true, fmt.Errorf("decode kick playable response: %w", err)
	}
	if payload.PlaybackURL.VOD == "" {
		return false, nil
	}
	return true, nil
}

// FetchVODMetadata resolves title, duration, and exact stream start time for an arbitrary Kick VOD UUID.
func FetchVODMetadata(ctx context.Context, client *http.Client, uuid string, channelHint string) (*db.KickVOD, error) {
	if client == nil {
		client = &http.Client{Timeout: 15 * time.Second}
	}
	info, err := FetchPlaybackInfo(ctx, client, uuid)
	if err != nil {
		return nil, err
	}

	out := &db.KickVOD{
		UUID:        uuid,
		Slug:        channelHint,
		Title:       info.Title,
		DurationSec: info.DurationSec,
	}

	lookupChannel := info.CreatorID
	if lookupChannel == "" {
		lookupChannel = channelHint
	}
	if lookupChannel != "" {
		if vods, err := FetchChannelVODs(ctx, client, lookupChannel); err == nil {
			for _, v := range vods {
				if strings.EqualFold(v.UUID, uuid) {
					if v.Title != "" {
						out.Title = v.Title
					}
					if v.StartMs > 0 {
						out.StartMs = v.StartMs
					}
					if v.DurationSec > 0 {
						out.DurationSec = v.DurationSec
					}
					if v.ThumbnailURL != "" {
						out.ThumbnailURL = v.ThumbnailURL
					}
					break
				}
			}
		}
	}
	return out, nil
}

// FetchPlaybackURL requests a fresh signed HLS (.m3u8) manifest URL for a Kick v1 VOD UUID.
func FetchPlaybackURL(ctx context.Context, client *http.Client, uuid string) (string, error) {
	info, err := FetchPlaybackInfo(ctx, client, uuid)
	if err != nil {
		return "", err
	}
	return info.PlaybackURL, nil
}

// FetchMasterManifest resolves the signed playback URL for a Kick VOD and fetches its ~2KB
// master HLS manifest so browsers on LAN IPs / custom domains avoid web.kick.com CORS blocks.
// All variant playlists and video segments inside the manifest are served from CloudFront/stream.kick.com
// with Access-Control-Allow-Origin: *.
func FetchMasterManifest(ctx context.Context, client *http.Client, uuid string) ([]byte, error) {
	if client == nil {
		client = &http.Client{Timeout: 15 * time.Second}
	}
	playbackURL, err := FetchPlaybackURL(ctx, client, uuid)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, playbackURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", defaultUA)
	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("fetch kick manifest: %w", err)
	}
	defer resp.Body.Close()
	// The file store answers 403 for a file it no longer has.
	if isGone(resp.StatusCode) || resp.StatusCode == http.StatusForbidden {
		return nil, fmt.Errorf("kick manifest returned status %d: %w", resp.StatusCode, ErrGone)
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("kick manifest returned status %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, 512*1024))
	if err != nil {
		return nil, fmt.Errorf("read kick manifest: %w", err)
	}
	return data, nil
}

func fetchChannelInfo(ctx context.Context, client *http.Client, channel string) (int64, int64, bool, error) {
	if id, err := strconv.ParseInt(channel, 10, 64); err == nil && id > 0 {
		return id, 0, false, nil
	}
	endpoint := fmt.Sprintf("https://kick.com/api/v2/channels/%s", url.PathEscape(channel))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return 0, 0, false, err
	}
	req.Header.Set("User-Agent", defaultUA)
	req.Header.Set("Accept", "application/json")

	resp, err := client.Do(req)
	if err != nil {
		return 0, 0, false, fmt.Errorf("fetch kick channel %s: %w", channel, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return 0, 0, false, fmt.Errorf("kick channel %s returned status %d", channel, resp.StatusCode)
	}
	var info channelInfoResp
	if err := json.NewDecoder(resp.Body).Decode(&info); err != nil {
		return 0, 0, false, fmt.Errorf("decode kick channel: %w", err)
	}
	if info.ID <= 0 {
		return 0, 0, false, fmt.Errorf("kick channel %s had no numeric id", channel)
	}
	isLive := info.Livestream != nil && info.Livestream.IsLive
	var liveStartMs int64
	if isLive {
		liveStartMs = parseKickTime(info.Livestream.StartTime)
		if liveStartMs == 0 {
			liveStartMs = parseKickTime(info.Livestream.CreatedAt)
		}
	}
	return info.ID, liveStartMs, isLive, nil
}

func parseKickTime(raw string) int64 {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return 0
	}
	layouts := []string{
		time.RFC3339,
		"2006-01-02 15:04:05",
		"2006-01-02T15:04:05.000000Z",
	}
	for _, layout := range layouts {
		if t, err := time.Parse(layout, raw); err == nil {
			return t.UTC().UnixMilli()
		}
	}
	return 0
}
