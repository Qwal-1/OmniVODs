package kick

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
)

type storyboardTransport func(*http.Request) (*http.Response, error)

func (transport storyboardTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	return transport(req)
}

func TestFetchStoryboardPreservesSheetURLs(t *testing.T) {
	const uuid = "01a25b76-a580-75cd-a826-98a07388674c"
	const endpoint = "https://web.kick.com/api/v1/videos/" + uuid + "/storyboards"
	const lastSheet = endpoint + "/lowest/60s/11-17.jpg"
	body := `{"count":292,"interval_secs":60,"renditions":[
		{"columns":5,"rows":5,"sheets":[],"tile":{"width":80,"height":45}},
		{"columns":5,"rows":5,"sheets":["` + lastSheet + `"],"tile":{"width":160,"height":90}}
	]}`

	client := &http.Client{Transport: storyboardTransport(func(req *http.Request) (*http.Response, error) {
		if req.Method != http.MethodGet || req.URL.String() != endpoint {
			t.Fatalf("unexpected request: %s %s", req.Method, req.URL)
		}
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
	storyboard, err := NewCache(client).FetchStoryboard(context.Background(), uuid)
	if err != nil {
		t.Fatal(err)
	}
	if storyboard == nil || storyboard.Count != 292 || storyboard.IntervalSec != 60 ||
		storyboard.Cols != 5 || storyboard.Rows != 5 || storyboard.TileWidth != 160 ||
		storyboard.TileHeight != 90 || len(storyboard.Sheets) != 1 || storyboard.Sheets[0] != lastSheet {
		t.Fatalf("unexpected storyboard: %+v", storyboard)
	}
}
