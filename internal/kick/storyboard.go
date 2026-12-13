package kick

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"time"
)

type Storyboard struct {
	Sheets      []string `json:"sheets"`
	TileWidth   int      `json:"tileWidth"`
	TileHeight  int      `json:"tileHeight"`
	Cols        int      `json:"cols"`
	Rows        int      `json:"rows"`
	Count       int      `json:"count"`
	IntervalSec float64  `json:"intervalSec"`
}

func (c *Cache) FetchStoryboard(ctx context.Context, uuid string) (*Storyboard, error) {
	now := time.Now()
	c.mu.RLock()
	if ent, ok := c.storyboards[uuid]; ok && now.Before(ent.expiresAt) {
		c.mu.RUnlock()
		return ent.sb, nil
	}
	c.mu.RUnlock()

	ch := c.storyboardSF.DoChan(uuid, func() (any, error) {
		now := time.Now()
		c.mu.RLock()
		if ent, ok := c.storyboards[uuid]; ok && now.Before(ent.expiresAt) {
			c.mu.RUnlock()
			return ent.sb, nil
		}
		c.mu.RUnlock()

		fetchCtx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		sb, err := c.fetchStoryboardRaw(fetchCtx, uuid)
		if err != nil {
			return nil, err
		}

		ttl := defaultStoryboardTTL
		if sb == nil {
			ttl = defaultStoryboardMissTTL
		}

		now = time.Now()
		c.mu.Lock()
		if c.storyboards == nil {
			c.storyboards = map[string]storyboardCacheEntry{}
		}
		if len(c.storyboards) >= maxStoryboardCacheEntries {
			for k, v := range c.storyboards {
				if now.After(v.expiresAt) {
					delete(c.storyboards, k)
				}
			}
			if len(c.storyboards) >= maxStoryboardCacheEntries {
				for k := range c.storyboards {
					delete(c.storyboards, k)
					break
				}
			}
		}
		c.storyboards[uuid] = storyboardCacheEntry{sb: sb, expiresAt: now.Add(ttl)}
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

func (c *Cache) fetchStoryboardRaw(ctx context.Context, uuid string) (*Storyboard, error) {
	endpoint := "https://web.kick.com/api/v1/videos/" + url.PathEscape(uuid) + "/storyboards"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", defaultUA)
	req.Header.Set("Accept", "application/json")

	resp, err := c.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound {
		return nil, nil
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("kick storyboards returned status %d", resp.StatusCode)
	}

	var payload struct {
		Count       int     `json:"count"`
		IntervalSec float64 `json:"interval_secs"`
		Renditions  []struct {
			Columns int      `json:"columns"`
			Rows    int      `json:"rows"`
			Sheets  []string `json:"sheets"`
			Tile    struct {
				Width  int `json:"width"`
				Height int `json:"height"`
			} `json:"tile"`
		} `json:"renditions"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1024*1024)).Decode(&payload); err != nil {
		return nil, fmt.Errorf("decode kick storyboards: %w", err)
	}
	if payload.Count <= 0 || payload.IntervalSec <= 0 {
		return nil, nil
	}
	for _, rendition := range payload.Renditions {
		if rendition.Columns <= 0 || rendition.Rows <= 0 || len(rendition.Sheets) == 0 ||
			rendition.Tile.Width <= 0 || rendition.Tile.Height <= 0 {
			continue
		}
		return &Storyboard{
			Sheets: rendition.Sheets, TileWidth: rendition.Tile.Width, TileHeight: rendition.Tile.Height,
			Cols: rendition.Columns, Rows: rendition.Rows, Count: payload.Count, IntervalSec: payload.IntervalSec,
		}, nil
	}
	return nil, nil
}
