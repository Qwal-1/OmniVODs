package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/Qwal-1/omnivods/internal/db"
)

func pageServer(t *testing.T) http.Handler {
	t.Helper()
	index, err := os.ReadFile("../../web/index.html")
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "index.html"), index, 0o600); err != nil {
		t.Fatal(err)
	}
	store := newMemStore()
	store.vods["yt:abc12345678"] = db.VOD{
		ID: "yt:abc12345678", Source: "youtube", ExternalID: "abc12345678", Date: "2026-12-17", DurationSec: 3600,
		Title: `Memes </script><b>"live"`, ThumbnailURL: "https://i.ytimg.com/vi/abc12345678/hqdefault.jpg",
	}
	store.chapters["yt:abc12345678"] = []db.Chapter{
		{StartSec: 0, Subject: "AFK", Topic: "Intro screen"},
		{StartSec: 60, Subject: "Talking w/", Topic: "... Moot <joins>"},
		{StartSec: 60, Subject: "Other", Topic: "same start"},
		{StartSec: 900, Subject: "Watching", Topic: "memes"},
		{StartSec: 4000, Subject: "Other", Topic: "after the end"},
	}
	return NewRouter(store, nil, nil, nil, nil, nil, RouterOptions{
		DisableRateLimit: true, StaticDir: dir, PublicBaseURL: "https://vods.example",
	})
}

func getPage(t *testing.T, h http.Handler, target string) (int, string, http.Header) {
	t.Helper()
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest(http.MethodGet, target, nil))
	return w.Code, w.Body.String(), w.Header()
}

func TestVODPageDescribesItself(t *testing.T) {
	h := pageServer(t)
	code, body, _ := getPage(t, h, "/watch/yt:abc12345678?t=60")
	if code != http.StatusOK {
		t.Fatalf("status %d", code)
	}
	for _, want := range []string{
		"<title>Memes &lt;/script&gt;&lt;b&gt;&#34;live&#34; (2026-12-17) — OmniVODs</title>",
		`<link rel="canonical" href="https://vods.example/watch/youtube/abc12345678" />`,
		`<meta property="og:image" content="https://i.ytimg.com/vi/abc12345678/hqdefault.jpg" />`,
		`<meta name="twitter:card" content="summary_large_image" />`,
		"Destiny VOD from 17 December 2026 with synced DGG chat replay. Chapters: Moot &lt;joins&gt; · same start · memes",
		`<section id="page-text" hidden>`,
		`<a href="/watch/youtube/abc12345678?t=60">0:01:00 Talking w/ ... Moot &lt;joins&gt;</a>`,
		`<div id="root"></div>`,
	} {
		if !strings.Contains(body, want) {
			t.Errorf("missing %s", want)
		}
	}
	if n := strings.Count(body, "<title>"); n != 1 {
		t.Errorf("%d titles", n)
	}
	if strings.Contains(body, siteTitle) || strings.Contains(body, "noindex") || strings.Contains(body, "<b>") {
		t.Error("the page kept general details or unescaped text")
	}

	_, data, ok := strings.Cut(body, `<script type="application/ld+json">`)
	data, _, _ = strings.Cut(data, "</script>")
	var video struct {
		Type       string `json:"@type"`
		Duration   string
		UploadDate string
		EmbedURL   string
		HasPart    []struct {
			StartOffset, EndOffset int
			URL                    string
		}
	}
	if err := json.Unmarshal([]byte(data), &video); !ok || err != nil {
		t.Fatalf("video data: %v\n%s", err, data)
	}
	if video.Type != "VideoObject" || video.Duration != "PT3600S" || video.UploadDate != "2026-12-17" ||
		video.EmbedURL != "https://www.youtube.com/embed/abc12345678" {
		t.Errorf("video data %+v", video)
	}
	if len(video.HasPart) != 3 || video.HasPart[1].StartOffset != 60 || video.HasPart[1].EndOffset != 900 ||
		video.HasPart[2].EndOffset != 3600 || video.HasPart[1].URL != "https://vods.example/watch/youtube/abc12345678?t=60" {
		t.Errorf("chapters %+v", video.HasPart)
	}
}

