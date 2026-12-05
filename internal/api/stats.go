package api

import (
	"crypto/rand"
	"hash/fnv"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"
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
	TotalRequests  int64         `json:"totalRequests"`
	ChatRequests   int64         `json:"chatRequests"`
	KickRequests   int64         `json:"kickRequests"`
	UptimeSec      int64         `json:"uptimeSec"`
	WatchingNowVOD []LiveVODStat `json:"watchingNowVods"`
}

// TrafficTracker keeps lightweight, privacy-preserving in-memory traffic stats
// (hashed IPs only, bounded memory with periodic pruning).
type TrafficTracker struct {
	mu            sync.Mutex
	salt          [16]byte
	startedAt     time.Time
	lastSweep     time.Time
	seenAll       map[uint64]time.Time
	seenWatching  map[uint64]time.Time
	vodViewers    map[string]map[uint64]time.Time
	totalRequests int64
	chatRequests  int64
	kickRequests  int64
}

func NewTrafficTracker() *TrafficTracker {
	t := &TrafficTracker{
		startedAt:    time.Now(),
		lastSweep:    time.Now(),
		seenAll:      map[uint64]time.Time{},
		seenWatching: map[uint64]time.Time{},
		vodViewers:   map[string]map[uint64]time.Time{},
	}
	_, _ = rand.Read(t.salt[:])
	return t
}

func (t *TrafficTracker) hashIP(ip string) uint64 {
	h := fnv.New64a()
	_, _ = h.Write(t.salt[:])
	_, _ = h.Write([]byte(ip))
	return h.Sum64()
}

func (t *TrafficTracker) Record(ip string, path string) {
	if ip == "" {
		return
	}
	// Ignore health checks and admin endpoints so probes/dashboard don't inflate user counts.
	if path == "/api/health" || strings.HasPrefix(path, "/api/admin/") {
		return
	}

	now := time.Now()
	key := t.hashIP(ip)

	isChat := strings.HasPrefix(path, "/api/chat")
	isKick := strings.HasPrefix(path, "/api/kick/")
	vodID := extractWatchedVODID(path)
	isWatching := isChat || isKick || vodID != ""

	t.mu.Lock()
	defer t.mu.Unlock()

	t.totalRequests++
	if isChat {
		t.chatRequests++
	}
	if isKick {
		t.kickRequests++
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
		if !ok {
			viewers = map[uint64]time.Time{}
			t.vodViewers[vodID] = viewers
		}
		viewers[key] = now
	}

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
	now := time.Now()
	cutoff5m := now.Add(-5 * time.Minute)
	cutoff10m := now.Add(-10 * time.Minute)
	cutoff1h := now.Add(-1 * time.Hour)
	cutoff24h := now.Add(-24 * time.Hour)

	t.mu.Lock()
	defer t.mu.Unlock()

	t.sweepLocked(now)

	var active5m, unique1h, unique24h, watching5m int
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
	for _, ts := range t.seenWatching {
		if !ts.Before(cutoff5m) {
			watching5m++
		}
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
		TotalRequests:  t.totalRequests,
		ChatRequests:   t.chatRequests,
		KickRequests:   t.kickRequests,
		UptimeSec:      int64(now.Sub(t.startedAt).Seconds()),
		WatchingNowVOD: liveVods,
	}
}

// extractWatchedVODID extracts the VOD ID from /api/vods/{id} or /api/vods/{id}/progress.
func extractWatchedVODID(path string) string {
	if !strings.HasPrefix(path, "/api/vods/") {
		return ""
	}
	rest := strings.TrimPrefix(path, "/api/vods/")
	if rest == "" || rest == "custom" {
		return ""
	}
	parts := strings.Split(rest, "/")
	if len(parts) == 1 && parts[0] != "" {
		return parts[0]
	}
	if len(parts) == 2 && parts[0] != "" && parts[1] == "progress" {
		return parts[0]
	}
	return ""
}

func (s *Server) trafficMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.traffic != nil {
			ip := clientIP(r, s.trustProxyHeaders)
			s.traffic.Record(ip, r.URL.Path)
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) handleAdminStats(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	dbStats, err := s.store.GetAdminStats(r.Context())
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err.Error())
		return
	}

	var live LiveTrafficStats
	if s.traffic != nil {
		live = s.traffic.Snapshot()
		for i := range live.WatchingNowVOD {
			if detail, err := s.store.GetVODDetail(r.Context(), live.WatchingNowVOD[i].VODID, ""); err == nil && detail != nil {
				live.WatchingNowVOD[i].Title = detail.Title
				live.WatchingNowVOD[i].Date = detail.Date
			}
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"live":        live,
		"db":          dbStats,
		"generatedAt": time.Now().UTC().Format(time.RFC3339),
	})
}
