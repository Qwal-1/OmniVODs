package youtube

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

func TestFetchStoryboardFallsBackToMobileWatchPage(t *testing.T) {
	var hosts []string
	client := &http.Client{Transport: storyboardTransport(func(req *http.Request) (*http.Response, error) {
		hosts = append(hosts, req.URL.Host)
		if req.Header.Get("Cookie") != ytConsentCookie {
			t.Error("missing YouTube consent cookie")
		}
		body := `<html>Storyboard unavailable</html>`
		if req.URL.Host == "m.youtube.com" {
			body = `<script>var ytInitialPlayerResponse = {
				"videoDetails":{"lengthSeconds":"120"},
				"storyboards": {"playerStoryboardSpecRenderer": {
					"spec": "https://i.ytimg.com/sb/TC9aCZr1yXI/storyboard3_L$L/$N.jpg|48#27#12#4#3#0#default#signature"
				}}
			};</script>`
		}
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}

	sb, err := FetchStoryboard(context.Background(), client, "TC9aCZr1yXI")
	if err != nil {
		t.Fatal(err)
	}
	if strings.Join(hosts, ",") != "www.youtube.com,m.youtube.com" {
		t.Fatalf("unexpected watch page requests: %v", hosts)
	}
	if sb == nil || sb.IntervalSec != 10 || sb.URLTemplate != "https://i.ytimg.com/sb/TC9aCZr1yXI/storyboard3_L0/default.jpg?sigh=signature" {
		t.Fatalf("unexpected single-sheet storyboard: %+v", sb)
	}
}

func TestParseStoryboardSpec(t *testing.T) {
	raw := `https://i.ytimg.com/sb/TC9aCZr1yXI/storyboard3_L$L/$N.jpg?sqp=-oaymwENSDfyq4qpAwVwAcABBqLzl_8DBgjr5unUBg==|48#27#100#10#10#0#default#rs$AOn4CLC91v_p3xukM1eyh6BjVYk0phZfnw|80#45#418#10#10#10000#M$M#rs$AOn4CLBMR8f9Po3WhSlOqzmj7ptCP8HS_A|160#90#418#5#5#10000#M$M#rs$AOn4CLBUXNHnVpNHLaJJq6tx0uvwUuxtFg|320#180#418#3#3#10000#M$M#rs$AOn4CLARkEdbiVsneMUuEHq3bi-tgU_3MQ`

	sb, err := ParseStoryboardSpec(raw, 4160)
	if err != nil {
		t.Fatalf("ParseStoryboardSpec error: %v", err)
	}
	if sb.TileWidth != 160 || sb.TileHeight != 90 {
		t.Errorf("got tile %dx%d, want 160x90", sb.TileWidth, sb.TileHeight)
	}
	if sb.Cols != 5 || sb.Rows != 5 || sb.Count != 418 || sb.IntervalSec != 10 {
		t.Errorf("unexpected grid/interval: %+v", sb)
	}
	wantURL := "https://i.ytimg.com/sb/TC9aCZr1yXI/storyboard3_L2/M{index}.jpg?sqp=-oaymwENSDfyq4qpAwVwAcABBqLzl_8DBgjr5unUBg==&sigh=rs$AOn4CLBUXNHnVpNHLaJJq6tx0uvwUuxtFg"
	if sb.URLTemplate != wantURL {
		t.Errorf("URLTemplate = %q, want %q", sb.URLTemplate, wantURL)
	}
}
