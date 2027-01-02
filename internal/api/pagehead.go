package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/Qwal-1/omnivods/internal/db"
)

const (
	siteName        = "OmniVODs"
	siteTitle       = "OmniVODs — Destiny VODs & Synced DGG Chat Replay"
	siteDescription = "Watch Destiny YouTube and Kick VODs with synchronized destiny.gg (DGG) chat replay, LWOD chapters, and watch progress tracking."
	siteImage       = "/icons/icon-512.png?v=3"

	pageHeadStart = "<!-- page-head"
	pageHeadEnd   = "<!-- /page-head -->"

	maxDescription = 300
	maxClipTitle   = 100 // MAX_CLIP_TITLE in web/src/lib/clip.ts
	// The page also works without its details, so a slow database must not hold it back.
	pageLookupTimeout = 2 * time.Second
)

var clipTimesRe = regexp.MustCompile(`^(\d{1,6})-(\d{1,6})$`)

// pageHead is what search engines and link previews read about a page. They mostly don't run the
// website's code, so the server has to write it into the HTML.
type pageHead struct {
	status      int
	title       string
	description string
	path        string // the address search engines should list, with its query
	image       string
	largeImage  bool
	noIndex     bool
	data        any    // schema.org description of the page
	text        string // HTML with what the page shows after a click, such as its chapters
}

// servePage sends the website with the details of the page that was asked for.
func (s *Server) servePage(w http.ResponseWriter, r *http.Request, cleanPath string) {
	page, err := os.ReadFile(filepath.Join(s.staticDir, "index.html"))
	if err != nil {
		http.NotFound(w, r)
		return
	}
	head := s.headFor(r, cleanPath)
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	w.WriteHeader(head.status)
	_, _ = w.Write([]byte(head.insertInto(string(page), s.requestBaseURL(r))))
}

func defaultHead() pageHead {
	return pageHead{status: http.StatusOK, title: siteTitle, description: siteDescription, path: "/", image: siteImage}
}

// headFor knows the same addresses as the routes in web/src/App.tsx.
func (s *Server) headFor(r *http.Request, cleanPath string) pageHead {
	head := defaultHead()
	parts := strings.Split(strings.Trim(cleanPath, "/"), "/")
	first := strings.ToLower(parts[0])
	private := func() pageHead {
		head.noIndex = true
		return head
	}
	switch {
	case first == "" && len(parts) == 1:
		if page, err := strconv.Atoi(r.URL.Query().Get("page")); err == nil && page > 1 {
			head.path = "/?page=" + strconv.Itoa(page)
		}
		head.data = map[string]any{
			"@context": "https://schema.org", "@type": "WebSite",
			"name": siteName, "url": s.requestBaseURL(r) + "/",
		}
		return head
	case first == "tv" && len(parts) == 1:
		return head
	case first == "chat" && len(parts) == 1:
		head.title = "Chat Replay — " + siteName
		head.description = "Replay destiny.gg (DGG) chat from any date and time in the archive, without a video."
		head.path = "/chat"
		return head
	case (first == "live" || first == "tv-login") && len(parts) == 1:
		return private()
	case first == "watch" && len(parts) >= 2 && strings.EqualFold(parts[1], "custom") && (len(parts) == 2 || len(parts) == 4):
		return private()
	case first == "watch" && len(parts) == 2:
		return s.vodHead(r, parts[1], false)
	case (first == "watch" || first == "clip") && len(parts) == 3:
		switch strings.ToLower(parts[1]) {
		case "youtube", "yt":
			return s.vodHead(r, "yt:"+parts[2], first == "clip")
		case "kick":
			id := parts[2]
			// Kick clips use the YouTube id when there is one. Kick's own ids are UUIDs.
			if first == "clip" && len(id) != 36 {
				return s.vodHead(r, "yt:"+id, true)
			}
			return s.vodHead(r, "kick:"+id, first == "clip")
		}
	}
	return missingHead()
}

func missingHead() pageHead {
	head := defaultHead()
	head.status = http.StatusNotFound
	head.noIndex = true
	return head
}

