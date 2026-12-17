package db

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

type TopVODStat struct {
	VODID    string `json:"vodId"`
	Title    string `json:"title"`
	Date     string `json:"date"`
	Watchers int64  `json:"watchers"`
}

type DailyStat struct {
	Day            string `json:"day"`
	UniqueVisitors int    `json:"uniqueVisitors"`
	UniqueWatchers int    `json:"uniqueWatchers"`
	VODViews       int    `json:"vodViews"`
	NewUsers       int    `json:"newUsers"`
	TotalRequests  int64  `json:"totalRequests"`
	ChatRequests   int64  `json:"chatRequests"`
	KickRequests   int64  `json:"kickRequests"`
	SearchRequests int64  `json:"searchRequests"`
}

type AllTimeTrafficStats struct {
	DaysTracked           int   `json:"daysTracked"`
	UniqueVisitorsAllTime int64 `json:"uniqueVisitorsAllTime"`
	UniqueWatchersAllTime int64 `json:"uniqueWatchersAllTime"`
	ReturningVisitors     int64 `json:"returningVisitors"`
	UniqueVisitors7d      int64 `json:"uniqueVisitors7d"`
	UniqueVisitors30d     int64 `json:"uniqueVisitors30d"`
	TVVisitorsAllTime     int64 `json:"tvVisitorsAllTime"`
	TVVisitors7d          int64 `json:"tvVisitors7d"`
	TVVisitors30d         int64 `json:"tvVisitors30d"`
	UniqueVisitors        int64 `json:"uniqueVisitors"`
	UniqueWatchers        int64 `json:"uniqueWatchers"`
	VODViews              int64 `json:"vodViews"`
	TotalRequests         int64 `json:"totalRequests"`
	ChatRequests          int64 `json:"chatRequests"`
	KickRequests          int64 `json:"kickRequests"`
	SearchRequests        int64 `json:"searchRequests"`
	PeakWatching24h       int   `json:"peakWatching24h"`
	PeakWatching7d        int   `json:"peakWatching7d"`
	PeakWatchingAllTime   int   `json:"peakWatchingAllTime"`
	PeakActive24h         int   `json:"peakActive24h"`
	PeakActive7d          int   `json:"peakActive7d"`
	PeakActiveAllTime     int   `json:"peakActiveAllTime"`
}

type VODViewer struct {
	VODID  string
	IPHash int64
}

type TrafficDelta struct {
	Day             string
	UniqueVisitors  int
	UniqueWatchers  int
	TotalRequests   int64
	ChatRequests    int64
	KickRequests    int64
	SearchRequests  int64
	PeakActive      int
	PeakWatching    int
	VODViewers      []VODViewer
	VisitorHashes   map[int64]bool     // ip_hash -> watched
	TVVisitorHashes map[int64]struct{} // ip_hash seen via OmniVODsTV UA
}

type StorageTableStat struct {
	Name       string `json:"name"`
	Label      string `json:"label"`
	Rows       int64  `json:"rows"`
	TotalBytes int64  `json:"totalBytes"`
	TableBytes int64  `json:"tableBytes"`
	IndexBytes int64  `json:"indexBytes"`
}

type StorageCategoryStat struct {
	Key        string             `json:"key"`
	Label      string             `json:"label"`
	TotalBytes int64              `json:"totalBytes"`
	TableBytes int64              `json:"tableBytes"`
	IndexBytes int64              `json:"indexBytes"`
	Rows       int64              `json:"rows"`
	Tables     []StorageTableStat `json:"tables,omitempty"`
}

