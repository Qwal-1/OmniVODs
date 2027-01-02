package api

import (
	"context"
	"encoding/json"
	"encoding/xml"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"

	"github.com/Qwal-1/omnivods/internal/auth"
	"github.com/Qwal-1/omnivods/internal/chat"
	"github.com/Qwal-1/omnivods/internal/config"
	"github.com/Qwal-1/omnivods/internal/db"
	"github.com/Qwal-1/omnivods/internal/kick"
	"github.com/Qwal-1/omnivods/internal/sheets"
	"github.com/Qwal-1/omnivods/internal/sync"
	"github.com/Qwal-1/omnivods/internal/youtube"
)

type UIDefaults struct {
	ChatActivity         bool   `json:"chatActivity"`
	ChatDelaySec         int    `json:"chatDelaySec"`
	ChatMaxLines         int    `json:"chatMaxLines"`
	ChatShowTimestamps   bool   `json:"chatShowTimestamps"`
	ChatHighlightDestiny bool   `json:"chatHighlightDestiny"`
	ChatHideNsfw         bool   `json:"chatHideNsfw"`
	ChatHideNsfl         bool   `json:"chatHideNsfl"`
	ChapterBarPos        string `json:"chapterBarPos"`
}

func DefaultUIDefaults() UIDefaults {
	return UIDefaults{
		ChatDelaySec:         2,
		ChatMaxLines:         180,
		ChatShowTimestamps:   false,
		ChatHighlightDestiny: true,
		ChatHideNsfw:         false,
		ChatHideNsfl:         false,
		ChapterBarPos:        "sidebar",
	}
}

type Server struct {
	activityCache          activityCache
	replayTimings          *replayTimings
	activityBudget         int64
	nextActivityImport     time.Time // owned by the single activity worker
	retentionDays          int
	store             db.Store
	chatSvc           *chat.Service
	assets            *chat.AssetsCache
	syncer            *sync.Syncer
	authMgr           *auth.Manager
	kickCache         *kick.Cache
	ytStoryboards     *youtube.StoryboardCache
	traffic           *TrafficTracker
	staticDir         string
	publicBaseURL     string
	allowedOrigin     string
	trustProxyHeaders      bool
	trustCloudflareHeaders bool
	siteContact       string
	siteContactURL    string
	defaults          UIDefaults
	shutdownCtx       context.Context
}

type RouterOptions struct {
	RetentionDays          int
	ShutdownCtx            context.Context
	StaticDir              string
	PublicBaseURL     string
	AllowedOrigin     string
	TrustProxyHeaders      bool
	TrustCloudflareHeaders bool
	DisableRateLimit  bool
	SiteContact       string
	SiteContactURL    string
	Defaults          *UIDefaults
}

