package api

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/Qwal-1/omnivods/internal/auth"
	"github.com/Qwal-1/omnivods/internal/chat"
	"github.com/Qwal-1/omnivods/internal/db"
	"github.com/go-chi/chi/v5"
)

type activityCache struct {
	sync.Mutex
	entries     map[string][]byte
	touched     map[int64]bool
	liveUpdate  chan struct{}
	recoverLive bool
}

func activityBudgetBytes() int64 {
	mb, _ := strconv.ParseInt(os.Getenv("CHAT_ACTIVITY_BUDGET_MB"), 10, 32)
	return max(0, mb) << 20
}

func (s *Server) activityAllowed(r *http.Request) bool {
	u := auth.UserFromContext(r.Context())
	switch activityDisplayMode() {
	case "public":
		return true
	case "admin":
		return u != nil && u.IsAdmin
	case "members":
		return u != nil
	}
	return false
}

func activityDisplayMode() string {
	return cmp.Or(os.Getenv("CHAT_ACTIVITY_DISPLAY"), "public")
}

func activityGenerationMode() string {
	return cmp.Or(os.Getenv("CHAT_ACTIVITY_GENERATE"), "on-demand")
}

func requestedOnly() bool {
	return activityGenerationMode() == "requested"
}

func generation() bool {
	mode := activityGenerationMode()
	return mode == "requested" || mode == "true" || mode == "pilot" || mode == "on-demand"
}

// Pilot limits new work to the three most recently completed UTC hours.
func generationFloor() int64 {
	if activityGenerationMode() == "pilot" {
		return time.Now().UTC().Truncate(time.Hour).Add(-3 * time.Hour).UnixMilli()
	}
	return 0
}

func (s *Server) activityCutoff() int64 {
	if s.retentionDays <= 0 {
		return 0
	}
	return time.Now().UTC().AddDate(0, 0, -s.retentionDays).UnixMilli()
}

func activityBounds(v *db.VODDetail) (int64, int64) {
	if v == nil || v.ChatStartMs == nil || (!v.IsLive && v.DurationSec <= 0) || (v.Source != "youtube" && v.Source != "kick") {
		return 0, 0
	}
	start := *v.ChatStartMs
	if v.IsLive {
		return start, time.Now().UnixMilli()
	}
	duration := int64(v.DurationSec) * 1000
	if k := v.LinkedKick; k != nil && len(k.Parts) > 1 {
		last := k.Parts[len(k.Parts)-1]
		duration = max(duration, last.StartMs-k.Parts[0].StartMs+int64(last.DurationSec)*1000)
	}
	return start, start + duration
}

func activityHours(start, end, cutoff int64) []int64 {
	var hours []int64
	for h := start / db.HourMS * db.HourMS; h < end; h += db.HourMS {
		if h >= cutoff {
			hours = append(hours, h)
		}
	}
	return hours
}

func (s *Server) runActivity(ctx context.Context, store *db.PostgresStore) {
	// Always leave a gap after a slow step. A ticker can have a tick
	// waiting as soon as the previous step finishes.
	const idle = 2 * time.Second
	tick := time.NewTimer(idle)
	defer tick.Stop()
	var refreshed, trimmed, lastRecovery time.Time
	var recoveredThrough int64
	lastReport := time.Now()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
			if s.replayTimings != nil && time.Since(lastReport) >= 30*time.Second {
				count, failures, p95 := s.replayTimings.drain()
				if count > 0 {
					slog.Info("activity replay stats", "window", time.Since(lastReport).Round(time.Second), "requests", count, "errors_5xx", failures, "p95", p95)
				}
				lastReport = time.Now()
			}
			if s.activityBudget > 0 && time.Since(trimmed) > time.Minute {
				cache := &s.activityCache
				cache.Lock()
				var touched []int64
				for hour := range cache.touched {
					touched = append(touched, hour)
				}
				cache.touched = nil
				cache.Unlock()
				if err := store.TrimActivity(ctx, touched, s.activityBudget); err != nil {
					slog.Warn("activity eviction failed", "error", err)
				}
				trimmed = time.Now()
			}
			if time.Since(refreshed) > time.Hour {
				if err := store.RefreshActivity(ctx, s.activityCutoff()); err != nil {
					slog.Warn("activity maintenance failed", "error", err)
					tick.Reset(idle)
					continue
				}
				refreshed = time.Now()
			}
			// Give the archiver first chance to seal continuously captured blocks.
			// Recheck on startup, after each boundary, and on coalesced player opens.
			through := (time.Now().UnixMilli() - chatArchiverSealGraceMs - 5000) / db.LiveActivityMS * db.LiveActivityMS
			if time.Since(lastRecovery) >= 15*time.Second {
				c := &s.activityCache
				c.Lock()
				recoverNow := c.recoverLive || through > recoveredThrough
				c.recoverLive = false
				c.Unlock()
				if recoverNow {
					lastRecovery = time.Now()
					if err := store.RecoverLiveActivity(ctx, max(s.activityCutoff(), generationFloor()), through); err != nil {
						slog.Warn("live activity recovery failed", "error", err)
						c.Lock()
						c.recoverLive = true
						c.Unlock()
					} else {
						recoveredThrough = through
					}
				}
			}
			if err := s.activityStep(ctx, store); err != nil {
				slog.Warn("activity worker failed", "error", err)
			}
			tick.Reset(idle)
		}
	}
}