type AdminDBStats struct {
	TotalUsers         int                   `json:"totalUsers"`
	NewUsers24h        int                   `json:"newUsers24h"`
	NewUsers7d         int                   `json:"newUsers7d"`
	NewUsers30d        int                   `json:"newUsers30d"`
	ActiveSessions15m  int                   `json:"activeSessions15m"`
	ActiveSessions24h  int                   `json:"activeSessions24h"`
	ActiveSessions7d   int                   `json:"activeSessions7d"`
	ActiveSessions30d  int                   `json:"activeSessions30d"`
	OAuthByProvider    map[string]int        `json:"oauthByProvider"`
	WatchedUsers24h    int                   `json:"watchedUsers24h"`
	WatchedUsers7d     int                   `json:"watchedUsers7d"`
	WatchedUsers30d    int                   `json:"watchedUsers30d"`
	TotalWatchRecords  int                   `json:"totalWatchRecords"`
	TotalHoursWatched  float64               `json:"totalHoursWatched"`
	TopVODs7d          []TopVODStat          `json:"topVods7d"`
	TopVODsAllTime     []TopVODStat          `json:"topVodsAllTime"`
	AllTimeTraffic     AllTimeTrafficStats   `json:"allTimeTraffic"`
	DailyStats         []DailyStat           `json:"dailyStats"`
	TotalVODs          int                   `json:"totalVods"`
	YouTubeVODs        int                   `json:"youtubeVods"`
	KickVODs           int                   `json:"kickVods"`
	VODsWithChapters   int                   `json:"vodsWithChapters"`
	TotalLibraryHours  float64               `json:"totalLibraryHours"`
	TotalChapters      int                   `json:"totalChapters"`
	CachedChatMessages int                   `json:"cachedChatMessages"`
	DBSizeBytes        int64                 `json:"dbSizeBytes"`
	HeatmapSizeBytes   int64                 `json:"heatmapSizeBytes"`
	ChatTableSizeBytes int64                 `json:"chatTableSizeBytes"`
	StorageBreakdown   []StorageCategoryStat `json:"storageBreakdown"`
}

func (s *PostgresStore) GetOrCreateVisitorSalt(ctx context.Context) ([]byte, error) {
	var raw string
	err := s.pool.QueryRow(ctx, `SELECT value FROM site_meta WHERE key = 'visitor_salt'`).Scan(&raw)
	if err == nil {
		if b, decErr := hex.DecodeString(raw); decErr == nil && len(b) == 16 {
			return b, nil
		}
	}
	var salt [16]byte
	_, _ = rand.Read(salt[:])
	hexSalt := hex.EncodeToString(salt[:])
	_, _ = s.pool.Exec(ctx, `
		INSERT INTO site_meta (key, value) VALUES ('visitor_salt', $1)
		ON CONFLICT (key) DO NOTHING
	`, hexSalt)
	// Re-read in case another instance inserted concurrently.
	if err := s.pool.QueryRow(ctx, `SELECT value FROM site_meta WHERE key = 'visitor_salt'`).Scan(&raw); err == nil {
		if b, decErr := hex.DecodeString(raw); decErr == nil && len(b) == 16 {
			return b, nil
		}
	}
	return salt[:], nil
}

