package api

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"hash/fnv"
	"log/slog"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/Qwal-1/omnivods/internal/db"
)

type LiveVODStat struct {
	VODID   string `json:"vodId"`
	Title   string `json:"title"`
	Date    string `json:"date"`
	Viewers int    `json:"viewers"`
}

type LiveTrafficStats struct {
	Active5m       int           `json:"active5m"`
	Watching5m     int           `json:"watching5m"`
	Unique1h       int           `json:"unique1h"`
	Unique24h      int           `json:"unique24h"`
	TVActive5m     int           `json:"tvActive5m"`
	TVUnique24h    int           `json:"tvUnique24h"`
	TotalRequests  int64         `json:"totalRequests"`
	ChatRequests   int64         `json:"chatRequests"`
	KickRequests   int64         `json:"kickRequests"`
	UptimeSec      int64         `json:"uptimeSec"`
	WatchingNowVOD []LiveVODStat `json:"watchingNowVods"`
}

type TVReleaseStat struct {
	TagName     string `json:"tagName"`
	Downloads   int    `json:"downloads"`
	HTMLURL     string `json:"htmlUrl"`
	PublishedAt string `json:"publishedAt,omitempty"`
}

var (
	tvReleaseMu       sync.Mutex
	tvReleaseCached   *TVReleaseStat
	tvReleaseCachedAt time.Time
	tvReleaseClient   = &http.Client{Timeout: 4 * time.Second}
)