func (s *Server) vodHead(r *http.Request, id string, clip bool) pageHead {
	ctx, cancel := context.WithTimeout(r.Context(), pageLookupTimeout)
	defer cancel()
	vod, err := s.store.GetVODDetail(ctx, id, "")
	if errors.Is(err, db.ErrNotFound) || (err == nil && vod == nil) {
		return missingHead()
	}
	if err != nil {
		slog.Warn("could not load the VOD for its page details", "id", id, "err", err)
		// Nothing is known about the page, so it must not claim to be the home page.
		head := defaultHead()
		head.path = ""
		return head
	}

	head := pageHead{
		status:      http.StatusOK,
		title:       vod.Title + " — " + siteName,
		description: vodDescription(vod),
		path:        vodPath(vod.ID),
		image:       siteImage,
	}
	if vod.Date != "" {
		head.title = fmt.Sprintf("%s (%s) — %s", vod.Title, vod.Date, siteName)
	}
	if strings.HasPrefix(vod.ThumbnailURL, "https://") {
		head.image, head.largeImage = vod.ThumbnailURL, true
	}
	if clip {
		clipHead(&head, vod, r.URL.Query())
		return head
	}
	base := s.requestBaseURL(r)
	head.data = vodData(vod, base, head.description)
	head.text = vodText(vod)
	return head
}

// clipHead names the clip in previews. Search engines list the whole VOD instead.
func clipHead(head *pageHead, vod *db.VODDetail, query url.Values) {
	title := strings.TrimSpace(query.Get("title"))
	if runes := []rune(title); len(runes) > maxClipTitle {
		title = string(runes[:maxClipTitle])
	}
	if title == "" {
		title = vod.Title
	}
	head.title = title + " — " + siteName + " clip"
	head.description = "Clip from " + vod.Title
	if day := longDay(vod.Date); day != "" {
		head.description += ", " + day
	}
	if m := clipTimesRe.FindStringSubmatch(query.Get("t")); m != nil {
		start, _ := strconv.Atoi(m[1])
		end, _ := strconv.Atoi(m[2])
		head.description += fmt.Sprintf(" (%s to %s)", clock(start), clock(end))
	}
	head.description += ", with synced DGG chat."
}

func vodDescription(vod *db.VODDetail) string {
	text := "Destiny VOD"
	if day := longDay(vod.Date); day != "" {
		text += " from " + day
	}
	text += " with synced DGG chat replay."
	// The topics name the people and subjects that viewers search for.
	sep := " Chapters: "
	seen := map[string]bool{}
	for _, ch := range vod.Chapters {
		topic := strings.Trim(strings.TrimSpace(ch.Topic), ". ")
		if topic == "" || seen[topic] || strings.EqualFold(ch.Subject, "AFK") {
			continue
		}
		if len([]rune(text+sep+topic)) > maxDescription {
			break
		}
		seen[topic] = true
		text += sep + topic
		sep = " · "
	}
	return text
}

func chapterName(ch db.Chapter) string {
	return strings.TrimSpace(strings.TrimSpace(ch.Subject) + " " + strings.TrimSpace(ch.Topic))
}