func NewRouter(
	store db.Store,
	chatSvc *chat.Service,
	assets *chat.AssetsCache,
	syncer *sync.Syncer,
	authMgr *auth.Manager,
	kickCache *kick.Cache,
	opts RouterOptions,
) http.Handler {
	if authMgr == nil {
		authMgr = auth.NewManager(store, config.Config{})
	}
	if kickCache == nil {
		kickCache = kick.NewCache(nil)
	}

	defaults := DefaultUIDefaults()
	if opts.Defaults != nil {
		defaults = *opts.Defaults
	}

	s := &Server{
		retentionDays:          opts.RetentionDays,
		activityBudget:         activityBudgetBytes(),
		store:             store,
		chatSvc:           chatSvc,
		assets:            assets,
		syncer:            syncer,
		authMgr:           authMgr,
		kickCache:         kickCache,
		ytStoryboards:     youtube.NewStoryboardCache(nil),
		traffic:           NewTrafficTracker(),
		staticDir:         opts.StaticDir,
		publicBaseURL:     strings.TrimRight(strings.TrimSpace(opts.PublicBaseURL), "/"),
		allowedOrigin:     strings.TrimRight(strings.TrimSpace(opts.AllowedOrigin), "/"),
		trustProxyHeaders:      opts.TrustProxyHeaders,
		trustCloudflareHeaders: opts.TrustCloudflareHeaders,
		siteContact:       strings.TrimSpace(opts.SiteContact),
		siteContactURL:    strings.TrimSpace(opts.SiteContactURL),
		defaults:          defaults,
		shutdownCtx:       opts.ShutdownCtx,
	}
	s.traffic.StartFlusher(opts.ShutdownCtx, store)
	if opts.ShutdownCtx != nil {
		chatArchiver := newLiveChatArchiver(s.store)
		if s.chatSvc != nil {
			s.chatSvc.SetLiveCoverage(chatArchiver.CoversLiveBucket)
		}
		if pg, ok := store.(*db.PostgresStore); ok && generation() && chatSvc != nil && assets != nil {
			if requestedOnly() {
				s.replayTimings = &replayTimings{}
			}
			chatArchiver.queueLive = pg.QueueLiveActivity
			go s.runActivity(opts.ShutdownCtx, pg)
		}
		chatArchiver.Start(opts.ShutdownCtx)
		globalLiveChatHub.StartArchiver(
			opts.ShutdownCtx,
			func(poll db.DggPoll) {
				saveCtx, cancel := context.WithTimeout(opts.ShutdownCtx, 5*time.Second)
				defer cancel()
				if err := s.store.UpsertDggPoll(saveCtx, poll); err != nil {
					slog.Warn("save archived dgg poll failed", "id", poll.ID, "completed", poll.Completed, "err", err)
					return
				}
				if poll.Completed {
					slog.Info("archived completed dgg poll", "id", poll.ID, "question", poll.Question, "votes", poll.TotalVotes)
				} else {
					slog.Debug("archived active dgg poll", "id", poll.ID, "question", poll.Question)
				}
			},
			chatArchiver.OnMessage,
			chatArchiver.OnConnected,
			chatArchiver.OnDisconnected,
		)
	}

	activityRL := NewRateLimiter(4, 2, opts.TrustProxyHeaders, opts.TrustCloudflareHeaders)
	readRL := NewRateLimiter(120, 40, opts.TrustProxyHeaders, opts.TrustCloudflareHeaders)
	chatRL := NewRateLimiter(60, 20, opts.TrustProxyHeaders, opts.TrustCloudflareHeaders)
	upstreamRL := NewRateLimiter(20, 10, opts.TrustProxyHeaders, opts.TrustCloudflareHeaders)
	authRL := NewRateLimiter(15, 5, opts.TrustProxyHeaders, opts.TrustCloudflareHeaders)
	// Every page load calls /auth/me, and a TV waiting for sign-in polls every
	// auth.DevicePollIntervalSec. Separate budgets keep several tabs or a waiting TV from
	// using up the strict sign-in allowance shared by devices behind one IP.
	sessionRL := NewRateLimiter(120, 40, opts.TrustProxyHeaders, opts.TrustCloudflareHeaders)
	devicePollRL := NewRateLimiter(60, 10, opts.TrustProxyHeaders, opts.TrustCloudflareHeaders)
	if !opts.DisableRateLimit {
		activityRL.StartSweeper(opts.ShutdownCtx)
		readRL.StartSweeper(opts.ShutdownCtx)
		chatRL.StartSweeper(opts.ShutdownCtx)
		upstreamRL.StartSweeper(opts.ShutdownCtx)
		authRL.StartSweeper(opts.ShutdownCtx)
		sessionRL.StartSweeper(opts.ShutdownCtx)
		devicePollRL.StartSweeper(opts.ShutdownCtx)
	}

	applyRL := func(rl *RateLimiter) func(http.Handler) http.Handler {
		if opts.DisableRateLimit {
			return func(next http.Handler) http.Handler { return next }
		}
		return rl.Middleware
	}

	r := chi.NewRouter()
	r.Use(middleware.Recoverer)
	r.Use(middleware.Compress(2))
	r.Use(securityHeadersMiddleware)
	r.Use(s.corsMiddleware)

	r.Route("/api", func(api chi.Router) {
		api.Use(s.trafficMiddleware)

		api.Get("/health", s.handleHealth)

		// Auth endpoints
		api.Group(func(g chi.Router) {
			g.Use(middleware.Timeout(25 * time.Second))
			g.With(applyRL(sessionRL), s.optionalAuthMiddleware).Get("/auth/me", s.handleAuthMe)
			g.With(applyRL(devicePollRL), maxBodyBytesMiddleware(4<<10)).Post("/auth/device/poll", s.handleDevicePoll)
		})
		api.Group(func(g chi.Router) {
			g.Use(middleware.Timeout(25 * time.Second))
			g.Use(applyRL(authRL))
			g.Get("/auth/login/{provider}", s.handleAuthLogin)
			g.Get("/auth/callback/{provider}", s.handleAuthCallback)
			g.Post("/auth/logout", s.handleAuthLogout)
			g.Post("/auth/device/start", s.handleDeviceStart)
			g.With(s.optionalAuthMiddleware, maxBodyBytesMiddleware(4<<10)).Post("/auth/device/approve", s.handleDeviceApprove)
		})

		// General VOD reads & DGG assets
		api.Group(func(g chi.Router) {
			g.Use(middleware.Timeout(25 * time.Second))
			g.Use(applyRL(readRL))
			g.With(s.optionalAuthMiddleware).Get("/vods", s.handleListVODs)
			g.With(s.optionalAuthMiddleware, maxBodyBytesMiddleware(64<<10)).Post("/vods/query", s.handleQueryVODs)
			g.With(s.optionalAuthMiddleware).Get("/vods/{id}", s.handleGetVOD)
			g.With(s.optionalAuthMiddleware).Get("/vods/{id}/chat-activity", s.handleActivity)
			g.With(applyRL(activityRL), s.optionalAuthMiddleware).Post("/vods/{id}/chat-activity", s.handleActivity)
			g.Get("/vods/{id}/chapters", s.handleGetVODChapters)
			g.Get("/dgg/emotes", s.handleEmotes)
			g.Get("/dgg/flairs", s.handleFlairs)
			g.Get("/dgg/live", s.handleDggLive)

			// Per-user mutations (authenticated; body size capped at 64 KB)
			g.With(s.optionalAuthMiddleware, maxBodyBytesMiddleware(64<<10)).Patch("/vods/{id}/progress", s.handleUpdateVODProgress)
			g.With(s.optionalAuthMiddleware, maxBodyBytesMiddleware(256<<10)).Post("/user/progress/merge", s.handleMergeUserProgress)
			g.With(s.optionalAuthMiddleware, maxBodyBytesMiddleware(64<<10)).Patch("/vods/{id}/sync", s.handleUpdateVODSync)
			g.With(s.optionalAuthMiddleware, maxBodyBytesMiddleware(16<<10)).Put("/me/preferences", s.handleUpdatePreferences)
		})

		// Chat & search
		api.Group(func(g chi.Router) {
			g.Use(middleware.Timeout(25 * time.Second))
			g.Use(applyRL(chatRL))
			g.Get("/chat", s.handleGetChat)
			g.Get("/chat/search", s.handleSearchChat)
			g.Get("/chat/user-recent", s.handleUserRecentChat)
			g.Get("/polls", s.handleGetDggPolls)
		})

		api.With(applyRL(chatRL), s.optionalAuthMiddleware).Get("/chat-activity/events", s.activityEvents)
		// Long-lived Live DGG Chat SSE stream (no request timeout)
		api.With(applyRL(chatRL)).Get("/dgg/chat/stream", s.handleDggLiveChatStream)

		// Upstream-proxying endpoints (Kick playback/manifest + Custom VOD resolver)
		api.Group(func(g chi.Router) {
			g.Use(middleware.Timeout(25 * time.Second))
			g.Use(applyRL(upstreamRL))
			g.With(maxBodyBytesMiddleware(16<<10)).Post("/vods/custom", s.handleCreateCustomVOD)
			g.Get("/kick/stitch/manifest.m3u8", s.handleKickStitchManifest)
			g.Get("/kick/stitch/variant.m3u8", s.handleKickStitchVariant)
			g.Get("/kick/{uuid}/playback", s.handleKickPlayback)
			g.Get("/kick/{uuid}/storyboard", s.handleKickStoryboard)
			g.Get("/kick/{uuid}/manifest.m3u8", s.handleKickManifest)
			g.Get("/youtube/{id}/storyboard", s.handleYouTubeStoryboard)
		})

		// Admin-only endpoints (rate-limited to protect ADMIN_SECRET)
		api.Group(func(g chi.Router) {
			g.Use(applyRL(authRL))
			g.Use(s.optionalAuthMiddleware)
			g.Use(s.requireAdminMiddleware)
			g.Post("/sync", s.handleTriggerSync)
			g.Get("/sync/status", s.handleSyncStatus)
			g.Get("/admin/stats", s.handleAdminStats)
		})
	})

	r.Get("/robots.txt", s.handleRobotsTxt)
	r.Get("/sitemap.xml", s.handleSitemapXML)
	handleTvApk := func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		http.Redirect(w, r, "https://github.com/Qwal-1/OmniVODs-TV/releases/latest/download/omnivods-tv.apk", http.StatusFound)
	}
	r.Get("/tv.apk", handleTvApk)
	r.Head("/tv.apk", handleTvApk)

	if opts.StaticDir != "" {
		r.NotFound(s.handleSPA)
	}

	return r
}

func (s *Server) optionalAuthMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		user, err := s.authMgr.AuthenticateRequest(r)
		if err != nil {
			// Answering as a guest would show an account's saved positions as 0, and the page
			// would then save over them.
			w.Header().Set("Cache-Control", "no-store")
			writeServerErr(w, http.StatusServiceUnavailable, "could not check the session", err)
			return
		}
		if user != nil {
			r = r.WithContext(auth.WithUser(r.Context(), user))
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) requireAdminMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.authMgr.CheckAdminBearer(r) {
			next.ServeHTTP(w, r)
			return
		}
		user := auth.UserFromContext(r.Context())
		if user == nil {
			writeErr(w, http.StatusUnauthorized, "authentication required")
			return
		}
		if !user.IsAdmin {
			writeErr(w, http.StatusForbidden, "admin privileges required")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) handleAuthMe(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	defaults := s.defaults
	defaults.ChatActivity = s.activityAllowed(r)
	resp := map[string]any{
		"user":      auth.UserFromContext(r.Context()),
		"providers": s.authMgr.EnabledProviders(),
		"defaults":  defaults,
	}
	if s.siteContact != "" {
		resp["siteContact"] = s.siteContact
	}
	if s.siteContactURL != "" {
		resp["siteContactUrl"] = s.siteContactURL
	}
	writeJSON(w, http.StatusOK, resp)
}

// preferenceChoices lists the known values of preferences that are one of a few words. Others are ignored.
// The palettes are those of web/src/lib/palettes.ts.
var preferenceChoices = map[string][]string{
	"chapterBarPos":  {"video", "sidebar"},
	"chatSide":       {"left", "right"},
	"theme":          {"dark", "light"},
	"palette":        {"blue-violet", "black", "midnight", "sky", "peach", "lilac", "mint", "rose"},
	"playerControls": {"pill", "row"},
	"eyes":           {"moving", "still"},
	"corners":        {"round", "square"},
}

