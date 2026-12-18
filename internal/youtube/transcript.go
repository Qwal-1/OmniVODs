package youtube

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/sync/singleflight"
)

// The embedded player's metadata format is unofficial. Fail closed when it
// changes. Only the browser fetches timed text.
var (
	embedScript   = regexp.MustCompile(`/s/player/[a-zA-Z0-9_./-]+/base.js`)
	scriptStamp   = regexp.MustCompile(`signatureTimestamp:([0-9]+)`)
	hostFlags     = regexp.MustCompile(`"encryptedHostFlags":"([^"]+)"`)
	errMetadata   = errors.New("unavailable YouTube player metadata")
	captionClient = &http.Client{Timeout: 8 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	playerVersion struct {
		sync.Mutex
		path  string
		stamp int
	}
	stampLoads singleflight.Group
)

func playerData(ctx context.Context, path, ref string, payload any, limit int64) ([]byte, error) {
	var body io.Reader
	method := http.MethodGet
	if payload != nil {
		b, err := json.Marshal(payload)
		if err != nil {
			return nil, err
		}
		body = bytes.NewReader(b)
		method = http.MethodPost
	}
	req, err := http.NewRequestWithContext(ctx, method, "https://www.youtube.com"+path, body)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Referer", ref)
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := captionClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return nil, errMetadata
	}
	data, err := io.ReadAll(io.LimitReader(res.Body, limit+1))
	if err != nil || int64(len(data)) > limit {
		return nil, errMetadata
	}
	return data, nil
}

// Share only the version number of the public player script across videos.
func playerStamp(ctx context.Context, path string) (int, error) {
	playerVersion.Lock()
	if path == playerVersion.path {
		n := playerVersion.stamp
		playerVersion.Unlock()
		return n, nil
	}
	playerVersion.Unlock()
	ch := stampLoads.DoChan(path, func() (any, error) {
		data, err := playerData(context.Background(), path, "https://www.youtube.com/", nil, 8<<20)
		if err != nil {
			return nil, err
		}
		m := scriptStamp.FindSubmatch(data)
		if m == nil {
			return nil, errMetadata
		}
		n, err := strconv.Atoi(string(m[1]))
		if err != nil {
			return nil, err
		}
		playerVersion.Lock()
		playerVersion.path, playerVersion.stamp = path, n
		playerVersion.Unlock()
		return n, nil
	})
	select {
	case <-ctx.Done():
		return 0, ctx.Err()
	case res := <-ch:
		if res.Err != nil {
			return 0, res.Err
		}
		return res.Val.(int), nil
	}
}

type captionTrack struct {
	BaseURL  string `json:"baseUrl"`
	Language string `json:"languageCode"`
	Kind     string `json:"kind"`
}

func selectCaption(tracks []captionTrack, id string) string {
	best, score := "", -1
	for _, t := range tracks {
		u, err := url.Parse(t.BaseURL)
		if err != nil || u.Scheme != "https" || u.Host != "www.youtube.com" || u.User != nil || u.Path != "/api/timedtext" || u.Query().Get("v") != id {
			continue
		}
		rank := 0
		if strings.Split(t.Language, "-")[0] == "en" {
			rank += 2
		}
		if t.Kind != "asr" {
			rank++
		}
		if rank > score {
			best, score = t.BaseURL, rank
		}
	}
	return best
}

func TranscriptURL(ctx context.Context, id, site string) (string, error) {
	if !IsValidVideoID(id) {
		return "", errMetadata
	}
	site = strings.TrimRight(site, "/")
	page, err := playerData(ctx, "/embed/"+id+"?enablejsapi=1&origin="+url.QueryEscape(site)+"&hl=en", site+"/", nil, 2<<20)
	if err != nil {
		return "", err
	}
	path := embedScript.FindString(string(page))
	flags := hostFlags.FindSubmatch(page)
	_, raw, ok := bytes.Cut(page, []byte(`"INNERTUBE_CONTEXT":`))
	var client map[string]json.RawMessage
	if !ok || flags == nil || path == "" || json.NewDecoder(bytes.NewReader(raw)).Decode(&client) != nil {
		return "", errMetadata
	}
	var third map[string]json.RawMessage
	if json.Unmarshal(client["thirdParty"], &third) != nil || third == nil {
		return "", errMetadata
	}
	third["embedUrl"], _ = json.Marshal(site + "/")
	client["thirdParty"], _ = json.Marshal(third)
	stamp, err := playerStamp(ctx, path)
	if err != nil {
		return "", err
	}
	data, err := playerData(ctx, "/youtubei/v1/player?prettyPrint=false", "https://www.youtube.com/embed/"+id, map[string]any{
		"context": client, "videoId": id,
		"playbackContext": map[string]any{"contentPlaybackContext": map[string]any{
			"referer": site + "/", "signatureTimestamp": stamp, "encryptedHostFlags": string(flags[1]), "html5Preference": "HTML5_PREF_WANTS",
		}},
	}, 4<<20)
	if err != nil {
		return "", err
	}
	var result struct {
		Captions struct {
			Renderer struct {
				Tracks []captionTrack `json:"captionTracks"`
			} `json:"playerCaptionsTracklistRenderer"`
		} `json:"captions"`
	}
	if err := json.Unmarshal(data, &result); err != nil {
		return "", err
	}
	return selectCaption(result.Captions.Renderer.Tracks, id), nil
}