func (s *PostgresStore) FlushTrafficDelta(ctx context.Context, d TrafficDelta) error {
	if d.Day == "" {
		return nil
	}
	hasDaily := d.UniqueVisitors > 0 || d.UniqueWatchers > 0 ||
		d.TotalRequests > 0 || d.ChatRequests > 0 || d.KickRequests > 0 || d.SearchRequests > 0
	hasPeak := d.PeakActive > 0 || d.PeakWatching > 0
	if !hasDaily && !hasPeak && len(d.VODViewers) == 0 && len(d.VisitorHashes) == 0 && len(d.TVVisitorHashes) == 0 {
		return nil
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	newVODViews := 0
	if len(d.VODViewers) > 0 {
		byRawVOD := make(map[string][]int64)
		for _, v := range d.VODViewers {
			if v.VODID == "" {
				continue
			}
			byRawVOD[v.VODID] = append(byRawVOD[v.VODID], v.IPHash)
		}

		newByCanonical := make(map[string]int)
		for rawID, hashes := range byRawVOD {
			var canonicalID string
			if kickUUID, ok := strings.CutPrefix(rawID, "kick:"); ok && kickUUID != "" {
				err := tx.QueryRow(ctx, `
					SELECT id FROM vods
					WHERE kick_vod_id = $1
					ORDER BY CASE WHEN source = 'youtube' THEN 0 ELSE 1 END
					LIMIT 1
				`, kickUUID).Scan(&canonicalID)
				if errors.Is(err, pgx.ErrNoRows) {
					continue
				}
				if err != nil {
					return err
				}
			} else {
				err := tx.QueryRow(ctx, `SELECT id FROM vods WHERE id = $1`, rawID).Scan(&canonicalID)
				if errors.Is(err, pgx.ErrNoRows) {
					continue
				}
				if err != nil {
					return err
				}
			}

			tag, err := tx.Exec(ctx, `
				INSERT INTO vod_viewers (vod_id, ip_hash, viewed_at)
				SELECT $1, h, NOW()
				FROM UNNEST($2::bigint[]) AS t(h)
				ON CONFLICT (vod_id, ip_hash) DO NOTHING
			`, canonicalID, hashes)
			if err != nil {
				return err
			}
			if inserted := int(tag.RowsAffected()); inserted > 0 {
				newByCanonical[canonicalID] += inserted
				newVODViews += inserted
			}
		}

		for canonicalID, cnt := range newByCanonical {
			if _, err := tx.Exec(ctx, `
				INSERT INTO vod_stats (vod_id, views, last_viewed_at)
				VALUES ($1, $2, NOW())
				ON CONFLICT (vod_id) DO UPDATE SET
					views = vod_stats.views + EXCLUDED.views,
					last_viewed_at = NOW()
			`, canonicalID, cnt); err != nil {
				return err
			}
		}
	}

	if hasDaily || newVODViews > 0 {
		if _, err := tx.Exec(ctx, `
			INSERT INTO daily_stats (
				day, unique_visitors, unique_watchers, vod_views,
				total_requests, chat_requests, kick_requests, search_requests
			)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
			ON CONFLICT (day) DO UPDATE SET
				unique_visitors = daily_stats.unique_visitors + EXCLUDED.unique_visitors,
				unique_watchers = daily_stats.unique_watchers + EXCLUDED.unique_watchers,
				vod_views       = daily_stats.vod_views       + EXCLUDED.vod_views,
				total_requests  = daily_stats.total_requests  + EXCLUDED.total_requests,
				chat_requests   = daily_stats.chat_requests   + EXCLUDED.chat_requests,
				kick_requests   = daily_stats.kick_requests   + EXCLUDED.kick_requests,
				search_requests = daily_stats.search_requests + EXCLUDED.search_requests
		`, d.Day, d.UniqueVisitors, d.UniqueWatchers, newVODViews,
			d.TotalRequests, d.ChatRequests, d.KickRequests, d.SearchRequests); err != nil {
			return err
		}
	}

	if hasPeak {
		if _, err := tx.Exec(ctx, `
			INSERT INTO concurrent_peaks (hour_ts, peak_active, peak_watching)
			VALUES (date_trunc('hour', NOW()), $1, $2)
			ON CONFLICT (hour_ts) DO UPDATE SET
				peak_active   = GREATEST(concurrent_peaks.peak_active, EXCLUDED.peak_active),
				peak_watching = GREATEST(concurrent_peaks.peak_watching, EXCLUDED.peak_watching)
		`, d.PeakActive, d.PeakWatching); err != nil {
			return err
		}
	}

	if len(d.VisitorHashes) > 0 {
		hashes := make([]int64, 0, len(d.VisitorHashes))
		watchedFlags := make([]bool, 0, len(d.VisitorHashes))
		for h, w := range d.VisitorHashes {
			hashes = append(hashes, h)
			watchedFlags = append(watchedFlags, w)
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO visitor_seen (ip_hash, first_seen_at, last_seen_at, watched)
			SELECT h, NOW(), NOW(), w
			FROM UNNEST($1::bigint[], $2::boolean[]) AS t(h, w)
			ON CONFLICT (ip_hash) DO UPDATE SET
				last_seen_at = NOW(),
				watched = visitor_seen.watched OR EXCLUDED.watched
		`, hashes, watchedFlags); err != nil {
			return err
		}
	}

	if len(d.TVVisitorHashes) > 0 {
		tvHashes := make([]int64, 0, len(d.TVVisitorHashes))
		for h := range d.TVVisitorHashes {
			tvHashes = append(tvHashes, h)
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO visitor_seen (ip_hash, first_seen_at, last_seen_at, is_tv, last_tv_seen_at)
			SELECT h, NOW(), NOW(), TRUE, NOW()
			FROM UNNEST($1::bigint[]) AS t(h)
			ON CONFLICT (ip_hash) DO UPDATE SET
				last_seen_at = NOW(),
				is_tv = TRUE,
				last_tv_seen_at = NOW()
		`, tvHashes); err != nil {
			return err
		}
	}

	return tx.Commit(ctx)
}

func (s *PostgresStore) GetAdminStats(ctx context.Context) (AdminDBStats, error) {
	out := AdminDBStats{
		OAuthByProvider:  map[string]int{},
		TopVODs7d:        []TopVODStat{},
		TopVODsAllTime:   []TopVODStat{},
		DailyStats:       []DailyStat{},
		StorageBreakdown: []StorageCategoryStat{},
	}

	var totalWatchedSec int64
	var totalLibrarySec int64
	err := s.pool.QueryRow(ctx, `
		WITH
			u AS (
				SELECT
					COUNT(*) AS total_users,
					COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '24 hours') AS new_24h,
					COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '7 days') AS new_7d,
					COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '30 days') AS new_30d
				FROM users
			),
			s AS (
				SELECT
					COUNT(DISTINCT user_id) FILTER (WHERE last_seen_at > NOW() - INTERVAL '15 minutes') AS active_15m,
					COUNT(DISTINCT user_id) FILTER (WHERE last_seen_at > NOW() - INTERVAL '24 hours') AS active_24h,
					COUNT(DISTINCT user_id) FILTER (WHERE last_seen_at > NOW() - INTERVAL '7 days') AS active_7d,
					COUNT(DISTINCT user_id) FILTER (WHERE last_seen_at > NOW() - INTERVAL '30 days') AS active_30d
				FROM sessions
				WHERE expires_at > NOW()
			),
			p AS (
				SELECT
					COUNT(DISTINCT user_id) FILTER (WHERE last_watched_at > NOW() - INTERVAL '24 hours') AS watched_24h,
					COUNT(DISTINCT user_id) FILTER (WHERE last_watched_at > NOW() - INTERVAL '7 days') AS watched_7d,
					COUNT(DISTINCT user_id) FILTER (WHERE last_watched_at > NOW() - INTERVAL '30 days') AS watched_30d,
					COUNT(*) AS total_records,
					COALESCE(SUM(watched_sec), 0) AS total_watched_sec
				FROM user_vod_progress
			),
			v AS (
				SELECT
					COUNT(*) AS total_vods,
					COUNT(*) FILTER (WHERE source = 'youtube') AS yt_vods,
					COUNT(*) FILTER (WHERE source = 'kick') AS kick_vods,
					COALESCE(SUM(duration_sec) FILTER (WHERE source = 'youtube'), 0) AS total_lib_sec
				FROM vods
			),
			c AS (
				SELECT
					COUNT(DISTINCT vod_id) AS vods_with_chapters,
					COUNT(*) AS total_chapters
				FROM chapters
			)
		SELECT
			u.total_users, u.new_24h, u.new_7d, u.new_30d,
			s.active_15m, s.active_24h, s.active_7d, s.active_30d,
			p.watched_24h, p.watched_7d, p.watched_30d, p.total_records, p.total_watched_sec,
			v.total_vods, v.yt_vods, v.kick_vods,
			c.vods_with_chapters, v.total_lib_sec, c.total_chapters,
			COALESCE((SELECT n_live_tup FROM pg_stat_user_tables WHERE relname = 'chat_messages'), 0),
			pg_database_size(current_database()),
			pg_total_relation_size('chat_messages'),
			pg_total_relation_size('chat_activity') + pg_total_relation_size('chat_activity_live')
		FROM u, s, p, v, c
	`).Scan(
		&out.TotalUsers,
		&out.NewUsers24h,
		&out.NewUsers7d,
		&out.NewUsers30d,
		&out.ActiveSessions15m,
		&out.ActiveSessions24h,
		&out.ActiveSessions7d,
		&out.ActiveSessions30d,
		&out.WatchedUsers24h,
		&out.WatchedUsers7d,
		&out.WatchedUsers30d,
		&out.TotalWatchRecords,
		&totalWatchedSec,
		&out.TotalVODs,
		&out.YouTubeVODs,
		&out.KickVODs,
		&out.VODsWithChapters,
		&totalLibrarySec,
		&out.TotalChapters,
		&out.CachedChatMessages,
		&out.DBSizeBytes,
		&out.ChatTableSizeBytes,
		&out.HeatmapSizeBytes,
	)
	if err != nil {
		return out, err
	}
	out.TotalHoursWatched = math.Round((float64(totalWatchedSec)/3600.0)*10) / 10
	out.TotalLibraryHours = math.Round((float64(totalLibrarySec)/3600.0)*10) / 10

	// All-time persistent traffic + true all-time unique visitors (single pass per table).
	if err := s.pool.QueryRow(ctx, `
		WITH
			ds AS (
				SELECT
					COUNT(*) AS days_tracked,
					COALESCE(SUM(unique_visitors), 0) AS unique_visitors,
					COALESCE(SUM(unique_watchers), 0) AS unique_watchers,
					COALESCE(SUM(vod_views), 0) AS vod_views,
					COALESCE(SUM(total_requests), 0) AS total_requests,
					COALESCE(SUM(chat_requests), 0) AS chat_requests,
					COALESCE(SUM(kick_requests), 0) AS kick_requests,
					COALESCE(SUM(search_requests), 0) AS search_requests
				FROM daily_stats
			),
			vs AS (
				SELECT
					COUNT(*) AS unique_all,
					COUNT(*) FILTER (WHERE watched) AS watchers_all,
					COUNT(*) FILTER (WHERE last_seen_at - first_seen_at > INTERVAL '24 hours') AS returning_all,
					COUNT(*) FILTER (WHERE last_seen_at > NOW() - INTERVAL '7 days') AS unique_7d,
					COUNT(*) FILTER (WHERE last_seen_at > NOW() - INTERVAL '30 days') AS unique_30d,
					COUNT(*) FILTER (WHERE is_tv) AS tv_all,
					COUNT(*) FILTER (WHERE is_tv AND last_tv_seen_at > NOW() - INTERVAL '7 days') AS tv_7d,
					COUNT(*) FILTER (WHERE is_tv AND last_tv_seen_at > NOW() - INTERVAL '30 days') AS tv_30d
				FROM visitor_seen
			),
			cp AS (
				SELECT
					COALESCE(MAX(peak_watching) FILTER (WHERE hour_ts >= NOW() - INTERVAL '24 hours'), 0) AS peak_watching_24h,
					COALESCE(MAX(peak_watching) FILTER (WHERE hour_ts >= NOW() - INTERVAL '7 days'), 0) AS peak_watching_7d,
					COALESCE(MAX(peak_watching), 0) AS peak_watching_all,
					COALESCE(MAX(peak_active) FILTER (WHERE hour_ts >= NOW() - INTERVAL '24 hours'), 0) AS peak_active_24h,
					COALESCE(MAX(peak_active) FILTER (WHERE hour_ts >= NOW() - INTERVAL '7 days'), 0) AS peak_active_7d,
					COALESCE(MAX(peak_active), 0) AS peak_active_all
				FROM concurrent_peaks
			)
		SELECT
			ds.days_tracked,
			vs.unique_all, vs.watchers_all, vs.returning_all, vs.unique_7d, vs.unique_30d,
			vs.tv_all, vs.tv_7d, vs.tv_30d,
			ds.unique_visitors, ds.unique_watchers, ds.vod_views, ds.total_requests,
			ds.chat_requests, ds.kick_requests, ds.search_requests,
			cp.peak_watching_24h, cp.peak_watching_7d, cp.peak_watching_all,
			cp.peak_active_24h, cp.peak_active_7d, cp.peak_active_all
		FROM ds, vs, cp
	`).Scan(
		&out.AllTimeTraffic.DaysTracked,
		&out.AllTimeTraffic.UniqueVisitorsAllTime,
		&out.AllTimeTraffic.UniqueWatchersAllTime,
		&out.AllTimeTraffic.ReturningVisitors,
		&out.AllTimeTraffic.UniqueVisitors7d,
		&out.AllTimeTraffic.UniqueVisitors30d,
		&out.AllTimeTraffic.TVVisitorsAllTime,
		&out.AllTimeTraffic.TVVisitors7d,
		&out.AllTimeTraffic.TVVisitors30d,
		&out.AllTimeTraffic.UniqueVisitors,
		&out.AllTimeTraffic.UniqueWatchers,
		&out.AllTimeTraffic.VODViews,
		&out.AllTimeTraffic.TotalRequests,
		&out.AllTimeTraffic.ChatRequests,
		&out.AllTimeTraffic.KickRequests,
		&out.AllTimeTraffic.SearchRequests,
		&out.AllTimeTraffic.PeakWatching24h,
		&out.AllTimeTraffic.PeakWatching7d,
		&out.AllTimeTraffic.PeakWatchingAllTime,
		&out.AllTimeTraffic.PeakActive24h,
		&out.AllTimeTraffic.PeakActive7d,
		&out.AllTimeTraffic.PeakActiveAllTime,
	); err != nil {
		return out, err
	}

	// Last 30 days of daily stats + new OAuth signups per UTC day (chronological).
	dailyByDay := map[string]DailyStat{}
	dailyRows, err := s.pool.Query(ctx, `
		SELECT day, unique_visitors, unique_watchers, vod_views,
		       total_requests, chat_requests, kick_requests, search_requests
		FROM daily_stats
		WHERE day >= to_char(NOW() AT TIME ZONE 'UTC' - INTERVAL '29 days', 'YYYY-MM-DD')
	`)
	if err != nil {
		return out, err
	}
	defer dailyRows.Close()
	for dailyRows.Next() {
		var ds DailyStat
		if err := dailyRows.Scan(
			&ds.Day, &ds.UniqueVisitors, &ds.UniqueWatchers, &ds.VODViews,
			&ds.TotalRequests, &ds.ChatRequests, &ds.KickRequests, &ds.SearchRequests,
		); err != nil {
			return out, err
		}
		dailyByDay[ds.Day] = ds
	}
	if err := dailyRows.Err(); err != nil {
		return out, err
	}

	userRows, err := s.pool.Query(ctx, `
		SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, COUNT(*)
		FROM users
		WHERE created_at >= (date_trunc('day', NOW() AT TIME ZONE 'UTC') - INTERVAL '29 days')
		GROUP BY 1
	`)
	if err == nil {
		defer userRows.Close()
		for userRows.Next() {
			var day string
			var cnt int
			if err := userRows.Scan(&day, &cnt); err == nil {
				ds := dailyByDay[day]
				ds.Day = day
				ds.NewUsers = cnt
				dailyByDay[day] = ds
			}
		}
	}

	// Build a continuous daily series from the earliest recorded day (up to 30 days) through today.
	nowUTC := time.Now().UTC()
	earliest := nowUTC
	for dayStr := range dailyByDay {
		if t, err := time.Parse("2006-01-02", dayStr); err == nil && t.Before(earliest) {
			earliest = t
		}
	}
	minStart := nowUTC.Truncate(24*time.Hour).AddDate(0, 0, -29)
	if earliest.Before(minStart) {
		earliest = minStart
	}
	// Show at least 7 days on the chart so the timeline looks clean even on day 1.
	defaultStart := nowUTC.Truncate(24*time.Hour).AddDate(0, 0, -6)
	if earliest.After(defaultStart) {
		earliest = defaultStart
	}
	todayUTC := nowUTC.Truncate(24 * time.Hour)
	for cur := earliest.Truncate(24 * time.Hour); !cur.After(todayUTC); cur = cur.AddDate(0, 0, 1) {
		dayStr := cur.Format("2006-01-02")
		if ds, ok := dailyByDay[dayStr]; ok {
			out.DailyStats = append(out.DailyStats, ds)
		} else {
			out.DailyStats = append(out.DailyStats, DailyStat{Day: dayStr})
		}
	}

	// OAuth provider breakdown.
	provRows, err := s.pool.Query(ctx, `
		SELECT provider, COUNT(*)
		FROM oauth_accounts
		GROUP BY provider
		ORDER BY COUNT(*) DESC, provider ASC
	`)
	if err != nil {
		return out, err
	}
	defer provRows.Close()
	for provRows.Next() {
		var provider string
		var cnt int
		if err := provRows.Scan(&provider, &cnt); err != nil {
			return out, err
		}
		out.OAuthByProvider[provider] = cnt
	}
	if err := provRows.Err(); err != nil {
		return out, err
	}

	// Top VODs (7d, logged-in).
	topRows, err := s.pool.Query(ctx, `
		SELECT p.vod_id, COALESCE(v.title, p.vod_id), COALESCE(v.date, ''), COUNT(DISTINCT p.user_id) AS watchers
		FROM user_vod_progress p
		LEFT JOIN vods v ON v.id = p.vod_id
		WHERE p.last_watched_at > NOW() - INTERVAL '7 days'
		GROUP BY p.vod_id, v.title, v.date
		ORDER BY watchers DESC, MAX(p.last_watched_at) DESC
		LIMIT 5
	`)
	if err != nil {
		return out, err
	}
	defer topRows.Close()
	for topRows.Next() {
		var item TopVODStat
		if err := topRows.Scan(&item.VODID, &item.Title, &item.Date, &item.Watchers); err != nil {
			return out, err
		}
		out.TopVODs7d = append(out.TopVODs7d, item)
	}
	if err := topRows.Err(); err != nil {
		return out, err
	}

	// Top VODs (All-Time, all visitors via vod_stats).
	allTimeRows, err := s.pool.Query(ctx, `
		SELECT vs.vod_id, COALESCE(v.title, vs.vod_id), COALESCE(v.date, ''), vs.views
		FROM vod_stats vs
		LEFT JOIN vods v ON v.id = vs.vod_id
		ORDER BY vs.views DESC, vs.last_viewed_at DESC
		LIMIT 8
	`)
	if err != nil {
		return out, err
	}
	defer allTimeRows.Close()
	for allTimeRows.Next() {
		var item TopVODStat
		if err := allTimeRows.Scan(&item.VODID, &item.Title, &item.Date, &item.Watchers); err != nil {
			return out, err
		}
		out.TopVODsAllTime = append(out.TopVODsAllTime, item)
	}
	if err := allTimeRows.Err(); err != nil {
		return out, err
	}

	// Detailed per-table storage breakdown grouped by logical category.
	storageRows, err := s.pool.Query(ctx, `
		SELECT
			relname,
			COALESCE(n_live_tup, 0),
			pg_total_relation_size(relid),
			pg_table_size(relid),
			pg_indexes_size(relid)
		FROM pg_stat_user_tables
		WHERE schemaname = 'public'
		ORDER BY pg_total_relation_size(relid) DESC, relname ASC
	`)
	if err != nil {
		return out, err
	}
	defer storageRows.Close()
	var rawTables []StorageTableStat
	for storageRows.Next() {
		var tbl StorageTableStat
		if err := storageRows.Scan(&tbl.Name, &tbl.Rows, &tbl.TotalBytes, &tbl.TableBytes, &tbl.IndexBytes); err != nil {
			return out, err
		}
		rawTables = append(rawTables, tbl)
	}
	if err := storageRows.Err(); err != nil {
		return out, err
	}
	out.StorageBreakdown = buildStorageBreakdown(rawTables, out.DBSizeBytes)

	return out, nil
}

type storageTableMeta struct {
	categoryKey   string
	categoryLabel string
	tableLabel    string
}

var storageTableCatalog = map[string]storageTableMeta{
	"chat_activity_live": {categoryKey: "heatmaps", categoryLabel: "Heatmaps", tableLabel: "Live chat heatmaps"},
	"chat_activity":      {categoryKey: "heatmaps", categoryLabel: "Heatmaps", tableLabel: "Hourly chat heatmaps"},
	"activity_discovery": {categoryKey: "heatmaps", categoryLabel: "Heatmaps", tableLabel: "Archive discovery queue"},
	"chat_messages":      {categoryKey: "chat", categoryLabel: "Chat Cache", tableLabel: "Cached chat messages"},
	"chat_cache_windows": {categoryKey: "chat", categoryLabel: "Chat Cache", tableLabel: "Chat cache windows"},
	"dgg_polls":          {categoryKey: "chat", categoryLabel: "Chat Cache", tableLabel: "Archived DGG polls"},
	"chapters":           {categoryKey: "chapters", categoryLabel: "Chapter Cache", tableLabel: "Chapters & search indexes"},
	"vods":               {categoryKey: "vods", categoryLabel: "VOD Library", tableLabel: "VOD metadata & search indexes"},
	"kick_vods":          {categoryKey: "vods", categoryLabel: "VOD Library", tableLabel: "Kick VOD cache"},
	"users":              {categoryKey: "users", categoryLabel: "Users & Settings", tableLabel: "Accounts & preferences"},
	"oauth_accounts":     {categoryKey: "users", categoryLabel: "Users & Settings", tableLabel: "Linked OAuth logins"},
	"sessions":           {categoryKey: "users", categoryLabel: "Users & Settings", tableLabel: "Login sessions"},
	"user_vod_progress":  {categoryKey: "watch_history", categoryLabel: "Watch History & Sync", tableLabel: "Watch progress"},
	"user_vod_sync":      {categoryKey: "watch_history", categoryLabel: "Watch History & Sync", tableLabel: "Custom chat sync offsets"},
	"vod_viewers":        {categoryKey: "analytics", categoryLabel: "Analytics & Traffic", tableLabel: "Unique VOD viewer hashes"},
	"visitor_seen":       {categoryKey: "analytics", categoryLabel: "Analytics & Traffic", tableLabel: "Unique visitor hashes"},
	"vod_stats":          {categoryKey: "analytics", categoryLabel: "Analytics & Traffic", tableLabel: "Per-VOD view counts"},
	"daily_stats":        {categoryKey: "analytics", categoryLabel: "Analytics & Traffic", tableLabel: "Daily traffic aggregates"},
	"concurrent_peaks":   {categoryKey: "analytics", categoryLabel: "Analytics & Traffic", tableLabel: "Hourly peak viewers"},
	"site_meta":          {categoryKey: "other", categoryLabel: "System & Overhead", tableLabel: "Site metadata"},
}

func buildStorageBreakdown(rawTables []StorageTableStat, dbSizeBytes int64) []StorageCategoryStat {
	byKey := map[string]*StorageCategoryStat{}
	var trackedBytes int64

	for _, tbl := range rawTables {
		meta, ok := storageTableCatalog[tbl.Name]
		if !ok {
			meta = storageTableMeta{
				categoryKey:   "other",
				categoryLabel: "System & Overhead",
				tableLabel:    tbl.Name,
			}
		}
		tbl.Label = meta.tableLabel
		trackedBytes += tbl.TotalBytes

		cat, exists := byKey[meta.categoryKey]
		if !exists {
			cat = &StorageCategoryStat{
				Key:   meta.categoryKey,
				Label: meta.categoryLabel,
			}
			byKey[meta.categoryKey] = cat
		}
		cat.TotalBytes += tbl.TotalBytes
		cat.TableBytes += tbl.TableBytes
		cat.IndexBytes += tbl.IndexBytes
		cat.Rows += tbl.Rows
		cat.Tables = append(cat.Tables, tbl)
	}

	if overhead := dbSizeBytes - trackedBytes; overhead > 0 {
		cat, exists := byKey["other"]
		if !exists {
			cat = &StorageCategoryStat{
				Key:   "other",
				Label: "System & Overhead",
			}
			byKey["other"] = cat
		}
		cat.TotalBytes += overhead
		cat.TableBytes += overhead
		cat.Tables = append(cat.Tables, StorageTableStat{
			Name:       "pg_catalog",
			Label:      "Postgres catalogs & overhead",
			TotalBytes: overhead,
			TableBytes: overhead,
		})
	}

	out := make([]StorageCategoryStat, 0, len(byKey))
	for _, cat := range byKey {
		sort.Slice(cat.Tables, func(i, j int) bool {
			if cat.Tables[i].TotalBytes != cat.Tables[j].TotalBytes {
				return cat.Tables[i].TotalBytes > cat.Tables[j].TotalBytes
			}
			return cat.Tables[i].Name < cat.Tables[j].Name
		})
		out = append(out, *cat)
	}

	sort.Slice(out, func(i, j int) bool {
		if out[i].TotalBytes != out[j].TotalBytes {
			return out[i].TotalBytes > out[j].TotalBytes
		}
		return out[i].Label < out[j].Label
	})
	return out
}
