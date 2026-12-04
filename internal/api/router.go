package api

import (
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"

	"github.com/Qwal-1/omnivods/internal/chat"
	"github.com/Qwal-1/omnivods/internal/db"
	"github.com/Qwal-1/omnivods/internal/kick"
	"github.com/Qwal-1/omnivods/internal/sheets"
	"github.com/Qwal-1/omnivods/internal/sync"
	"github.com/Qwal-1/omnivods/internal/youtube"
)

type Server struct {
	store     db.Store
	chatSvc   *chat.Service
	assets    *chat.AssetsCache
	syncer    *sync.Syncer
	staticDir string
}

func NewRouter(store db.Store, chatSvc *chat.Service, assets *chat.AssetsCache, syncer *sync.Syncer, staticDir string) http.Handler {
	s := &Server{
		store:     store,
		chatSvc:   chatSvc,
		assets:    assets,
		syncer:    syncer,
		staticDir: staticDir,
	}

	r := chi.NewRouter()
	r.Use(middleware.Recoverer)
	r.Use(middleware.RealIP)
	r.Use(corsMiddleware)

	r.Route("/api", func(api chi.Router) {
		api.Get("/health", s.handleHealth)
		api.Get("/vods", s.handleListVODs)
		api.Post("/vods/custom", s.handleCreateCustomVOD)
		api.Get("/vods/{id}", s.handleGetVOD)
		api.Patch("/vods/{id}/sync", s.handleUpdateVODSync)
		api.Patch("/vods/{id}/progress", s.handleUpdateVODProgress)
		api.Post("/vods/{id}/progress", s.handleUpdateVODProgress)
		api.Get("/chat", s.handleGetChat)
		api.Get("/chat/search", s.handleSearchChat)
		api.Get("/dgg/emotes", s.handleEmotes)
		api.Get("/dgg/flairs", s.handleFlairs)
		api.Get("/kick/{uuid}/playback", s.handleKickPlayback)
		api.Get("/kick/{uuid}/manifest.m3u8", s.handleKickManifest)
		api.Post("/sync", s.handleTriggerSync)
	})

	if staticDir != "" {
		r.NotFound(s.handleSPA)
	}

	return r
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	if err := s.store.Ping(r.Context()); err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"status": "degraded", "error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *Server) handleListVODs(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	limit, _ := strconv.Atoi(q.Get("limit"))
	offset, _ := strconv.Atoi(q.Get("offset"))

	items, total, err := s.store.ListVODs(r.Context(), db.ListVODsParams{
		Query:  q.Get("q"),
		Source: q.Get("source"),
		Limit:  limit,
		Offset: offset,
	})
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	if items == nil {
		items = []db.VODListItem{}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"items": items,
		"total": total,
	})
}

func (s *Server) handleGetVOD(w http.ResponseWriter, r *http.Request) {
	rawID := chi.URLParam(r, "id")
	id, err := url.PathUnescape(rawID)
	if err != nil {
		id = rawID
	}

	detail, err := s.store.GetVODDetail(r.Context(), id)
	if errors.Is(err, db.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "vod not found")
		return
	}
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}

	// If this VOD doesn't have chapters yet, search the LWOD archive for its specific week on demand.
	if len(detail.Chapters) == 0 && s.syncer != nil && detail.Date != "" {
		if s.syncer.LookupChaptersForVOD(r.Context(), detail) {
			if refreshed, err := s.store.GetVODDetail(r.Context(), id); err == nil {
				detail = refreshed
			}
		}
	}

	writeJSON(w, http.StatusOK, detail)
}

type syncUpdateRequest struct {
	ManualOffsetSec *int   `json:"manualOffsetSec"`
	ManualStartMs   *int64 `json:"manualStartMs"`
	ClearManual     bool   `json:"clearManual"`
}

func (s *Server) handleUpdateVODSync(w http.ResponseWriter, r *http.Request) {
	rawID := chi.URLParam(r, "id")
	id, err := url.PathUnescape(rawID)
	if err != nil {
		id = rawID
	}

	var req syncUpdateRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON body")
		return
	}

	detail, err := s.store.UpdateVODSync(r.Context(), id, db.SyncOverride{
		ManualOffsetSec: req.ManualOffsetSec,
		ManualStartMs:   req.ManualStartMs,
		ClearManual:     req.ClearManual,
	})
	if errors.Is(err, db.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "vod not found")
		return
	}
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, detail)
}

type progressUpdateRequest struct {
	WatchedSec  int `json:"watchedSec"`
	DurationSec int `json:"durationSec"`
}