func (s *Server) discoverActivity(ctx context.Context, store *db.PostgresStore) error {
	id, rev, err := store.DiscoverActivity(ctx)
	if err != nil {
		return err
	}
	if id != "" {
		v, err := store.GetVODDetail(ctx, id, "")
		if err != nil && !errors.Is(err, db.ErrNotFound) {
			return err
		}
		start, end := activityBounds(v)
		// A library sync can also discover years of older archives. In on-demand
		// mode prefetch only newly ended streams, leaving older imports to viewers.
		recent := end >= time.Now().Add(-24*time.Hour).UnixMilli()
		if v != nil && !v.IsLive && (recent || activityGenerationMode() != "on-demand") &&
			start > 0 && end > start && end-start <= 7*24*db.HourMS && start <= time.Now().UnixMilli() {
			if err := store.QueueActivity(ctx, activityHours(start, end, s.activityCutoff()), false, false); err != nil {
				return err
			}
		}
		if err := store.FinishDiscovery(ctx, id, rev); err != nil {
			return err
		}
	}
	return nil
}

func activityImportCooldown() time.Duration {
	seconds, err := strconv.Atoi(os.Getenv("CHAT_ACTIVITY_IMPORT_INTERVAL_SEC"))
	if err != nil || seconds < 5 || seconds > 3600 {
		seconds = 15
	}
	return time.Duration(seconds) * time.Second
}

func (s *Server) activityStep(ctx context.Context, store *db.PostgresStore) error {
	if !requestedOnly() {
		if err := s.discoverActivity(ctx, store); err != nil {
			slog.Warn("activity discovery failed", "error", err)
		}
	}
	a, err := store.NextActivity(ctx, generationFloor(), !time.Now().Before(s.nextActivityImport), requestedOnly())
	if err != nil || a.Hour == 0 {
		return err
	}
	if a.Hour < s.activityCutoff() {
		return store.RefreshActivity(ctx, s.activityCutoff())
	}
	started := time.Now()
	job, cancel := context.WithTimeout(ctx, 100*time.Second)
	defer cancel()
	if a.Dataset == "" {
		// Throttle only background imports. Cached builds and foreground
		// replay remain eligible while the provider cools down.
		defer func() { s.nextActivityImport = time.Now().Add(activityImportCooldown()) }()
		// A successful import replaces the lease transactionally.
		if err := s.chatSvc.ImportActivity(job, a.Hour); err == nil {
			slog.Info("activity imported", "hour", a.Hour, "duration", time.Since(started))
			return nil
		}
		slog.Warn("activity import deferred", "hour", a.Hour, "attempt", a.Attempts+1)
		return store.PublishActivity(ctx, a)
	}
	err = s.chatSvc.BuildActivity(job, &a, s.assets)
	if err != nil {
		slog.Warn("activity build deferred", "hour", a.Hour, "attempt", a.Attempts+1)
	} else {
		slog.Info("activity built", "hour", a.Hour, "bytes", len(a.Payload), "duration", time.Since(started), "reactions", a.Catalog != "")
	}
	if err := store.PublishActivity(ctx, a); err != nil {
		return err
	}
	if a.Live && a.Payload != nil {
		c := &s.activityCache
		c.Lock()
		if c.liveUpdate != nil {
			close(c.liveUpdate)
			c.liveUpdate = nil
		}
		c.Unlock()
	}
	return nil
}