func (s *Server) handleUpdatePreferences(w http.ResponseWriter, r *http.Request) {
	user := auth.UserFromContext(r.Context())
	if user == nil {
		writeErr(w, http.StatusUnauthorized, "authentication required")
		return
	}
	var raw map[string]any
	if err := json.NewDecoder(r.Body).Decode(&raw); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid json body")
		return
	}
	clean := make(map[string]any)
	for _, k := range []string{"showTimestamps", "hideDggBadges", "highlightDestiny", "hideNsfw", "hideNsfl", "hideSpoilers", "harshIgnore", "heatmapVisible", "heatmapMarkers"} {
		if v, ok := raw[k]; ok {
			if b, ok := v.(bool); ok {
				clean[k] = b
			}
		}
	}
	for _, k := range []string{"chatHighlights", "ignoredUsers", "ignoredKeywords"} {
		if v, ok := raw[k]; ok {
			if str, ok := v.(string); ok {
				clean[k] = truncateUTF8Bytes(str, 1000)
			}
		}
	}
	for key, limit := range map[string]int{"heatmapEmoteCount": 10, "heatmapDotCount": 15} {
		if n, ok := raw[key].(float64); ok && n >= 0 && n <= float64(limit) && n == float64(int(n)) {
			clean[key] = int(n)
		}
	}
	if v, ok := raw["maxLines"]; ok {
		if f, ok := v.(float64); ok {
			n := int(f)
			if n < 20 {
				n = 20
			} else if n > 500 {
				n = 500
			}
			clean["maxLines"] = n
		}
	}
	// Percent of the sizes on destiny.gg. web/src/lib/chatSize.ts has the same limits.
	for _, key := range []string{"chatFontSize", "chatEmoteSize", "chatOnlyFontSize", "chatOnlyEmoteSize"} {
		if f, ok := raw[key].(float64); ok {
			clean[key] = int(min(max(f, 50), 300))
		}
	}
	for key, allowed := range preferenceChoices {
		if str, ok := raw[key].(string); ok && slices.Contains(allowed, str) {
			clean[key] = str
		}
	}
	if v, ok := raw["chatWidth"]; ok {
		if f, ok := v.(float64); ok {
			n := int(f)
			if n <= 0 {
				clean["chatWidth"] = 0
			} else {
				if n < 180 {
					n = 180
				} else if n > 1600 {
					n = 1600
				}
				clean["chatWidth"] = n
			}
		}
	}
	if len(clean) == 0 {
		writeJSON(w, http.StatusOK, map[string]any{"preferences": user.Preferences})
		return
	}
	merged, err := s.store.UpdateUserPreferences(r.Context(), user.ID, clean)
	if err != nil {
		writeServerErr(w, http.StatusInternalServerError, "failed to update preferences", err)
		return
	}
	s.authMgr.InvalidateUserSessions(user.ID)
	writeJSON(w, http.StatusOK, map[string]any{"preferences": merged})
}

func (s *Server) handleAuthLogin(w http.ResponseWriter, r *http.Request) {
	provider := strings.ToLower(strings.TrimSpace(chi.URLParam(r, "provider")))
	returnTo := r.URL.Query().Get("returnTo")
	redirectURL, err := s.authMgr.BeginLogin(w, r, provider, returnTo)
	if errors.Is(err, auth.ErrProviderNotFound) {
		writeErr(w, http.StatusNotFound, "oauth provider not enabled")
		return
	}
	if err != nil {
		slog.Warn("oauth begin failed", "provider", provider, "err", err)
		writeErr(w, http.StatusInternalServerError, "failed to start login")
		return
	}
	http.Redirect(w, r, redirectURL, http.StatusFound)
}

func (s *Server) handleAuthCallback(w http.ResponseWriter, r *http.Request) {
	provider := strings.ToLower(strings.TrimSpace(chi.URLParam(r, "provider")))
	if errParam := strings.TrimSpace(r.URL.Query().Get("error")); errParam != "" {
		http.Redirect(w, r, "/?authError="+url.QueryEscape(errParam), http.StatusFound)
		return
	}
	code := r.URL.Query().Get("code")
	state := r.URL.Query().Get("state")

	_, returnTo, err := s.authMgr.CompleteCallback(w, r, provider, code, state)
	if err != nil {
		slog.Warn("oauth callback failed", "provider", provider, "err", err)
		http.Redirect(w, r, "/?authError=login_failed", http.StatusFound)
		return
	}
	http.Redirect(w, r, returnTo, http.StatusFound)
}

