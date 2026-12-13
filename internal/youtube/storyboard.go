package youtube

import (
	"context"
	"fmt"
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

type Storyboard struct {
	URLTemplate string  `json:"urlTemplate"`
	TileWidth   int     `json:"tileWidth"`
	TileHeight  int     `json:"tileHeight"`
	Cols        int     `json:"cols"`
	Rows        int     `json:"rows"`
	Count       int     `json:"count"`
	IntervalSec float64 `json:"intervalSec"`
}

var (
	storyboardSpecRe = regexp.MustCompile(`"playerStoryboardSpecRenderer"\s*:\s*\{\s*"spec"\s*:\s*"([^"]+)"`)
	validVideoIDRe   = regexp.MustCompile(`^[A-Za-z0-9_-]{11}$`)
)

func IsValidVideoID(id string) bool {
	return validVideoIDRe.MatchString(id)
}

// ParseStoryboardSpec parses YouTube's playerStoryboardSpecRenderer.spec string
// and selects the best quality level for seekbar previews (preferring 160px-wide tiles).
func ParseStoryboardSpec(rawSpec string, durationSec int) (*Storyboard, error) {
	spec := strings.NewReplacer(`\u0026`, `&`, `\/`, `/`).Replace(strings.TrimSpace(rawSpec))
	if spec == "" {
		return nil, fmt.Errorf("empty storyboard spec")
	}
	parts := strings.Split(spec, "|")
	if len(parts) < 2 {
		return nil, fmt.Errorf("malformed storyboard spec")
	}
	baseURL := parts[0]

	type levelCand struct {
		idx         int
		w, h        int
		count       int
		cols, rows  int
		intervalMs  int
		name        string
		sigh        string
	}

	var best *levelCand
	for i, rawLevel := range parts[1:] {
		fields := strings.Split(rawLevel, "#")
		if len(fields) < 8 {
			continue
		}
		w, err1 := strconv.Atoi(fields[0])
		h, err2 := strconv.Atoi(fields[1])
		count, err3 := strconv.Atoi(fields[2])
		cols, err4 := strconv.Atoi(fields[3])
		rows, err5 := strconv.Atoi(fields[4])
		intervalMs, _ := strconv.Atoi(fields[5])
		name := fields[6]
		sigh := fields[7]

		if err1 != nil || err2 != nil || err3 != nil || err4 != nil || err5 != nil {
			continue
		}
		if w <= 0 || h <= 0 || cols <= 0 || rows <= 0 || count <= 0 || name == "" || sigh == "" {
			continue
		}
		c := &levelCand{
			idx: i, w: w, h: h, count: count, cols: cols, rows: rows,
			intervalMs: intervalMs, name: name, sigh: sigh,
		}
		if best == nil {
			best = c
			continue
		}
		// Prefer ~160px wide tiles (sharp, compact 5x5 ~60KB sheets); avoid jumping to 320px
		// (3x3 sheets = 3x more HTTP requests) unless no ~160px level exists.
		bestInSweetSpot := best.w >= 120 && best.w <= 200 && best.intervalMs > 0
		candInSweetSpot := c.w >= 120 && c.w <= 200 && c.intervalMs > 0
		if candInSweetSpot && (!bestInSweetSpot || c.w > best.w) {
			best = c
		} else if !bestInSweetSpot && c.w > best.w && c.w <= 320 {
			best = c
		}
	}

	if best == nil {
		return nil, fmt.Errorf("no usable storyboard level found")
	}

	tpl := strings.ReplaceAll(baseURL, "$L", strconv.Itoa(best.idx))
	tpl = strings.ReplaceAll(tpl, "$N", best.name)
	tpl = strings.ReplaceAll(tpl, "$M", "{index}")
	sep := "?"
	if strings.Contains(tpl, "?") {
		sep = "&"
	}
	tpl = tpl + sep + "sigh=" + best.sigh

	intervalSec := float64(best.intervalMs) / 1000.0
	if intervalSec <= 0 && durationSec > 0 && best.count > 0 {
		intervalSec = float64(durationSec) / float64(best.count)
	}
	if intervalSec <= 0 {
		intervalSec = 10
	}

	return &Storyboard{
		URLTemplate: tpl,
		TileWidth:   best.w,
		TileHeight:  best.h,
		Cols:        best.cols,
		Rows:        best.rows,
		Count:       best.count,
		IntervalSec: intervalSec,
	}, nil
}

// FetchStoryboard fetches and parses the storyboard spec from a YouTube watch page.
func FetchStoryboard(ctx context.Context, client *http.Client, videoID string) (*Storyboard, error) {
	if !IsValidVideoID(videoID) {
		return nil, fmt.Errorf("invalid youtube video id")
	}
	if client == nil {
		client = &http.Client{Timeout: 15 * time.Second}
	}

	sb, desktopErr := fetchWatchStoryboard(ctx, client, "www.youtube.com", videoID)
	if sb != nil || ctx.Err() != nil {
		return sb, desktopErr
	}
	sb, mobileErr := fetchWatchStoryboard(ctx, client, "m.youtube.com", videoID)
	if sb == nil && desktopErr != nil {
		return nil, desktopErr
	}
	return sb, mobileErr
}

func fetchWatchStoryboard(ctx context.Context, client *http.Client, host, videoID string) (*Storyboard, error) {
	endpoint := "https://" + host + "/watch?v=" + url.QueryEscape(videoID)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
	req.Header.Set("Accept-Language", "en-US,en;q=0.9")
	req.Header.Set("Cookie", ytConsentCookie)

	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("fetch youtube watch page: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("youtube watch page returned status %d", resp.StatusCode)
	}

	raw, err := io.ReadAll(io.LimitReader(resp.Body, 4*1024*1024))
	if err != nil {
		return nil, err
	}
	body := string(raw)

	m := storyboardSpecRe.FindStringSubmatch(body)
	if len(m) != 2 {
		return nil, nil
	}

	durSec := 0
	if dm := lengthSecondsRe.FindStringSubmatch(body); len(dm) == 2 {
		durSec, _ = strconv.Atoi(dm[1])
	}

	return ParseStoryboardSpec(m[1], durSec)
}

type cachedStoryboard struct {
	sb     *Storyboard
	expiry time.Time
}

type StoryboardCache struct {
	client  *http.Client
	mu      sync.Mutex
	entries map[string]cachedStoryboard
	sf      singleflight.Group
}

func NewStoryboardCache(client *http.Client) *StoryboardCache {
	if client == nil {
		client = &http.Client{Timeout: 15 * time.Second}
	}
	return &StoryboardCache{
		client:  client,
		entries: make(map[string]cachedStoryboard),
	}
}

func (c *StoryboardCache) Get(ctx context.Context, videoID string) (*Storyboard, error) {
	if !IsValidVideoID(videoID) {
		return nil, fmt.Errorf("invalid youtube video id")
	}

	now := time.Now()
	c.mu.Lock()
	if e, ok := c.entries[videoID]; ok && now.Before(e.expiry) {
		c.mu.Unlock()
		return e.sb, nil
	}
	c.mu.Unlock()

	ch := c.sf.DoChan(videoID, func() (any, error) {
		now := time.Now()
		c.mu.Lock()
		if e, ok := c.entries[videoID]; ok && now.Before(e.expiry) {
			c.mu.Unlock()
			return e.sb, nil
		}
		c.mu.Unlock()

		fetchCtx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		sb, err := FetchStoryboard(fetchCtx, c.client, videoID)
		if err != nil {
			return nil, err
		}

		ttl := 6 * time.Hour
		if sb == nil {
			ttl = 10 * time.Minute
		}

		now = time.Now()
		c.mu.Lock()
		if len(c.entries) >= 2000 {
			for k, v := range c.entries {
				if now.After(v.expiry) {
					delete(c.entries, k)
				}
			}
			if len(c.entries) >= 2000 {
				for k := range c.entries {
					delete(c.entries, k)
					break
				}
			}
		}
		c.entries[videoID] = cachedStoryboard{sb: sb, expiry: now.Add(ttl)}
		c.mu.Unlock()

		return sb, nil
	})
	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case res := <-ch:
		if res.Err != nil {
			return nil, res.Err
		}
		sb, _ := res.Val.(*Storyboard)
		return sb, nil
	}
}