// Send only invalidations. The ordinary gated GET supplies the filtered data.
func (s *Server) activityEvents(w http.ResponseWriter, r *http.Request) {
	if s.shutdownCtx == nil || !s.activityAllowed(r) || !generation() {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	rc := http.NewResponseController(w)
	if err := rc.SetWriteDeadline(time.Time{}); err != nil {
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Accel-Buffering", "no")
	tick := time.NewTicker(20 * time.Second)
	defer tick.Stop()
	c := &s.activityCache
	var changed chan struct{}
	for {
		c.Lock()
		if c.liveUpdate == nil {
			c.liveUpdate = make(chan struct{})
		}
		msg := ": keepalive\n\n"
		if changed != c.liveUpdate {
			msg = "data: refresh\n\n"
			changed = c.liveUpdate
		}
		c.Unlock()
		if _, err := fmt.Fprint(w, msg); err != nil || rc.Flush() != nil {
			return
		}
		select {
		case <-r.Context().Done():
			return
		case <-s.shutdownCtx.Done():
			return
		case <-tick.C:
		case <-changed:
		}
	}
}

type activityPage struct {
	Metric           string          `json:"metric"`
	Intervals        []chat.Interval `json:"intervals"`
	Available        []string        `json:"available"`
	Covered          []int64         `json:"covered"`
	ReactionsPending []int64         `json:"reactionsPending"`
	Pending          bool            `json:"pending"`
	Automatic        bool            `json:"automatic"`
	Generate         bool            `json:"generate"`
}

func renderActivity(hours []db.ActivityHour, selection map[string]bool, canGenerate, automatic bool) ([]byte, error) {
	p := activityPage{
		Metric: "messages", Generate: canGenerate, Automatic: automatic,
		Intervals: make([]chat.Interval, 0, len(hours)*240), Available: []string{},
		Covered: []int64{}, ReactionsPending: []int64{},
	}
	if len(selection) > 0 {
		p.Metric = "distinctChatters"
	}
	available := map[string]bool{}
	for _, a := range hours {
		p.Pending = p.Pending || a.Pending && generation() && a.Hour >= generationFloor()
		if a.Payload == nil {
			continue
		}
		var summary []chat.Bucket
		if err := json.Unmarshal(a.Payload, &summary); err != nil {
			return nil, err
		}
		if !a.Live {
			p.Covered = append(p.Covered, a.Hour)
		}
		if a.Catalog == "" {
			p.ReactionsPending = append(p.ReactionsPending, a.Hour/db.HourMS*db.HourMS)
		}
		for i, b := range summary {
			if a.Dataset == "recovered" && b.Messages == 0 {
				continue
			}
			interval := b.Filter(selection, available)
			interval.Start = a.Hour + int64(i)*chat.IntervalMS
			p.Intervals = append(p.Intervals, interval)
		}
	}
	for name := range available {
		p.Available = append(p.Available, name)
	}
	sort.Strings(p.Available)
	return json.Marshal(p)
}

func validActivityEmote(name string) bool {
	return name != "" && len(name) <= 128 && !strings.Contains(name, ",") &&
		strings.TrimSpace(name) == name && len(strings.Fields(name)) == 1
}

func (s *Server) handleActivity(w http.ResponseWriter, r *http.Request) {
	store, ok := s.store.(*db.PostgresStore)
	if !ok || !s.activityAllowed(r) {
		http.NotFound(w, r)
		return
	}
	started := time.Now()
	id, err := url.PathUnescape(chi.URLParam(r, "id"))
	q := r.URL.Query()
	if err != nil || len(id) > 256 || len(r.URL.RawQuery) > 2048 {
		writeErr(w, 400, "invalid request")
		return
	}
	v, err := store.GetVODDetail(r.Context(), id, "")
	if err != nil && !errors.Is(err, db.ErrNotFound) {
		writeErr(w, 500, "lookup failed")
		return
	}
	start, end := activityBounds(v)
	if start <= 0 || end <= start {
		writeErr(w, 404, "archive not found")
		return
	}
	from := start / db.HourMS * db.HourMS
	if q.Has("from") {
		from, err = strconv.ParseInt(q.Get("from"), 10, 64)
	}
	to := min(from+24*db.HourMS, ((end+db.HourMS-1)/db.HourMS)*db.HourMS)
	if err == nil && q.Has("to") {
		to, err = strconv.ParseInt(q.Get("to"), 10, 64)
	}
	// Allow the adjacent hour for local replay delay adjustments.
	if err != nil || from <= 0 || from%db.HourMS != 0 || to%db.HourMS != 0 ||
		to <= from || to-from > 24*db.HourMS || from > time.Now().UnixMilli() ||
		from < start/db.HourMS*db.HourMS-db.HourMS || to > ((end+db.HourMS-1)/db.HourMS+1)*db.HourMS {
		writeErr(w, 400, "invalid activity range")
		return
	}
	// While live, the archiver owns the open UTC hour. Only request
	// historical imports for hours that have already ended.
	archiveEnd := time.Now()
	if v.IsLive {
		archiveEnd = archiveEnd.Truncate(time.Hour)
	}
	if r.Method == "POST" {
		if !generation() {
			writeErr(w, 403, "generation disabled")
			return
		}
		if q.Get("recover") == "1" {
			if !v.IsLive {
				writeErr(w, 422, "stream is offline")
				return
			}
			s.activityCache.Lock()
			s.activityCache.recoverLive = true
			s.activityCache.Unlock()
			w.WriteHeader(http.StatusAccepted)
			return
		}
		hours := activityHours(from, min(to, archiveEnd.UnixMilli()), max(s.activityCutoff(), generationFloor()))
		if len(hours) == 0 {
			writeErr(w, 422, "outside generation window")
			return
		}
		if err := store.QueueActivity(r.Context(), hours, requestedOnly(), q.Get("auto") != "1"); err != nil {
			writeErr(w, 500, "queue failed")
			return
		}
		slog.Info("activity requested", "hours", len(hours), "from", hours[0])
		w.WriteHeader(202)
		return
	}
	selected := map[string]bool{}
	var names []string
	for _, name := range strings.Split(q.Get("emotes"), ",") {
		if name == "" || selected[name] {
			continue
		}
		if !validActivityEmote(name) || len(names) >= 5 {
			writeErr(w, 400, "invalid selection")
			return
		}
		selected[name] = true
		names = append(names, name)
	}
	sort.Strings(names)
	hours, err := store.Activity(r.Context(), max(from, s.activityCutoff()), to)
	if err != nil {
		writeErr(w, 500, "activity unavailable")
		return
	}
	// A completed chat window can enqueue a dormant row before a viewer
	// opens the archive. It must still look missing to the requesting client.
	if requestedOnly() {
		visible := hours[:0]
		for _, a := range hours {
			if a.Live || a.Requested || a.Payload != nil && a.Catalog != "" {
				visible = append(visible, a)
			}
		}
		hours = visible
	}
	// A pending import for one hour must not hide the action for other gaps.
	eligible := activityHours(from, min(to, archiveEnd.UnixMilli()), max(s.activityCutoff(), generationFloor()))
	missing := make(map[int64]bool)
	for _, h := range eligible {
		missing[h] = true
	}
	unrequested := len(missing)
	for i, a := range hours {
		if a.Live {
			continue
		}
		// A queued open hour cannot be imported yet. Live updates arrive by SSE.
		if v.IsLive && a.Hour >= archiveEnd.UnixMilli() {
			hours[i].Pending = false
		}
		if missing[a.Hour] {
			unrequested--
		}
		if a.Pending || (a.Payload != nil && a.Catalog != "") {
			delete(missing, a.Hour)
		}
	}
	canGenerate := generation() && len(missing) > 0
	automatic := generation() && unrequested > 0
	var key strings.Builder
	fmt.Fprintf(&key, "%d/%d/%q/%t/%d", from, to, names, generation(), db.ActivityRules)
	fmt.Fprintf(&key, "/%d/%t/%t", generationFloor(), canGenerate, automatic)
	for _, a := range hours {
		fmt.Fprintf(&key, "/%d:%d:%t", a.Hour, a.Revision, a.Pending)
	}
	tag := fmt.Sprintf(`"%x"`, sha256.Sum256([]byte(key.String())))
	if s.activityBudget > 0 && generation() {
		cache := &s.activityCache
		cache.Lock()
		if cache.touched == nil {
			cache.touched = map[int64]bool{}
		}
		for _, a := range hours {
			if a.Payload != nil {
				cache.touched[a.Hour] = true
			}
		}
		cache.Unlock()
	}
	w.Header().Set("ETag", tag)
	w.Header().Set("Cache-Control", "private, no-cache")
	if activityDisplayMode() == "public" {
		w.Header().Set("Cache-Control", "public, max-age=5")
	}
	if r.Header.Get("If-None-Match") == tag {
		w.WriteHeader(304)
		return
	}
	cache := &s.activityCache
	cache.Lock()
	body := cache.entries[tag]
	cache.Unlock()
	if body == nil {
		body, err = renderActivity(hours, selected, canGenerate, automatic)
		if err != nil {
			writeErr(w, 500, "invalid activity")
			return
		}
		cache.Lock()
		if cache.entries == nil || len(cache.entries) >= 8 {
			cache.entries = map[string][]byte{}
		}
		cache.entries[tag] = body
		cache.Unlock()
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(body)
	slog.Debug("activity served", "duration", time.Since(started), "hours", len(hours))
}

// Capture only aggregate replay performance during the request-only rollout.
// Bound the window independently of the number of viewers.
type replayTimings struct {
	sync.Mutex
	samples         [512]time.Duration
	count, failures int
}

func (t *replayTimings) record(elapsed time.Duration, status int) {
	t.Lock()
	defer t.Unlock()
	t.samples[t.count%len(t.samples)] = elapsed
	t.count++
	if status >= 500 {
		t.failures++
	}
}

func (t *replayTimings) drain() (count, failures int, p95 time.Duration) {
	t.Lock()
	count, failures = t.count, t.failures
	t.count, t.failures = 0, 0
	values := append([]time.Duration(nil), t.samples[:min(count, len(t.samples))]...)
	t.Unlock()
	if len(values) > 0 {
		sort.Slice(values, func(i, j int) bool { return values[i] < values[j] })
		p95 = values[(len(values)*95-1)/100]
	}
	return
}
