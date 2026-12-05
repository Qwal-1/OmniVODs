package db

import (
	"context"
	"math"
)

type TopVODStat struct {
	VODID    string `json:"vodId"`
	Title    string `json:"title"`
	Date     string `json:"date"`
	Watchers int    `json:"watchers"`
}

type AdminDBStats struct {
	TotalUsers         int            `json:"totalUsers"`
	NewUsers24h        int            `json:"newUsers24h"`
	NewUsers7d         int            `json:"newUsers7d"`
	ActiveSessions15m  int            `json:"activeSessions15m"`
	ActiveSessions24h  int            `json:"activeSessions24h"`
	OAuthByProvider    map[string]int `json:"oauthByProvider"`
	WatchedUsers24h    int            `json:"watchedUsers24h"`
	TotalWatchRecords  int            `json:"totalWatchRecords"`
	TotalHoursWatched  float64        `json:"totalHoursWatched"`
	TopVODs7d          []TopVODStat   `json:"topVods7d"`
	TotalVODs          int            `json:"totalVods"`
	YouTubeVODs        int            `json:"youtubeVods"`
	KickVODs           int            `json:"kickVods"`
	TotalChapters      int            `json:"totalChapters"`
	CachedChatMessages int            `json:"cachedChatMessages"`
}

func (s *PostgresStore) GetAdminStats(ctx context.Context) (AdminDBStats, error) {
	out := AdminDBStats{
		OAuthByProvider: map[string]int{},
		TopVODs7d:       []TopVODStat{},
	}

	var totalWatchedSec int64
	err := s.pool.QueryRow(ctx, `
		SELECT
			(SELECT COUNT(*) FROM users),
			(SELECT COUNT(*) FROM users WHERE created_at > NOW() - INTERVAL '24 hours'),
			(SELECT COUNT(*) FROM users WHERE created_at > NOW() - INTERVAL '7 days'),
			(SELECT COUNT(DISTINCT user_id) FROM sessions WHERE last_seen_at > NOW() - INTERVAL '15 minutes' AND expires_at > NOW()),
			(SELECT COUNT(DISTINCT user_id) FROM sessions WHERE last_seen_at > NOW() - INTERVAL '24 hours' AND expires_at > NOW()),
			(SELECT COUNT(DISTINCT user_id) FROM user_vod_progress WHERE last_watched_at > NOW() - INTERVAL '24 hours'),
			(SELECT COUNT(*) FROM user_vod_progress),
			(SELECT COALESCE(SUM(watched_sec), 0) FROM user_vod_progress),
			(SELECT COUNT(*) FROM vods),
			(SELECT COUNT(*) FROM vods WHERE source = 'youtube'),
			(SELECT COUNT(*) FROM vods WHERE source = 'kick'),
			(SELECT COUNT(*) FROM chapters),
			(SELECT COUNT(*) FROM chat_messages)
	`).Scan(
		&out.TotalUsers,
		&out.NewUsers24h,
		&out.NewUsers7d,
		&out.ActiveSessions15m,
		&out.ActiveSessions24h,
		&out.WatchedUsers24h,
		&out.TotalWatchRecords,
		&totalWatchedSec,
		&out.TotalVODs,
		&out.YouTubeVODs,
		&out.KickVODs,
		&out.TotalChapters,
		&out.CachedChatMessages,
	)
	if err != nil {
		return out, err
	}
	out.TotalHoursWatched = math.Round((float64(totalWatchedSec)/3600.0)*10) / 10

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

	return out, nil
}
