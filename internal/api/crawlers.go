package api

import (
	"context"
	"encoding/xml"
	"net/http"
	"net/url"
	"strings"

	"github.com/Qwal-1/omnivods/internal/db"
)

// Pages load their VODs from /api/vods, so crawlers that run the page need it. The longest matching
// rule wins. Chat and everything that loads a provider or the database more stays closed.
const robotsRules = `User-agent: *
Allow: /
Allow: /api/vods
Disallow: /api/vods/*/chat-activity
Disallow: /api/
`

// maxSitemapVODs leaves room for the home page in the 50,000 addresses that one sitemap may hold.
const maxSitemapVODs = 49_999

// vodPath is the one address search engines should list for a VOD. The website links to it too
// (buildVodPath in web/src/lib/customVodUrl.ts).
func vodPath(id string) string {
	source, externalID, ok := strings.Cut(id, ":")
	if ok && externalID != "" {
		switch source {
		case "yt":
			return "/watch/youtube/" + url.PathEscape(externalID)
		case "kick":
			return "/watch/kick/" + url.PathEscape(externalID)
		}
	}
	return "/watch/" + url.PathEscape(id)
}

// noIndexMiddleware keeps API answers out of search results. Crawlers may still read them to draw a page.
func noIndexMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Robots-Tag", "noindex")
		next.ServeHTTP(w, r)
	})
}

func (s *Server) handleRobotsTxt(w http.ResponseWriter, r *http.Request) {
	base := s.requestBaseURL(r)
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "public, max-age=3600")
	_, _ = w.Write([]byte(robotsRules + "\nSitemap: " + base + "/sitemap.xml\n"))
}

type sitemapURLSet struct {
	XMLName xml.Name     `xml:"urlset"`
	Xmlns   string       `xml:"xmlns,attr"`
	URLs    []sitemapURL `xml:"url"`
}

type sitemapURL struct {
	Loc        string `xml:"loc"`
	LastMod    string `xml:"lastmod,omitempty"`
	ChangeFreq string `xml:"changefreq,omitempty"`
	Priority   string `xml:"priority,omitempty"`
}

type sitemapLister interface {
	ListSitemapVODs(ctx context.Context, limit int) ([]db.SitemapVOD, error)
}

func (s *Server) handleSitemapXML(w http.ResponseWriter, r *http.Request) {
	base := s.requestBaseURL(r)

	var entries []db.SitemapVOD
	if sl, ok := s.store.(sitemapLister); ok {
		var err error
		entries, err = sl.ListSitemapVODs(r.Context(), maxSitemapVODs)
		if err != nil {
			writeServerErr(w, http.StatusInternalServerError, "internal server error", err)
			return
		}
	} else {
		items, _, err := s.store.ListVODs(r.Context(), db.ListVODsParams{Limit: 100})
		if err != nil {
			writeServerErr(w, http.StatusInternalServerError, "internal server error", err)
			return
		}
		entries = make([]db.SitemapVOD, 0, len(items))
		for _, it := range items {
			entries = append(entries, db.SitemapVOD{ID: it.ID, Date: it.Date, UpdatedAt: it.UpdatedAt})
		}
	}

	urls := make([]sitemapURL, 0, len(entries)+1)
	urls = append(urls, sitemapURL{
		Loc:        base + "/",
		ChangeFreq: "hourly",
		Priority:   "1.0",
	})
	for _, it := range entries {
		lastMod := ""
		if !it.UpdatedAt.IsZero() {
			lastMod = it.UpdatedAt.UTC().Format("2006-01-02")
		} else if it.Date != "" {
			lastMod = it.Date
		}
		urls = append(urls, sitemapURL{
			Loc:        base + vodPath(it.ID),
			LastMod:    lastMod,
			ChangeFreq: "weekly",
			Priority:   "0.7",
		})
	}

	w.Header().Set("Content-Type", "application/xml; charset=utf-8")
	w.Header().Set("Cache-Control", "public, max-age=900")
	_, _ = w.Write([]byte(xml.Header))
	_ = xml.NewEncoder(w).Encode(sitemapURLSet{
		Xmlns: "http://www.sitemaps.org/schemas/sitemap/0.9",
		URLs:  urls,
	})
}
