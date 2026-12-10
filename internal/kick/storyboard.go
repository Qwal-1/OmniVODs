package kick

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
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