func fetchLatestTVRelease(ctx context.Context) *TVReleaseStat {
	tvReleaseMu.Lock()
	if tvReleaseCached != nil && time.Since(tvReleaseCachedAt) < 15*time.Minute {
		cp := *tvReleaseCached
		tvReleaseMu.Unlock()
		return &cp
	}
	tvReleaseMu.Unlock()

	reqCtx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, "https://api.github.com/repos/Qwal-1/OmniVODs-TV/releases/latest", nil)
	if err != nil {
		return nil
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "OmniVODs-Server")
	resp, err := tvReleaseClient.Do(req)
	if err != nil {
		return nil
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil
	}
	var payload struct {
		TagName     string `json:"tag_name"`
		HTMLURL     string `json:"html_url"`
		PublishedAt string `json:"published_at"`
		Assets      []struct {
			Name          string `json:"name"`
			DownloadCount int    `json:"download_count"`
		} `json:"assets"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil || payload.TagName == "" {
		return nil
	}
	downloads := 0
	for _, a := range payload.Assets {
		if strings.HasSuffix(strings.ToLower(a.Name), ".apk") {
			downloads += a.DownloadCount
		}
	}
	stat := &TVReleaseStat{
		TagName:     payload.TagName,
		Downloads:   downloads,
		HTMLURL:     payload.HTMLURL,
		PublishedAt: payload.PublishedAt,
	}
	tvReleaseMu.Lock()
	tvReleaseCached = stat
	tvReleaseCachedAt = time.Now()
	tvReleaseMu.Unlock()
	cp := *stat
	return &cp
}

// TrafficTracker keeps lightweight, privacy-preserving in-memory live traffic stats
// (salted hashed IPs only) and periodically flushes aggregated daily & VOD view deltas
// to Postgres so overall/historical stats persist across restarts and deploys.
type TrafficTracker struct {
	mu            sync.Mutex
	salt          [16]byte
	startedAt     time.Time
	lastSweep     time.Time
	seenAll       map[uint64]time.Time
	seenWatching  map[uint64]time.Time
	seenTV        map[uint64]time.Time
	vodViewers    map[string]map[uint64]time.Time
	totalRequests int64
	chatRequests  int64
	kickRequests  int64

	// Per-UTC-day persistent delta accumulators (flushed to Postgres every 60s).
	currentDay          string
	dayVisitors         map[uint64]struct{}
	dayWatchers         map[uint64]struct{}
	seenVODViews        map[db.VODViewer]struct{} // in-memory fast-path cache; Postgres vod_viewers enforces all-time dedup
	pendingDay          string
	pendingVisitors     int
	pendingWatchers     int
	pendingRequests     int64
	pendingChatReqs     int64
	pendingKickReqs     int64
	pendingSearchReqs   int64
	pendingPeakActive   int
	pendingPeakWatching int
	pendingVODViewers   map[db.VODViewer]struct{}
	pendingHashes       map[int64]bool
	pendingTVHashes     map[int64]struct{}
}

func NewTrafficTracker() *TrafficTracker {
	now := time.Now().UTC()
	day := now.Format("2006-01-02")
	t := &TrafficTracker{
		startedAt:         now,
		lastSweep:         now,
		seenAll:           map[uint64]time.Time{},
		seenWatching:      map[uint64]time.Time{},
		seenTV:            map[uint64]time.Time{},
		vodViewers:        map[string]map[uint64]time.Time{},
		currentDay:        day,
		dayVisitors:       map[uint64]struct{}{},
		dayWatchers:       map[uint64]struct{}{},
		seenVODViews:      map[db.VODViewer]struct{}{},
		pendingDay:        day,
		pendingVODViewers: map[db.VODViewer]struct{}{},
		pendingHashes:     map[int64]bool{},
		pendingTVHashes:   map[int64]struct{}{},
	}
	_, _ = rand.Read(t.salt[:])
	return t
}

func (t *TrafficTracker) StartFlusher(ctx context.Context, store db.Store) {
	if store == nil {
		return
	}
	if ctx == nil {
		ctx = context.Background()
	}
	// Load persistent site salt so all-time unique visitor hashes remain consistent across restarts.
	saltCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	if salt, err := store.GetOrCreateVisitorSalt(saltCtx); err == nil && len(salt) == 16 {
		t.mu.Lock()
		copy(t.salt[:], salt)
		t.mu.Unlock()
	}
	cancel()

	go func() {
		ticker := time.NewTicker(60 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				flushCtx, flushCancel := context.WithTimeout(context.Background(), 5*time.Second)
				if err := t.FlushToStore(flushCtx, store); err != nil {
					slog.Warn("final traffic stats flush failed", "err", err)
				}
				flushCancel()
				return
			case <-ticker.C:
				t.SweepIfDue(time.Now().UTC())
				flushCtx, flushCancel := context.WithTimeout(ctx, 10*time.Second)
				if err := t.FlushToStore(flushCtx, store); err != nil {
					slog.Warn("traffic stats flush failed", "err", err)
				}
				flushCancel()
			}
		}
	}()
}

func (t *TrafficTracker) FlushToStore(ctx context.Context, store db.Store) error {
	if store == nil {
		return nil
	}
	delta := t.takeDelta()
	if delta.Day == "" {
		return nil
	}
	if err := store.FlushTrafficDelta(ctx, delta); err != nil {
		// Re-merge delta on failure so counts aren't lost on transient DB hiccups.
		t.restoreDelta(delta)
		return err
	}
	return nil
}

func (t *TrafficTracker) takeDelta() db.TrafficDelta {
	t.mu.Lock()
	defer t.mu.Unlock()

	now := time.Now().UTC()
	cutoff5m := now.Add(-5 * time.Minute)
	var curActive5m, curWatching5m int
	for _, ts := range t.seenAll {
		if !ts.Before(cutoff5m) {
			curActive5m++
		}
	}
	for _, ts := range t.seenWatching {
		if !ts.Before(cutoff5m) {
			curWatching5m++
		}
	}
	if curActive5m > t.pendingPeakActive {
		t.pendingPeakActive = curActive5m
	}
	if curWatching5m > t.pendingPeakWatching {
		t.pendingPeakWatching = curWatching5m
	}

	hasData := t.pendingVisitors > 0 || t.pendingWatchers > 0 ||
		t.pendingRequests > 0 || t.pendingChatReqs > 0 || t.pendingKickReqs > 0 ||
		t.pendingSearchReqs > 0 || t.pendingPeakActive > 0 || t.pendingPeakWatching > 0 ||
		len(t.pendingVODViewers) > 0 || len(t.pendingHashes) > 0 || len(t.pendingTVHashes) > 0
	if !hasData {
		return db.TrafficDelta{}
	}

	var vodViewers []db.VODViewer
	if len(t.pendingVODViewers) > 0 {
		vodViewers = make([]db.VODViewer, 0, len(t.pendingVODViewers))
		for pair := range t.pendingVODViewers {
			vodViewers = append(vodViewers, pair)
		}
	}

	d := db.TrafficDelta{
		Day:            t.pendingDay,
		UniqueVisitors: t.pendingVisitors,
		UniqueWatchers: t.pendingWatchers,
		TotalRequests:  t.pendingRequests,
		ChatRequests:   t.pendingChatReqs,
		KickRequests:   t.pendingKickReqs,
		SearchRequests: t.pendingSearchReqs,
		PeakActive:     t.pendingPeakActive,
		PeakWatching:   t.pendingPeakWatching,
		VODViewers:      vodViewers,
		VisitorHashes:   t.pendingHashes,
		TVVisitorHashes: t.pendingTVHashes,
	}
	t.pendingDay = t.currentDay
	t.pendingVisitors = 0
	t.pendingWatchers = 0
	t.pendingRequests = 0
	t.pendingChatReqs = 0
	t.pendingKickReqs = 0
	t.pendingSearchReqs = 0
	t.pendingPeakActive = 0
	t.pendingPeakWatching = 0
	t.pendingVODViewers = map[db.VODViewer]struct{}{}
	t.pendingHashes = map[int64]bool{}
	t.pendingTVHashes = map[int64]struct{}{}
	return d
}

func (t *TrafficTracker) restoreDelta(d db.TrafficDelta) {
	t.mu.Lock()
	defer t.mu.Unlock()
	// Always restore VODViewers even if UTC day rolled over so unique views aren't lost on transient DB failure.
	for _, pair := range d.VODViewers {
		t.pendingVODViewers[pair] = struct{}{}
	}
	if t.pendingDay == "" || t.pendingDay == d.Day {
		t.pendingDay = d.Day
		t.pendingVisitors += d.UniqueVisitors
		t.pendingWatchers += d.UniqueWatchers
		t.pendingRequests += d.TotalRequests
		t.pendingChatReqs += d.ChatRequests
		t.pendingKickReqs += d.KickRequests
		t.pendingSearchReqs += d.SearchRequests
		if d.PeakActive > t.pendingPeakActive {
			t.pendingPeakActive = d.PeakActive
		}
		if d.PeakWatching > t.pendingPeakWatching {
			t.pendingPeakWatching = d.PeakWatching
		}
		for h, w := range d.VisitorHashes {
			t.pendingHashes[h] = t.pendingHashes[h] || w
		}
		for h := range d.TVVisitorHashes {
			t.pendingTVHashes[h] = struct{}{}
		}
	}
}

func (t *TrafficTracker) hashIP(ip string) uint64 {
	h := fnv.New64a()
	_, _ = h.Write(t.salt[:])
	_, _ = h.Write([]byte(ip))
	return h.Sum64()
}

func (t *TrafficTracker) Record(ip string, path string, rawQuery string) {
	t.RecordWithTV(ip, path, rawQuery, false)
}

func (t *TrafficTracker) RecordWithTV(ip string, path string, rawQuery string, isTV bool) {
	if ip == "" {
		return
	}
	// Ignore health checks and admin endpoints so probes/dashboard don't inflate user counts.
	if path == "/api/health" || strings.HasPrefix(path, "/api/admin/") || strings.HasPrefix(path, "/api/sync") {
		return
	}

	now := time.Now().UTC()
	today := now.Format("2006-01-02")
	key := t.hashIP(ip)

	isChat := strings.HasPrefix(path, "/api/chat")
	isKick := strings.HasPrefix(path, "/api/kick/")
	isSearch := path == "/api/vods" && strings.Contains(rawQuery, "q=") && !strings.HasSuffix(rawQuery, "q=")
	vodID, isVODOpen := extractWatchedVODID(path)
	if isVODOpen && strings.Contains(rawQuery, "refresh=1") {
		isVODOpen = false
	}
	isWatching := isChat || isKick || vodID != ""

	t.mu.Lock()
	defer t.mu.Unlock()

	if today != t.currentDay {
		t.currentDay = today
		t.dayVisitors = map[uint64]struct{}{}
		t.dayWatchers = map[uint64]struct{}{}
		if t.pendingRequests == 0 && t.pendingVisitors == 0 && len(t.pendingVODViewers) == 0 {
			t.pendingDay = today
		}
	}

	t.totalRequests++
	t.pendingRequests++
	if isChat {
		t.chatRequests++
		t.pendingChatReqs++
	}
	if isKick {
		t.kickRequests++
		t.pendingKickReqs++
	}
	if isSearch {
		t.pendingSearchReqs++
	}

	if _, seenToday := t.dayVisitors[key]; !seenToday {
		if len(t.dayVisitors) < 50000 {
			t.dayVisitors[key] = struct{}{}
		}
		t.pendingVisitors++
	}
	if len(t.pendingHashes) < 20000 {
		t.pendingHashes[int64(key)] = t.pendingHashes[int64(key)] || isWatching
	}
	if isTV {
		if len(t.pendingTVHashes) < 20000 {
			t.pendingTVHashes[int64(key)] = struct{}{}
		}
		if _, exists := t.seenTV[key]; !exists && len(t.seenTV) >= 20000 {
			for k := range t.seenTV {
				delete(t.seenTV, k)
				break
			}
		}
		t.seenTV[key] = now
	}
	if isWatching {
		if _, watchedToday := t.dayWatchers[key]; !watchedToday {
			if len(t.dayWatchers) < 50000 {
				t.dayWatchers[key] = struct{}{}
			}
			t.pendingWatchers++
		}
	}

	if _, exists := t.seenAll[key]; !exists && len(t.seenAll) >= 20000 {
		for k := range t.seenAll {
			delete(t.seenAll, k)
			break
		}
	}
	t.seenAll[key] = now
	if isWatching {
		if _, exists := t.seenWatching[key]; !exists && len(t.seenWatching) >= 20000 {
			for k := range t.seenWatching {
				delete(t.seenWatching, k)
				break
			}
		}
		t.seenWatching[key] = now
	}
	if vodID != "" {
		viewers, ok := t.vodViewers[vodID]
		if !ok && len(t.vodViewers) < 2000 {
			viewers = map[uint64]time.Time{}
			t.vodViewers[vodID] = viewers
		}
		if viewers != nil && (len(viewers) < 5000 || !viewers[key].IsZero()) {
			viewers[key] = now
		}

		if isVODOpen {
			pair := db.VODViewer{VODID: vodID, IPHash: int64(key)}
			if _, seen := t.seenVODViews[pair]; !seen {
				if len(t.seenVODViews) >= 50000 {
					for k := range t.seenVODViews {
						delete(t.seenVODViews, k)
						break
					}
				}
				t.seenVODViews[pair] = struct{}{}
				if len(t.pendingVODViewers) < 20000 {
					t.pendingVODViewers[pair] = struct{}{}
				}
			}
		}
	}
}

func (t *TrafficTracker) SweepIfDue(now time.Time) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if now.Sub(t.lastSweep) > 5*time.Minute {
		t.sweepLocked(now)
	}
}

func (t *TrafficTracker) sweepLocked(now time.Time) {
	cutoff24h := now.Add(-24 * time.Hour)
	cutoff10m := now.Add(-10 * time.Minute)

	for k, ts := range t.seenAll {
		if ts.Before(cutoff24h) {
			delete(t.seenAll, k)
		}
	}
	for k, ts := range t.seenTV {
		if ts.Before(cutoff24h) {
			delete(t.seenTV, k)
		}
	}
	for k, ts := range t.seenWatching {
		if ts.Before(cutoff10m) {
			delete(t.seenWatching, k)
		}
	}
	for vodID, viewers := range t.vodViewers {
		for k, ts := range viewers {
			if ts.Before(cutoff10m) {
				delete(viewers, k)
			}
		}
		if len(viewers) == 0 {
			delete(t.vodViewers, vodID)
		}
	}
	t.lastSweep = now
}

func (t *TrafficTracker) Snapshot() LiveTrafficStats {
	now := time.Now().UTC()
	cutoff5m := now.Add(-5 * time.Minute)
	cutoff10m := now.Add(-10 * time.Minute)
	cutoff1h := now.Add(-1 * time.Hour)
	cutoff24h := now.Add(-24 * time.Hour)

	t.mu.Lock()
	defer t.mu.Unlock()

	t.sweepLocked(now)

	var active5m, unique1h, unique24h, watching5m, tvActive5m, tvUnique24h int
	for _, ts := range t.seenAll {
		if !ts.Before(cutoff24h) {
			unique24h++
			if !ts.Before(cutoff1h) {
				unique1h++
				if !ts.Before(cutoff5m) {
					active5m++
				}
			}
		}
	}
	for _, ts := range t.seenTV {
		if !ts.Before(cutoff24h) {
			tvUnique24h++
			if !ts.Before(cutoff5m) {
				tvActive5m++
			}
		}
	}
	for _, ts := range t.seenWatching {
		if !ts.Before(cutoff5m) {
			watching5m++
		}
	}
	if active5m > t.pendingPeakActive {
		t.pendingPeakActive = active5m
	}
	if watching5m > t.pendingPeakWatching {
		t.pendingPeakWatching = watching5m
	}

	liveVods := make([]LiveVODStat, 0, len(t.vodViewers))
	for vodID, viewers := range t.vodViewers {
		cnt := 0
		for _, ts := range viewers {
			if !ts.Before(cutoff10m) {
				cnt++
			}
		}
		if cnt > 0 {
			liveVods = append(liveVods, LiveVODStat{
				VODID:   vodID,
				Title:   vodID,
				Viewers: cnt,
			})
		}
	}
	sort.Slice(liveVods, func(i, j int) bool {
		if liveVods[i].Viewers != liveVods[j].Viewers {
			return liveVods[i].Viewers > liveVods[j].Viewers
		}
		return liveVods[i].VODID < liveVods[j].VODID
	})
	if len(liveVods) > 5 {
		liveVods = liveVods[:5]
	}

	return LiveTrafficStats{
		Active5m:       active5m,
		Watching5m:     watching5m,
		Unique1h:       unique1h,
		Unique24h:      unique24h,
		TVActive5m:     tvActive5m,
		TVUnique24h:    tvUnique24h,
		TotalRequests:  t.totalRequests,
		ChatRequests:   t.chatRequests,
		KickRequests:   t.kickRequests,
		UptimeSec:      int64(now.Sub(t.startedAt).Seconds()),
		WatchingNowVOD: liveVods,
	}
}

// extractWatchedVODID extracts the URL-decoded VOD ID from /api/vods/{id} or /api/vods/{id}/progress.
// Returns (vodID, isInitialOpen) where isInitialOpen is true for GET /api/vods/{id}.
func extractWatchedVODID(path string) (string, bool) {
	if !strings.HasPrefix(path, "/api/vods/") {
		return "", false
	}
	rest := strings.TrimPrefix(path, "/api/vods/")
	if rest == "" || rest == "custom" {
		return "", false
	}
	parts := strings.Split(rest, "/")
	decode := func(raw string) string {
		if u, err := url.PathUnescape(raw); err == nil && u != "" {
			return u
		}
		return raw
	}
	if len(parts) == 1 && parts[0] != "" {
		return decode(parts[0]), true
	}
	if len(parts) == 2 && parts[0] != "" && parts[1] == "progress" {
		return decode(parts[0]), false
	}
	return "", false
}

type statusCaptureWriter struct {
	http.ResponseWriter
	status int
}

func (w *statusCaptureWriter) WriteHeader(code int) {
	w.status = code
	w.ResponseWriter.WriteHeader(code)
}

func (w *statusCaptureWriter) Unwrap() http.ResponseWriter {
	return w.ResponseWriter
}

func (s *Server) trafficMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.traffic == nil || r.Method == http.MethodOptions || r.Method == http.MethodHead {
			next.ServeHTTP(w, r)
			return
		}
		rec := &statusCaptureWriter{ResponseWriter: w, status: http.StatusOK}
		if s.replayTimings != nil && r.URL.Path == "/api/chat" {
			started := time.Now()
			next.ServeHTTP(rec, r)
			s.replayTimings.record(time.Since(started), rec.status)
		} else {
			next.ServeHTTP(rec, r)
		}
		ip := clientIPWithCloudflare(r, s.trustProxyHeaders, s.trustCloudflareHeaders)
		path := r.URL.Path
		if rec.status >= 400 && strings.HasPrefix(path, "/api/vods/") {
			// Avoid recording 404/error probes as VOD views or watching-now entries.
			path = "/api/vods"
		}
		isTV := strings.Contains(r.UserAgent(), "OmniVODsTV")
		s.traffic.RecordWithTV(ip, path, r.URL.RawQuery, isTV)
	})
}

type vodTitleFetcher interface {
	GetVODTitlesByIDs(ctx context.Context, ids []string) (map[string]db.VODTitleInfo, error)
}

func (s *Server) handleAdminStats(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if s.traffic != nil {
		// Flush pending deltas so the dashboard immediately reflects the latest views & traffic.
		_ = s.traffic.FlushToStore(r.Context(), s.store)
	}
	dbStats, err := s.store.GetAdminStats(r.Context())
	if err != nil {
		writeServerErr(w, http.StatusInternalServerError, "failed to load admin stats", err)
		return
	}

	var live LiveTrafficStats
	if s.traffic != nil {
		live = s.traffic.Snapshot()
		if len(live.WatchingNowVOD) > 0 {
			if tf, ok := s.store.(vodTitleFetcher); ok {
				ids := make([]string, len(live.WatchingNowVOD))
				for i, v := range live.WatchingNowVOD {
					ids[i] = v.VODID
				}
				if titles, err := tf.GetVODTitlesByIDs(r.Context(), ids); err == nil {
					for i := range live.WatchingNowVOD {
						if info, found := titles[live.WatchingNowVOD[i].VODID]; found {
							live.WatchingNowVOD[i].Title = info.Title
							live.WatchingNowVOD[i].Date = info.Date
						}
					}
				}
			} else {
				for i := range live.WatchingNowVOD {
					if detail, err := s.store.GetVODDetail(r.Context(), live.WatchingNowVOD[i].VODID, ""); err == nil && detail != nil {
						live.WatchingNowVOD[i].Title = detail.Title
						live.WatchingNowVOD[i].Date = detail.Date
					}
				}
			}
		}
	}

	tvRelease := fetchLatestTVRelease(r.Context())

	writeJSON(w, http.StatusOK, map[string]any{
		"live":        live,
		"db":          dbStats,
		"tvRelease":   tvRelease,
		"generatedAt": time.Now().UTC().Format(time.RFC3339),
	})
}