func (s *Server) handleUpdateVODProgress(w http.ResponseWriter, r *http.Request) {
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
	if err := s.store.UpdateVODProgress(r.Context(), id, req.WatchedSec, req.DurationSec); err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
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
		if existing, err := s.store.GetVODDetail(r.Context(), "yt:"+ytID); err == nil && existing != nil {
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
	} else {
		writeErr(w, http.StatusBadRequest, "unsupported URL: provide a YouTube, Kick VOD, or .m3u8 URL")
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

func (s *Server) handleGetChat(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	startMs, err1 := strconv.ParseInt(q.Get("startMs"), 10, 64)
	endMs, err2 := strconv.ParseInt(q.Get("endMs"), 10, 64)
	if err1 != nil || err2 != nil || startMs <= 0 || endMs < startMs {
		writeErr(w, http.StatusBadRequest, "valid startMs and endMs query params are required")
		return
	}
	limit, _ := strconv.Atoi(q.Get("limit"))

	msgs, err := s.chatSvc.GetMessages(r.Context(), startMs, endMs, limit)
	if err != nil {
		slog.Warn("chat fetch failed", "startMs", startMs, "endMs", endMs, "err", err)
		writeErr(w, http.StatusBadGateway, err.Error())
		return
	}
	if msgs == nil {
		msgs = []db.ChatMessage{}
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
	dateStr := strings.TrimSpace(q.Get("date"))

	var msgs []db.ChatMessage
	var err error

	if aroundMs > 0 {
		// 1. Search +-30m around current playhead, fetching missing buckets if needed.
		halfHour := int64(30 * time.Minute / time.Millisecond)
		msgs, err = s.chatSvc.SearchMessages(r.Context(), aroundMs-halfHour, aroundMs+halfHour, query, nick, aroundMs, true, 20)
		if err != nil {
			slog.Warn("chat search failed", "aroundMs", aroundMs, "q", query, "err", err)
			writeErr(w, http.StatusBadGateway, err.Error())
			return
		}
		// 2. If nothing found in +-30m, widen to +-4h in cached PostgreSQL logs.
		if len(msgs) == 0 {
			fourHours := int64(4 * time.Hour / time.Millisecond)
			msgs, err = s.chatSvc.SearchMessages(r.Context(), aroundMs-fourHours, aroundMs+fourHours, query, nick, aroundMs, false, 20)
			if err != nil {
				writeErr(w, http.StatusInternalServerError, err.Error())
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
			writeErr(w, http.StatusInternalServerError, err.Error())
			return
		}
	} else {
		writeErr(w, http.StatusBadRequest, "aroundMs or date is required")
		return
	}

	if msgs == nil {
		msgs = []db.ChatMessage{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"messages": msgs})
}

func (s *Server) handleEmotes(w http.ResponseWriter, r *http.Request) {
	data, err := s.assets.Emotes(r.Context())
	if err != nil {
		writeErr(w, http.StatusBadGateway, err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-cache")
	_, _ = w.Write(data)
}

func (s *Server) handleFlairs(w http.ResponseWriter, r *http.Request) {
	data, err := s.assets.Flairs(r.Context())
	if err != nil {
		writeErr(w, http.StatusBadGateway, err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-cache")
	_, _ = w.Write(data)
}

func (s *Server) handleKickPlayback(w http.ResponseWriter, r *http.Request) {
	uuid := strings.TrimSpace(chi.URLParam(r, "uuid"))
	if uuid == "" {
		writeErr(w, http.StatusBadRequest, "uuid is required")
		return
	}
	info, err := kick.FetchPlaybackInfo(r.Context(), nil, uuid)
	if err != nil {
		slog.Warn("kick playback resolution failed", "uuid", uuid, "err", err)
		writeErr(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, info)
}

func (s *Server) handleKickManifest(w http.ResponseWriter, r *http.Request) {
	uuid := strings.TrimSpace(chi.URLParam(r, "uuid"))
	if uuid == "" {
		writeErr(w, http.StatusBadRequest, "uuid is required")
		return
	}
	manifest, err := kick.FetchMasterManifest(r.Context(), nil, uuid)
	if err != nil {
		slog.Warn("kick manifest fetch failed", "uuid", uuid, "err", err)
		writeErr(w, http.StatusBadGateway, err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/vnd.apple.mpegurl")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(manifest)
}

func (s *Server) handleTriggerSync(w http.ResponseWriter, r *http.Request) {
	target := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("target")))
	if target == "" {
		target = "all"
	}

	var stats sync.SyncStats
	var warnings []string

	switch target {
	case "all", "sheets", "youtube", "kick":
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
	default:
		writeErr(w, http.StatusBadRequest, "invalid sync target: use all, sheets, youtube, kick, or assets")
		return
	}

	resp := map[string]any{"target": target, "stats": stats}
	if len(warnings) > 0 {
		resp["warning"] = strings.Join(warnings, "; ")
	}
	writeJSON(w, http.StatusOK, resp)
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
		http.ServeFile(w, r, fullPath)
		return
	}
	indexPath := filepath.Join(s.staticDir, "index.html")
	if _, err := os.Stat(indexPath); err == nil {
		http.ServeFile(w, r, indexPath)
		return
	}
	http.NotFound(w, r)
}

func corsMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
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