func (s *Server) handleAuthLogout(w http.ResponseWriter, r *http.Request) {
	s.authMgr.Logout(w, r)
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleDeviceStart(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	res, err := s.authMgr.StartDevicePairing(s.requestBaseURL(r))
	if err != nil {
		writeServerErr(w, http.StatusInternalServerError, "failed to start device login", err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleDeviceApprove(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	user := auth.UserFromContext(r.Context())
	if user == nil {
		writeErr(w, http.StatusUnauthorized, "authentication required")
		return
	}
	var body struct {
		UserCode string `json:"userCode"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid json body")
		return
	}
	err := s.authMgr.ApproveDevicePairing(body.UserCode, user)
	if errors.Is(err, auth.ErrDeviceCodeInvalid) {
		writeErr(w, http.StatusNotFound, "pairing code is invalid or expired")
		return
	}
	if errors.Is(err, auth.ErrDeviceCodeUsed) {
		writeErr(w, http.StatusConflict, "pairing code was already approved")
		return
	}
	if err != nil {
		writeServerErr(w, http.StatusInternalServerError, "failed to approve device login", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"status": "approved"})
}

func (s *Server) handleDevicePoll(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	var body struct {
		DeviceCode string `json:"deviceCode"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid json body")
		return
	}
	status, user, err := s.authMgr.PollDevicePairing(r.Context(), w, body.DeviceCode)
	if err != nil {
		writeServerErr(w, http.StatusInternalServerError, "failed to poll device login", err)
		return
	}
	resp := map[string]any{"status": status}
	if user != nil {
		resp["user"] = user
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) requestBaseURL(r *http.Request) string {
	if s.publicBaseURL != "" {
		return s.publicBaseURL
	}
	scheme := "http"
	if r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https") {
		scheme = "https"
	}
	return scheme + "://" + r.Host
}

func (s *Server) handleRobotsTxt(w http.ResponseWriter, r *http.Request) {
	base := s.requestBaseURL(r)
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "public, max-age=3600")
	_, _ = w.Write([]byte("User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: " + base + "/sitemap.xml\n"))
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
		entries, err = sl.ListSitemapVODs(r.Context(), 500)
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
			Loc:        base + "/watch/" + url.PathEscape(it.ID),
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

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	if err := s.store.Ping(r.Context()); err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"status": "degraded", "error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func normalizeWatchStatus(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "unwatched", "in_progress", "watched":
		return strings.ToLower(strings.TrimSpace(raw))
	default:
		return ""
	}
}

func (s *Server) handleListVODs(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	limit, _ := strconv.Atoi(q.Get("limit"))
	offset, _ := strconv.Atoi(q.Get("offset"))

	userID := ""
	isAdmin := false
	if u := auth.UserFromContext(r.Context()); u != nil {
		userID = u.ID
		isAdmin = u.IsAdmin
	}

	var categories []string
	for _, part := range strings.Split(q.Get("cat"), ",") {
		part = strings.TrimSpace(part)
		if part != "" {
			categories = append(categories, part)
		}
	}
	hasChapters := q.Get("chapters") == "1" || strings.EqualFold(q.Get("chapters"), "true")
	hasChat := q.Get("chat") == "1" || strings.EqualFold(q.Get("chat"), "true")

	items, total, err := s.store.ListVODs(r.Context(), db.ListVODsParams{
		Query:        q.Get("q"),
		Source:       q.Get("source"),
		UserID:       userID,
		IncludeStats: isAdmin,
		DateFrom:     strings.TrimSpace(q.Get("from")),
		DateTo:       strings.TrimSpace(q.Get("to")),
		Categories:   categories,
		HasChapters:  hasChapters,
		HasChat:      hasChat,
		WatchStatus:  normalizeWatchStatus(q.Get("watch")),
		Sort:         strings.TrimSpace(q.Get("sort")),
		Limit:        limit,
		Offset:       offset,
	})
	if err != nil {
		writeServerErr(w, http.StatusInternalServerError, "internal server error", err)
		return
	}
	if items == nil {
		items = []db.VODListItem{}
	}
	setPublicOrPrivateVODCache(w, r, userID != "")
	writeJSON(w, http.StatusOK, map[string]any{
		"items": items,
		"total": total,
	})
}

func (s *Server) handleQueryVODs(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Q             string                 `json:"q"`
		Source        string                 `json:"source"`
		From          string                 `json:"from"`
		To            string                 `json:"to"`
		Categories    []string               `json:"categories"`
		HasChapters   bool                   `json:"hasChapters"`
		HasChat       bool                   `json:"hasChat"`
		Watch         string                 `json:"watch"`
		Sort          string                 `json:"sort"`
		Limit         int                    `json:"limit"`
		Offset        int                    `json:"offset"`
		GuestProgress []db.GuestProgressItem `json:"guestProgress"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid json body")
		return
	}

	userID := ""
	isAdmin := false
	if u := auth.UserFromContext(r.Context()); u != nil {
		userID = u.ID
		isAdmin = u.IsAdmin
	}

	var categories []string
	for _, cat := range body.Categories {
		cat = strings.TrimSpace(cat)
		if cat != "" {
			categories = append(categories, cat)
		}
	}

	var guestProgress []db.GuestProgressItem
	if userID == "" && len(body.GuestProgress) > 0 {
		const maxGuestEntries = 500
		capLen := len(body.GuestProgress)
		if capLen > maxGuestEntries {
			capLen = maxGuestEntries
		}
		seen := make(map[string]struct{}, capLen)
		guestProgress = make([]db.GuestProgressItem, 0, capLen)
		for _, item := range body.GuestProgress[:capLen] {
			vodID := strings.TrimSpace(item.VODID)
			if vodID == "" {
				continue
			}
			if _, dup := seen[vodID]; dup {
				continue
			}
			seen[vodID] = struct{}{}
			sec := item.WatchedSec
			if sec < 0 {
				sec = 0
			}
			guestProgress = append(guestProgress, db.GuestProgressItem{
				VODID:      vodID,
				WatchedSec: sec,
				Completed:  item.Completed,
			})
		}
	}

	items, total, err := s.store.ListVODs(r.Context(), db.ListVODsParams{
		Query:         body.Q,
		Source:        strings.TrimSpace(body.Source),
		UserID:        userID,
		IncludeStats:  isAdmin,
		DateFrom:      strings.TrimSpace(body.From),
		DateTo:        strings.TrimSpace(body.To),
		Categories:    categories,
		HasChapters:   body.HasChapters,
		HasChat:       body.HasChat,
		WatchStatus:   normalizeWatchStatus(body.Watch),
		GuestProgress: guestProgress,
		Sort:          strings.TrimSpace(body.Sort),
		Limit:         body.Limit,
		Offset:        body.Offset,
	})
	if err != nil {
		writeServerErr(w, http.StatusInternalServerError, "internal server error", err)
		return
	}
	if items == nil {
		items = []db.VODListItem{}
	}
	w.Header().Set("Cache-Control", "private, no-store")
	writeJSON(w, http.StatusOK, map[string]any{
		"items": items,
		"total": total,
	})
}

func setPublicOrPrivateVODCache(w http.ResponseWriter, r *http.Request, authenticated bool) {
	if authenticated {
		w.Header().Set("Cache-Control", "private, no-store")
		return
	}
	if cookie, err := r.Cookie(auth.SessionCookieName); err == nil && strings.TrimSpace(cookie.Value) != "" {
		w.Header().Set("Cache-Control", "private, no-store")
		return
	}
	w.Header().Set("Cache-Control", "public, max-age=30, stale-while-revalidate=60")
	w.Header().Add("Vary", "Cookie")
}

func ifNoneMatchMatches(headerVal, etag string) bool {
	if headerVal == "" || etag == "" {
		return false
	}
	for _, part := range strings.Split(headerVal, ",") {
		cand := strings.TrimSpace(part)
		if cand == "*" || cand == etag || strings.TrimPrefix(cand, "W/") == etag {
			return true
		}
	}
	return false
}

func (s *Server) handleGetVOD(w http.ResponseWriter, r *http.Request) {
	rawID := chi.URLParam(r, "id")
	id, err := url.PathUnescape(rawID)
	if err != nil {
		id = rawID
	}

	userID := ""
	if u := auth.UserFromContext(r.Context()); u != nil {
		userID = u.ID
	}

	detail, err := s.store.GetVODDetail(r.Context(), id, userID)
	if errors.Is(err, db.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "vod not found")
		return
	}
	if err != nil {
		writeServerErr(w, http.StatusInternalServerError, "internal server error", err)
		return
	}

	// Only perform on-demand LWOD archive lookups when explicitly requested (?refresh=1)
	// so the initial page load returns immediately from Postgres and mounts the video player.
	wantRefresh := r.URL.Query().Get("refresh") == "1" || r.URL.Query().Get("refresh") == "true"
	if wantRefresh && len(detail.Chapters) == 0 && s.syncer != nil && detail.Date != "" {
		if s.syncer.LookupChaptersForVOD(r.Context(), detail) {
			if refreshed, err := s.store.GetVODDetail(r.Context(), id, userID); err == nil {
				detail = refreshed
			}
		}
	}

	setPublicOrPrivateVODCache(w, r, userID != "")
	writeJSON(w, http.StatusOK, detail)
}

func (s *Server) handleGetVODChapters(w http.ResponseWriter, r *http.Request) {
	rawID := chi.URLParam(r, "id")
	id, err := url.PathUnescape(rawID)
	if err != nil {
		id = rawID
	}
	chapters, err := s.store.GetVODChapters(r.Context(), id)
	if err != nil {
		writeServerErr(w, http.StatusInternalServerError, "internal server error", err)
		return
	}
	if chapters == nil {
		chapters = []db.Chapter{}
	}
	w.Header().Set("Cache-Control", "public, max-age=300")
	writeJSON(w, http.StatusOK, map[string]any{"chapters": chapters})
}

type syncUpdateRequest struct {
	ManualOffsetSec *int   `json:"manualOffsetSec"`
	ManualStartMs   *int64 `json:"manualStartMs"`
	ClearManual     bool   `json:"clearManual"`
	Scope           string `json:"scope"` // "user" (default) | "global" (admin only)
}

func (s *Server) handleUpdateVODSync(w http.ResponseWriter, r *http.Request) {
	rawID := chi.URLParam(r, "id")
	id, err := url.PathUnescape(rawID)
	if err != nil {
		id = rawID
	}

	user := auth.UserFromContext(r.Context())
	if user == nil {
		writeErr(w, http.StatusUnauthorized, "authentication required")
		return
	}

	var req syncUpdateRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON body")
		return
	}

	override := db.SyncOverride{
		ManualOffsetSec: req.ManualOffsetSec,
		ManualStartMs:   req.ManualStartMs,
		ClearManual:     req.ClearManual,
	}

	scope := strings.ToLower(strings.TrimSpace(req.Scope))
	var detail *db.VODDetail
	if scope == "global" {
		if !user.IsAdmin {
			writeErr(w, http.StatusForbidden, "admin privileges required for global chat sync")
			return
		}
		detail, err = s.store.UpdateVODSync(r.Context(), id, override)
	} else {
		detail, err = s.store.UpdateUserVODSync(r.Context(), user.ID, id, override)
	}
	if errors.Is(err, db.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "vod not found")
		return
	}
	if err != nil {
		writeServerErr(w, http.StatusInternalServerError, "internal server error", err)
		return
	}
	writeJSON(w, http.StatusOK, detail)
}

type progressUpdateRequest struct {
	WatchedSec int   `json:"watchedSec"`
	Completed  *bool `json:"completed,omitempty"`
	Clear      bool  `json:"clear,omitempty"`
}

type progressCompletionStore interface {
	SetUserVODCompleted(ctx context.Context, userID, vodID string, completed bool) error
	DeleteUserVODProgress(ctx context.Context, userID, vodID string) error
}

func (s *Server) handleUpdateVODProgress(w http.ResponseWriter, r *http.Request) {
	user := auth.UserFromContext(r.Context())
	if user == nil {
		writeErr(w, http.StatusUnauthorized, "authentication required")
		return
	}

	rawID := chi.URLParam(r, "id")
	id, err := url.PathUnescape(rawID)
	if err != nil {
		id = rawID
	}

	var req progressUpdateRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON body")
		return
	}

	if cs, ok := s.store.(progressCompletionStore); ok {
		if req.Clear || (req.Completed != nil && !*req.Completed) {
			if err := cs.DeleteUserVODProgress(r.Context(), user.ID, id); err != nil {
				writeServerErr(w, http.StatusInternalServerError, "internal server error", err)
				return
			}
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if req.Completed != nil && *req.Completed {
			if err := cs.SetUserVODCompleted(r.Context(), user.ID, id, true); err != nil {
				writeServerErr(w, http.StatusInternalServerError, "internal server error", err)
				return
			}
			w.WriteHeader(http.StatusNoContent)
			return
		}
	}

	if err := s.store.UpdateUserVODProgress(r.Context(), user.ID, id, req.WatchedSec); err != nil {
		writeServerErr(w, http.StatusInternalServerError, "internal server error", err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type mergeProgressRequest struct {
	Items []db.ProgressMergeItem `json:"items"`
}

func (s *Server) handleMergeUserProgress(w http.ResponseWriter, r *http.Request) {
	user := auth.UserFromContext(r.Context())
	if user == nil {
		writeErr(w, http.StatusUnauthorized, "authentication required")
		return
	}

	var req mergeProgressRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	if len(req.Items) > 500 {
		writeErr(w, http.StatusBadRequest, "too many progress items (max 500)")
		return
	}
	if err := s.store.MergeUserVODProgress(r.Context(), user.ID, req.Items); err != nil {
		writeServerErr(w, http.StatusInternalServerError, "internal server error", err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type customVODRequest struct {
	URL     string `json:"url"`
	StartMs *int64 `json:"startMs"`
}

var (
	kickUUIDRe    = regexp.MustCompile(`(?i)[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}`)
	kickChannelRe = regexp.MustCompile(`(?i)kick\.com/([^/?#]+)/videos/`)
)

// handleCreateCustomVOD resolves a one-off YouTube, Kick, or .m3u8 URL into an ephemeral
// VODDetail without persisting it to the library database. Real YouTube livestream VODs
// and Kick VODs automatically resolve their stream start timestamp for chat sync.
func (s *Server) handleCreateCustomVOD(w http.ResponseWriter, r *http.Request) {
	var req customVODRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	rawURL := strings.TrimSpace(req.URL)
	if rawURL == "" {
		writeErr(w, http.StatusBadRequest, "url is required")
		return
	}

	var vod db.VOD
	var linkedKick *db.KickVOD
	chapters := []db.Chapter{}

	if ytID := sheets.ExtractYouTubeID(rawURL); ytID != "" {
		// If this YouTube VOD is already in the library, reuse its start-time metadata in-memory (no chapters).
		if existing, err := s.store.GetVODDetail(r.Context(), "yt:"+ytID, ""); err == nil && existing != nil {
			detail := *existing
			detail.Chapters = []db.Chapter{}
			detail.SheetURL = ""
			detail.SheetID = ""
			detail.SheetGID = ""
			detail.SheetRow = 0
			if req.StartMs != nil {
				detail.ManualStartMs = req.StartMs
				chatStart, src := detail.ResolvedChatStart()
				detail.ChatStartMs = chatStart
				detail.StartTimeSource = src
			}
			writeJSON(w, http.StatusOK, detail)
			return
		}

		vod = db.VOD{
			ID:            "yt:" + ytID,
			Source:        "youtube",
			ExternalID:    ytID,
			Title:         "YouTube Video (" + ytID + ")",
			ThumbnailURL:  "https://i.ytimg.com/vi/" + ytID + "/hqdefault.jpg",
			ManualStartMs: req.StartMs,
		}
		if meta, err := youtube.FetchVideoMetadata(r.Context(), nil, ytID); err == nil && meta != nil {
			if meta.Title != "" {
				vod.Title = meta.Title
			}
			if meta.DurationSec > 0 {
				vod.DurationSec = meta.DurationSec
			}
			if meta.LiveStartMs != nil && vod.ManualStartMs == nil {
				vod.SheetStartMs = meta.LiveStartMs
			}
		} else if err != nil {
			slog.Debug("custom youtube metadata fetch failed", "id", ytID, "err", err)
		}
	} else if strings.HasSuffix(strings.ToLower(rawURL), ".m3u8") || strings.Contains(strings.ToLower(rawURL), ".m3u8?") {
		id := strconv.FormatInt(time.Now().Unix(), 10)
		vod = db.VOD{
			ID:            "kick:hls-" + id,
			Source:        "kick",
			ExternalID:    "hls-" + id,
			Title:         "Custom HLS Stream",
			PlaybackURL:   rawURL,
			ManualStartMs: req.StartMs,
		}
	} else if strings.Contains(strings.ToLower(rawURL), "kick.com") {
		uuid := kickUUIDRe.FindString(rawURL)
		if uuid == "" {
			writeErr(w, http.StatusBadRequest, "could not extract Kick video UUID from URL")
			return
		}
		channelHint := ""
		if m := kickChannelRe.FindStringSubmatch(rawURL); len(m) == 2 {
			channelHint = m[1]
		}
		vod = db.VOD{
			ID:            "kick:" + uuid,
			Source:        "kick",
			ExternalID:    uuid,
			Title:         "Kick VOD (" + uuid[:8] + ")",
			ManualStartMs: req.StartMs,
			KickVODID:     uuid,
		}

		var kv *db.KickVOD
		if cached, err := s.store.GetKickVOD(r.Context(), uuid); err == nil && cached != nil {
			kv = cached
		} else if fetched, err := kick.FetchVODMetadata(r.Context(), nil, uuid, channelHint); err == nil && fetched != nil {
			kv = fetched
		} else if err != nil {
			slog.Debug("custom kick metadata fetch failed", "uuid", uuid, "err", err)
		}

		if kv != nil {
			linkedKick = kv
			if kv.Title != "" {
				vod.Title = kv.Title
			}
			if kv.DurationSec > 0 {
				vod.DurationSec = kv.DurationSec
			}
			if kv.ThumbnailURL != "" {
				vod.ThumbnailURL = kv.ThumbnailURL
			}
			if kv.StartMs > 0 {
				startMs := kv.StartMs
				vod.KickStartMs = &startMs
			}
		}
	} else if twitchID := extractTwitchVideoID(rawURL); twitchID != "" {
		vod = db.VOD{
			ID:            "twitch:" + twitchID,
			Source:        "twitch",
			ExternalID:    twitchID,
			Title:         "Twitch VOD (" + twitchID + ")",
			ManualStartMs: req.StartMs,
		}
		if meta, err := fetchTwitchVODMetadata(r.Context(), twitchID); err == nil && meta != nil {
			if meta.Title != "" {
				vod.Title = meta.Title
			}
			if meta.DurationSec > 0 {
				vod.DurationSec = meta.DurationSec
			}
			if meta.ThumbnailURL != "" {
				vod.ThumbnailURL = meta.ThumbnailURL
			}
			if meta.StartMs != nil && vod.ManualStartMs == nil {
				vod.SheetStartMs = meta.StartMs
			}
		} else if err != nil {
			slog.Debug("custom twitch metadata fetch failed", "id", twitchID, "err", err)
		}
	} else if rumbleID, isEmbed := extractRumbleID(rawURL); rumbleID != "" {
		vod = db.VOD{
			ID:            "rumble:" + rumbleID,
			Source:        "rumble",
			ExternalID:    rumbleID,
			Title:         "Rumble Video (" + rumbleID + ")",
			ManualStartMs: req.StartMs,
		}
		if meta, err := fetchRumbleVODMetadata(r.Context(), rawURL, rumbleID, isEmbed); meta != nil {
			if meta.EmbedID != "" {
				vod.ExternalID = meta.EmbedID
			}
			if meta.Title != "" {
				vod.Title = meta.Title
			}
			if meta.DurationSec > 0 {
				vod.DurationSec = meta.DurationSec
			}
			if meta.ThumbnailURL != "" {
				vod.ThumbnailURL = meta.ThumbnailURL
			}
			if meta.PlaybackURL != "" {
				vod.PlaybackURL = meta.PlaybackURL
			}
			if meta.StartMs != nil && vod.ManualStartMs == nil {
				vod.SheetStartMs = meta.StartMs
			}
			if err != nil {
				slog.Debug("custom rumble embedJS fetch warning", "id", rumbleID, "err", err)
			}
		}
	} else {
		writeErr(w, http.StatusBadRequest, "unsupported URL: provide a YouTube, Kick, Twitch, Rumble, or .m3u8 URL")
		return
	}

	chatStart, startSource := vod.ResolvedChatStart()
	if chatStart != nil {
		vod.Date = time.UnixMilli(*chatStart).UTC().Format("2006-01-02")
	}

	writeJSON(w, http.StatusOK, db.VODDetail{
		VOD:             vod,
		ChatStartMs:     chatStart,
		StartTimeSource: startSource,
		Chapters:        chapters,
		LinkedKick:      linkedKick,
	})
}

const minChatEpochMs int64 = 1262304000000 // 2010-01-01T00:00:00Z

func isValidChatEpochMs(ms int64) bool {
	maxMs := time.Now().UTC().Add(24 * time.Hour).UnixMilli()
	return ms >= minChatEpochMs && ms <= maxMs
}

func (s *Server) handleGetChat(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	startMs, err1 := strconv.ParseInt(q.Get("startMs"), 10, 64)
	endMs, err2 := strconv.ParseInt(q.Get("endMs"), 10, 64)
	if err1 != nil || err2 != nil || !isValidChatEpochMs(startMs) || !isValidChatEpochMs(endMs) || endMs < startMs {
		writeErr(w, http.StatusBadRequest, "valid startMs and endMs query params are required")
		return
	}
	limit, _ := strconv.Atoi(q.Get("limit"))

	if limit <= 0 || limit > 10000 {
		limit = 5000
	}
	var after db.ChatCursor
	if raw := q.Get("cursor"); raw != "" {
		ts, id, ok := strings.Cut(raw, ":")
		after.TimestampMs, err1 = strconv.ParseInt(ts, 10, 64)
		after.ID, err2 = strconv.ParseInt(id, 10, 64)
		if !ok || err1 != nil || err2 != nil || after.TimestampMs < startMs || after.TimestampMs > endMs {
			writeErr(w, http.StatusBadRequest, "invalid chat cursor")
			return
		}
	}
	msgs, err := s.chatSvc.GetMessages(r.Context(), startMs, endMs, limit+1, after)
	if err != nil {
		slog.Warn("chat fetch failed", "startMs", startMs, "endMs", endMs, "err", err)
		writeServerErr(w, http.StatusBadGateway, "upstream request failed", err)
		return
	}
	if msgs == nil {
		msgs = []db.ChatMessage{}
	}
	var next string
	if len(msgs) > limit {
		msgs = msgs[:limit]
		last := msgs[limit-1]
		next = strconv.FormatInt(last.TimestampMs, 10) + ":" + strconv.FormatInt(last.ID, 10)
	}
	// Messages for this window can still arrive, so a live viewer has to ask again. After a lost
	// connection they come from the public logs, which trail by about a minute.
	complete := endMs < time.Now().Add(-90*time.Second).UnixMilli()
	if !complete {
		w.Header().Set("Cache-Control", "public, max-age=3")
	} else if endMs < time.Now().Add(-2*time.Minute).UnixMilli() {
		if len(msgs) > 0 {
			w.Header().Set("Cache-Control", "public, max-age=86400, immutable")
		} else {
			w.Header().Set("Cache-Control", "public, max-age=300")
		}
	} else {
		w.Header().Set("Cache-Control", "public, max-age=15")
	}
	writeJSON(w, http.StatusOK, struct {
		Messages   []db.ChatMessage `json:"messages"`
		NextCursor string           `json:"nextCursor,omitempty"`
		Complete   bool             `json:"complete"`
	}{msgs, next, complete})
}

func (s *Server) handleUserRecentChat(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	nick := strings.TrimSpace(q.Get("nick"))
	if len(nick) < 1 || len(nick) > 32 {
		writeErr(w, http.StatusBadRequest, "valid nick query param is required")
		return
	}
	beforeMs, err := strconv.ParseInt(q.Get("beforeMs"), 10, 64)
	if err != nil || !isValidChatEpochMs(beforeMs) {
		writeErr(w, http.StatusBadRequest, "valid beforeMs query param is required")
		return
	}
	limit, _ := strconv.Atoi(q.Get("limit"))
	if limit <= 0 || limit > 20 {
		limit = 8
	}

	lookbackMs := int64(2 * time.Hour / time.Millisecond)
	startMs := beforeMs - lookbackMs
	msgs, err := s.store.GetRecentUserChatMessages(r.Context(), nick, startMs, beforeMs, limit)
	if err != nil {
		slog.Warn("recent user chat lookup failed", "nick", nick, "beforeMs", beforeMs, "err", err)
		writeServerErr(w, http.StatusInternalServerError, "internal server error", err)
		return
	}

	if beforeMs < time.Now().Add(-5*time.Minute).UnixMilli() {
		w.Header().Set("Cache-Control", "public, max-age=60")
	} else {
		w.Header().Set("Cache-Control", "no-store")
	}
	writeJSON(w, http.StatusOK, map[string]any{"messages": msgs})
}

func (s *Server) handleSearchChat(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	query := strings.TrimSpace(q.Get("q"))
	if len(query) < 2 {
		writeErr(w, http.StatusBadRequest, "q must be at least 2 characters")
		return
	}
	nick := strings.TrimSpace(q.Get("nick"))
	aroundMs, _ := strconv.ParseInt(q.Get("aroundMs"), 10, 64)
	if aroundMs != 0 && !isValidChatEpochMs(aroundMs) {
		writeErr(w, http.StatusBadRequest, "invalid aroundMs query param")
		return
	}
	dateStr := strings.TrimSpace(q.Get("date"))

	var msgs []db.ChatMessage
	var err error

	if aroundMs > 0 {
		// 1. Search +-30m around current playhead, fetching missing buckets if needed.
		halfHour := int64(30 * time.Minute / time.Millisecond)
		msgs, err = s.chatSvc.SearchMessages(r.Context(), aroundMs-halfHour, aroundMs+halfHour, query, nick, aroundMs, true, 20)
		if err != nil {
			slog.Warn("chat search failed", "aroundMs", aroundMs, "q", query, "err", err)
			writeServerErr(w, http.StatusBadGateway, "upstream request failed", err)
			return
		}
		// 2. If nothing found in +-30m, widen to +-4h in cached PostgreSQL logs.
		if len(msgs) == 0 {
			fourHours := int64(4 * time.Hour / time.Millisecond)
			msgs, err = s.chatSvc.SearchMessages(r.Context(), aroundMs-fourHours, aroundMs+fourHours, query, nick, aroundMs, false, 20)
			if err != nil {
				writeServerErr(w, http.StatusInternalServerError, "internal server error", err)
				return
			}
		}
		// 3. If still empty and a username was provided, query upstream user search (e.g. Polecat /stalksearch)
		// across +-24h so uncached or badly-offset VODs can still be synced in one request.
		if len(msgs) == 0 && nick != "" {
			oneDay := int64(24 * time.Hour / time.Millisecond)
			msgs, err = s.chatSvc.SearchUserMessages(r.Context(), nick, query, aroundMs-oneDay, aroundMs+oneDay, aroundMs, 20)
			if err != nil {
				slog.Warn("upstream user chat search failed", "nick", nick, "q", query, "err", err)
				writeServerErr(w, http.StatusBadGateway, "upstream request failed", err)
				return
			}
		}
	} else if dateStr != "" {
		t, parseErr := time.Parse("2006-01-02", dateStr)
		if parseErr != nil {
			writeErr(w, http.StatusBadRequest, "invalid date format (expected YYYY-MM-DD)")
			return
		}
		startMs := t.Add(-6 * time.Hour).UnixMilli()
		endMs := t.Add(30 * time.Hour).UnixMilli()
		midMs := t.Add(18 * time.Hour).UnixMilli()
		msgs, err = s.chatSvc.SearchMessages(r.Context(), startMs, endMs, query, nick, midMs, false, 20)
		if err != nil {
			writeServerErr(w, http.StatusInternalServerError, "internal server error", err)
			return
		}
		if len(msgs) == 0 && nick != "" {
			wideStart := t.Add(-24 * time.Hour).UnixMilli()
			wideEnd := t.Add(48 * time.Hour).UnixMilli()
			msgs, err = s.chatSvc.SearchUserMessages(r.Context(), nick, query, wideStart, wideEnd, midMs, 20)
			if err != nil {
				slog.Warn("upstream user chat search failed", "nick", nick, "q", query, "date", dateStr, "err", err)
				writeServerErr(w, http.StatusBadGateway, "upstream request failed", err)
				return
			}
		}
	} else if nick != "" {
		msgs, err = s.chatSvc.SearchUserMessages(r.Context(), nick, query, 0, 0, 0, 20)
		if err != nil {
			slog.Warn("upstream user chat search failed", "nick", nick, "q", query, "err", err)
			writeServerErr(w, http.StatusBadGateway, "upstream request failed", err)
			return
		}
	} else {
		writeErr(w, http.StatusBadRequest, "aroundMs, date, or nick is required")
		return
	}

	if msgs == nil {
		msgs = []db.ChatMessage{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"messages": msgs})
}

func (s *Server) handleEmotes(w http.ResponseWriter, r *http.Request) {
	data, etag, err := s.assets.EmotesWithETag(r.Context())
	if err != nil {
		writeServerErr(w, http.StatusBadGateway, "upstream request failed", err)
		return
	}
	w.Header().Set("ETag", etag)
	w.Header().Set("Cache-Control", "public, max-age=3600, stale-while-revalidate=86400")
	if ifNoneMatchMatches(r.Header.Get("If-None-Match"), etag) {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(data)
}

func (s *Server) handleFlairs(w http.ResponseWriter, r *http.Request) {
	data, etag, err := s.assets.FlairsWithETag(r.Context())
	if err != nil {
		writeServerErr(w, http.StatusBadGateway, "upstream request failed", err)
		return
	}
	w.Header().Set("ETag", etag)
	w.Header().Set("Cache-Control", "public, max-age=3600, stale-while-revalidate=86400")
	if ifNoneMatchMatches(r.Header.Get("If-None-Match"), etag) {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(data)
}

var kickUUIDPattern = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

func (s *Server) handleKickPlayback(w http.ResponseWriter, r *http.Request) {
	uuid := strings.TrimSpace(chi.URLParam(r, "uuid"))
	if !kickUUIDPattern.MatchString(uuid) {
		writeErr(w, http.StatusBadRequest, "valid uuid is required")
		return
	}
	info, err := s.kickCache.GetPlaybackInfo(r.Context(), uuid)
	if err != nil {
		slog.Warn("kick playback resolution failed", "uuid", uuid, "err", err)
		writeServerErr(w, http.StatusBadGateway, "upstream request failed", err)
		return
	}
	w.Header().Set("Cache-Control", "public, max-age=60")
	writeJSON(w, http.StatusOK, info)
}

func (s *Server) handleKickStoryboard(w http.ResponseWriter, r *http.Request) {
	uuid := strings.TrimSpace(chi.URLParam(r, "uuid"))
	if !kickUUIDPattern.MatchString(uuid) {
		writeErr(w, http.StatusBadRequest, "valid uuid is required")
		return
	}
	storyboard, err := s.kickCache.FetchStoryboard(r.Context(), uuid)
	if err != nil {
		slog.Warn("kick storyboard fetch failed", "uuid", uuid, "err", err)
		writeServerErr(w, http.StatusBadGateway, "upstream request failed", err)
		return
	}
	if storyboard == nil {
		writeErr(w, http.StatusNotFound, "storyboard unavailable")
		return
	}
	w.Header().Set("Cache-Control", "public, max-age=60")
	writeJSON(w, http.StatusOK, storyboard)
}

func (s *Server) handleKickManifest(w http.ResponseWriter, r *http.Request) {
	uuid := strings.TrimSpace(chi.URLParam(r, "uuid"))
	if !kickUUIDPattern.MatchString(uuid) {
		writeErr(w, http.StatusBadRequest, "valid uuid is required")
		return
	}
	manifest, err := s.kickCache.GetMasterManifest(r.Context(), uuid)
	if err != nil {
		slog.Warn("kick manifest fetch failed", "uuid", uuid, "err", err)
		writeKickManifestErr(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/vnd.apple.mpegurl")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(manifest)
}

func parseStitchUUIDs(raw string) ([]string, bool) {
	parts := strings.Split(strings.TrimSpace(raw), ",")
	if len(parts) < 2 || len(parts) > 6 {
		return nil, false
	}
	out := make([]string, 0, len(parts))
	seen := make(map[string]bool, len(parts))
	for _, p := range parts {
		u := strings.TrimSpace(p)
		if !kickUUIDPattern.MatchString(u) || seen[u] {
			return nil, false
		}
		seen[u] = true
		out = append(out, u)
	}
	return out, true
}

// writeKickManifestErr tells the player whether asking again can help.
func writeKickManifestErr(w http.ResponseWriter, err error) {
	if errors.Is(err, kick.ErrGone) {
		writeErr(w, http.StatusNotFound, "recording is no longer available")
		return
	}
	writeServerErr(w, http.StatusBadGateway, "upstream request failed", err)
}

func (s *Server) handleKickStitchManifest(w http.ResponseWriter, r *http.Request) {
	uuids, ok := parseStitchUUIDs(r.URL.Query().Get("uuids"))
	if !ok {
		writeErr(w, http.StatusBadRequest, "2 to 6 distinct valid uuids are required")
		return
	}
	manifest, err := s.kickCache.GetStitchedMasterManifest(r.Context(), uuids, "/api/kick/stitch/variant.m3u8")
	if err != nil {
		slog.Warn("kick stitched master manifest failed", "uuids", uuids, "err", err)
		writeKickManifestErr(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/vnd.apple.mpegurl")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(manifest)
}

func (s *Server) handleKickStitchVariant(w http.ResponseWriter, r *http.Request) {
	uuids, ok := parseStitchUUIDs(r.URL.Query().Get("uuids"))
	if !ok {
		writeErr(w, http.StatusBadRequest, "2 to 6 distinct valid uuids are required")
		return
	}
	subLang := strings.TrimSpace(r.URL.Query().Get("sub"))
	resHeight := 0
	if subLang == "" {
		resHeight, _ = strconv.Atoi(strings.TrimSpace(r.URL.Query().Get("res")))
	}
	lastIsLive := false
	if kv, err := s.store.GetKickVOD(r.Context(), uuids[len(uuids)-1]); err == nil && kv != nil {
		lastIsLive = kv.IsLive && time.Since(kv.UpdatedAt) < 2*time.Hour
	}
	playlist, err := s.kickCache.GetStitchedVariantPlaylist(r.Context(), uuids, resHeight, subLang, lastIsLive)
	if err != nil {
		slog.Warn("kick stitched variant playlist failed", "uuids", uuids, "res", resHeight, "sub", subLang, "err", err)
		writeServerErr(w, http.StatusBadGateway, "upstream request failed", err)
		return
	}
	w.Header().Set("Content-Type", "application/vnd.apple.mpegurl")
	if lastIsLive {
		w.Header().Set("Cache-Control", "no-store")
	} else {
		w.Header().Set("Cache-Control", "public, max-age=300")
	}
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(playlist)
}

func (s *Server) handleYouTubeStoryboard(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	if !youtube.IsValidVideoID(id) {
		writeErr(w, http.StatusBadRequest, "invalid youtube video id")
		return
	}
	sb, err := s.ytStoryboards.Get(r.Context(), id)
	if err != nil {
		slog.Warn("youtube storyboard fetch failed", "id", id, "err", err)
		writeServerErr(w, http.StatusBadGateway, "upstream request failed", err)
		return
	}
	if sb == nil {
		writeErr(w, http.StatusNotFound, "storyboard unavailable")
		return
	}
	w.Header().Set("Cache-Control", "public, max-age=3600")
	writeJSON(w, http.StatusOK, sb)
}

func (s *Server) handleTriggerSync(w http.ResponseWriter, r *http.Request) {
	target := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("target")))
	if target == "" {
		target = "all"
	}

	var stats sync.SyncStats
	var warnings []string

	switch target {
	case "all", "sheets", "youtube", "youtube_live", "kick":
		if s.syncer == nil {
			writeErr(w, http.StatusServiceUnavailable, "syncer not configured")
			return
		}
		var err error
		stats, err = s.syncer.RunTarget(r.Context(), target)
		if err != nil {
			warnings = append(warnings, err.Error())
		}
		if target == "all" && s.assets != nil {
			if err := s.assets.Refresh(r.Context()); err != nil {
				warnings = append(warnings, "assets: "+err.Error())
			}
		}
	case "assets":
		if s.assets == nil {
			writeErr(w, http.StatusServiceUnavailable, "assets cache not configured")
			return
		}
		if err := s.assets.Refresh(r.Context()); err != nil {
			warnings = append(warnings, err.Error())
		}
	case "backfill_omnibased", "backfill_lwod", "backfill_all":
		if s.syncer == nil {
			writeErr(w, http.StatusServiceUnavailable, "syncer not configured")
			return
		}
		st, err := s.syncer.StartBackfill(target)
		if errors.Is(err, sync.ErrBackfillRunning) {
			writeJSON(w, http.StatusConflict, map[string]any{
				"error":    err.Error(),
				"target":   target,
				"backfill": st,
			})
			return
		}
		if err != nil {
			writeErr(w, http.StatusBadRequest, err.Error())
			return
		}
		writeJSON(w, http.StatusAccepted, map[string]any{
			"target":   target,
			"backfill": st,
		})
		return
	default:
		writeErr(w, http.StatusBadRequest, "invalid sync target: use all, sheets, youtube, youtube_live, kick, assets, backfill_omnibased, backfill_lwod, or backfill_all")
		return
	}

	resp := map[string]any{"target": target, "stats": stats}
	if len(warnings) > 0 {
		resp["warning"] = strings.Join(warnings, "; ")
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleSyncStatus(w http.ResponseWriter, r *http.Request) {
	if s.syncer == nil {
		writeErr(w, http.StatusServiceUnavailable, "syncer not configured")
		return
	}
	writeJSON(w, http.StatusOK, s.syncer.BackfillStatus())
}

func (s *Server) handleSPA(w http.ResponseWriter, r *http.Request) {
	cleanPath := filepath.Clean(r.URL.Path)
	if cleanPath == "/" {
		cleanPath = "/index.html"
	}
	fullPath := filepath.Join(s.staticDir, cleanPath)
	if info, err := os.Stat(fullPath); err == nil && !info.IsDir() {
		if strings.HasSuffix(cleanPath, ".webmanifest") {
			w.Header().Set("Content-Type", "application/manifest+json; charset=utf-8")
		}
		if strings.HasPrefix(cleanPath, "/assets/") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		} else if cleanPath == "/sw.js" || cleanPath == "/index.html" {
			w.Header().Set("Cache-Control", "no-cache")
		} else if strings.HasPrefix(cleanPath, "/icons/") || cleanPath == "/favicon.svg" || strings.HasSuffix(cleanPath, ".webmanifest") {
			w.Header().Set("Cache-Control", "public, max-age=86400")
		}
		http.ServeFile(w, r, fullPath)
		return
	}
	indexPath := filepath.Join(s.staticDir, "index.html")
	if _, err := os.Stat(indexPath); err == nil {
		w.Header().Set("Cache-Control", "no-cache")
		http.ServeFile(w, r, indexPath)
		return
	}
	http.NotFound(w, r)
}

func securityHeadersMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "SAMEORIGIN")
		w.Header().Set("Referrer-Policy", "strict-origin-when-cross-origin")
		next.ServeHTTP(w, r)
	})
}

func maxBodyBytesMiddleware(limit int64) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			r.Body = http.MaxBytesReader(w, r.Body, limit)
			next.ServeHTTP(w, r)
		})
	}
}

func (s *Server) corsMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.allowedOrigin != "" {
			origin := strings.TrimRight(r.Header.Get("Origin"), "/")
			if origin == s.allowedOrigin {
				w.Header().Set("Access-Control-Allow-Origin", s.allowedOrigin)
				w.Header().Set("Access-Control-Allow-Credentials", "true")
				w.Header().Set("Vary", "Origin")
				w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, OPTIONS")
				w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
			}
			if r.Method == http.MethodOptions {
				w.WriteHeader(http.StatusNoContent)
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeErr(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func writeServerErr(w http.ResponseWriter, status int, publicMsg string, err error) {
	if err != nil {
		slog.Warn(publicMsg, "status", status, "err", err)
	}
	writeErr(w, status, publicMsg)
}

func truncateUTF8Bytes(s string, maxBytes int) string {
	if len(s) <= maxBytes {
		return s
	}
	for maxBytes > 0 && !utf8.RuneStart(s[maxBytes]) {
		maxBytes--
	}
	return s[:maxBytes]
}