// vodData describes the video to Google, which can then show it and its chapters as a video result.
// It returns nil when something Google requires is missing.
func vodData(vod *db.VODDetail, base, description string) any {
	uploaded := vod.Date
	if vod.ChatStartMs != nil {
		uploaded = time.UnixMilli(*vod.ChatStartMs).UTC().Format(time.RFC3339)
	}
	if vod.Title == "" || uploaded == "" || !strings.HasPrefix(vod.ThumbnailURL, "https://") {
		return nil
	}
	address := base + vodPath(vod.ID)
	video := map[string]any{
		"@context":     "https://schema.org",
		"@type":        "VideoObject",
		"name":         vod.Title,
		"description":  description,
		"thumbnailUrl": vod.ThumbnailURL,
		"uploadDate":   uploaded,
		"url":          address,
	}
	if vod.Source == "youtube" {
		video["embedUrl"] = "https://www.youtube.com/embed/" + url.PathEscape(vod.ExternalID)
	}
	// The length of a stream that is still running changes, and so do its chapters.
	if vod.IsLive || vod.DurationSec <= 0 {
		return video
	}
	video["duration"] = fmt.Sprintf("PT%dS", vod.DurationSec)
	clips := []map[string]any{}
	last := -1
	for _, ch := range vod.Chapters {
		name := chapterName(ch)
		// Google rejects two chapters with the same start.
		if name == "" || ch.StartSec <= last || ch.StartSec >= vod.DurationSec {
			continue
		}
		if len(clips) > 0 {
			clips[len(clips)-1]["endOffset"] = ch.StartSec
		}
		last = ch.StartSec
		clips = append(clips, map[string]any{
			"@type": "Clip", "name": name, "startOffset": ch.StartSec, "endOffset": vod.DurationSec,
			"url": address + "?t=" + strconv.Itoa(ch.StartSec),
		})
	}
	if len(clips) > 0 {
		video["hasPart"] = clips
	}
	return video
}

// vodText is the chapter list, which the website only adds to the page once a viewer opens it.
func vodText(vod *db.VODDetail) string {
	if len(vod.Chapters) == 0 {
		return ""
	}
	var b strings.Builder
	b.WriteString("<section id=\"page-text\" hidden>\n<h2>Chapters of " + html.EscapeString(vod.Title) + "</h2>\n<ol>\n")
	for _, ch := range vod.Chapters {
		fmt.Fprintf(&b, "<li><a href=\"%s?t=%d\">%s %s</a></li>\n",
			html.EscapeString(vodPath(vod.ID)), ch.StartSec, clock(ch.StartSec), html.EscapeString(chapterName(ch)))
	}
	b.WriteString("</ol>\n</section>\n")
	return b.String()
}

func (h pageHead) insertInto(page, base string) string {
	start := strings.Index(page, pageHeadStart)
	end := strings.Index(page, pageHeadEnd)
	if start < 0 || end < start {
		return page
	}
	absolute := func(address string) string {
		if strings.HasPrefix(address, "/") {
			return base + address
		}
		return address
	}
	var b strings.Builder
	tag := func(kind, name, content string) {
		fmt.Fprintf(&b, "<meta %s=\"%s\" content=\"%s\" />\n    ", kind, name, html.EscapeString(content))
	}
	fmt.Fprintf(&b, "<title>%s</title>\n    ", html.EscapeString(h.title))
	tag("name", "description", h.description)
	if h.noIndex {
		tag("name", "robots", "noindex")
	} else if h.path != "" {
		fmt.Fprintf(&b, "<link rel=\"canonical\" href=\"%s\" />\n    ", html.EscapeString(base+h.path))
		tag("property", "og:url", base+h.path)
	}
	card := "summary"
	if h.largeImage {
		card = "summary_large_image"
	}
	tag("property", "og:type", "website")
	tag("property", "og:site_name", siteName)
	tag("property", "og:title", h.title)
	tag("property", "og:description", h.description)
	tag("property", "og:image", absolute(h.image))
	tag("name", "twitter:card", card)
	tag("name", "twitter:title", h.title)
	tag("name", "twitter:description", h.description)
	tag("name", "twitter:image", absolute(h.image))
	if h.data != nil {
		// Marshal escapes <, > and &, so a title can't end the script.
		if data, err := json.Marshal(h.data); err == nil {
			fmt.Fprintf(&b, "<script type=\"application/ld+json\">%s</script>\n    ", data)
		}
	}
	out := page[:start] + strings.TrimRight(b.String(), " \n") + page[end+len(pageHeadEnd):]
	if h.text != "" {
		if at := strings.LastIndex(out, "</body>"); at >= 0 {
			out = out[:at] + h.text + out[at:]
		}
	}
	return out
}

func longDay(date string) string {
	day, err := time.Parse("2006-01-02", date)
	if err != nil {
		return ""
	}
	return day.Format("2 January 2006")
}

func clock(sec int) string {
	return fmt.Sprintf("%d:%02d:%02d", sec/3600, sec/60%60, sec%60)
}