func TestPageStatusAndAddress(t *testing.T) {
	h := pageServer(t)
	const vod = "https://vods.example/watch/youtube/abc12345678"
	for _, tc := range []struct {
		target    string
		code      int
		canonical string // empty: not for search engines
	}{
		{"/", 200, "https://vods.example/"},
		{"/index.html", 200, "https://vods.example/"},
		{"/?q=iran&sort=oldest", 200, "https://vods.example/"},
		{"/?page=3", 200, "https://vods.example/?page=3"},
		{"/tv", 200, "https://vods.example/"},
		{"/chat?t=5", 200, "https://vods.example/chat"},
		{"/watch/youtube/abc12345678", 200, vod},
		{"/Watch/YouTube/abc12345678/", 200, vod},
		{"/watch/yt%3Aabc12345678", 200, vod},
		{"/clip/youtube/abc12345678?t=60-90&title=x", 200, vod},
		{"/clip/kick/abc12345678?t=60-90", 200, vod},
		{"/watch/custom?url=https://kick.com/x", 200, ""},
		{"/watch/custom/twitch/123", 200, ""},
		{"/live", 200, ""},
		{"/tv-login", 200, ""},
		{"/watch/youtube/missing", 404, ""},
		{"/watch/other/abc12345678", 404, ""},
		{"/watch", 404, ""},
		{"/nope", 404, ""},
		{"/assets/gone.js", 404, ""},
	} {
		code, body, _ := getPage(t, h, tc.target)
		if code != tc.code {
			t.Errorf("%s: status %d, want %d", tc.target, code, tc.code)
		}
		if !strings.Contains(body, `<div id="root"></div>`) {
			t.Errorf("%s: the website is missing", tc.target)
		}
		if tc.canonical == "" {
			if !strings.Contains(body, `content="noindex"`) || strings.Contains(body, "canonical") {
				t.Errorf("%s: should stay out of search results", tc.target)
			}
		} else if !strings.Contains(body, `<link rel="canonical" href="`+tc.canonical+`" />`) || strings.Contains(body, "noindex") {
			t.Errorf("%s: wrong main address", tc.target)
		}
	}
}

func TestClipPreviewNamesTheClip(t *testing.T) {
	_, body, _ := getPage(t, pageServer(t), "/clip/youtube/abc12345678?t=60-3690&title=%3Ci%3EBest+bit")
	for _, want := range []string{
		"<title>&lt;i&gt;Best bit — OmniVODs clip</title>",
		"17 December 2026 (0:01:00 to 1:01:30), with synced DGG chat.",
	} {
		if !strings.Contains(body, want) {
			t.Errorf("missing %s", want)
		}
	}
}

func TestCrawlersCanReadVODsButNotListTheAPI(t *testing.T) {
	h := pageServer(t)
	_, robots, _ := getPage(t, h, "/robots.txt")
	for _, want := range []string{"Allow: /api/vods\n", "Disallow: /api/\n", "Sitemap: https://vods.example/sitemap.xml\n"} {
		if !strings.Contains(robots, want) {
			t.Errorf("robots.txt is missing %q", want)
		}
	}
	code, _, header := getPage(t, h, "/api/vods/yt:abc12345678")
	if code != http.StatusOK || header.Get("X-Robots-Tag") != "noindex" {
		t.Errorf("API answer: %d %q", code, header.Get("X-Robots-Tag"))
	}
	_, sitemap, _ := getPage(t, h, "/sitemap.xml")
	if !strings.Contains(sitemap, "<loc>https://vods.example/watch/youtube/abc12345678</loc>") {
		t.Errorf("sitemap:\n%s", sitemap)
	}
}
