package db

import (
	"context"
	"crypto/rand"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed schema.sql
var schemaSQL string

var ErrNotFound = errors.New("not found")

type Store interface {
	Ping(ctx context.Context) error
	Close()

	PlayerDuration(ctx context.Context, id string) (int, error)
	UpsertVODWithChapters(ctx context.Context, v VOD, chapters []Chapter) error
	UpsertKickVOD(ctx context.Context, k KickVOD) error
	ListKickVODs(ctx context.Context) ([]KickVOD, error)
	GetKickVOD(ctx context.Context, uuid string) (*KickVOD, error)
	ExpireKickVOD(ctx context.Context, uuid string) (unlinked int64, deletedStandalone int64, err error)
	UpdateVODKickMatch(ctx context.Context, vodID string, kickUUID string, kickPartUUIDs []string, kickStartMs int64, kickTitle string) error
	FindYouTubeVODsByKickID(ctx context.Context, kickUUID string) ([]VOD, error)
	FindYouTubeVODsByDate(ctx context.Context, date string) ([]VOD, error)
	ListAllYouTubeVODs(ctx context.Context) ([]VOD, error)
	DeleteUndatedYouTubeVODs(ctx context.Context) (int64, error)
	MergeVODInto(ctx context.Context, fromID string, targetID string) error
	DeleteVOD(ctx context.Context, id string) error
	ClearSheetChapters(ctx context.Context, vodID, sheetID, sheetGID string) error

	ListVODs(ctx context.Context, params ListVODsParams) ([]VODListItem, int, error)
	GetVODDetail(ctx context.Context, id string, userID string) (*VODDetail, error)
	GetVODChapters(ctx context.Context, vodID string) ([]Chapter, error)
	UpdateVODSync(ctx context.Context, id string, override SyncOverride) (*VODDetail, error)
	UpdateUserVODSync(ctx context.Context, userID, vodID string, override SyncOverride) (*VODDetail, error)
	UpdateUserVODProgress(ctx context.Context, userID, vodID string, watchedSec int) error
	MergeUserVODProgress(ctx context.Context, userID string, items []ProgressMergeItem) error

	UpsertOAuthUser(ctx context.Context, provider, providerUserID, username, displayName, avatarURL string) (*User, error)
	CreateSession(ctx context.Context, tokenHash, userID, provider, providerUserID string, expiresAt time.Time) error
	GetSessionUser(ctx context.Context, tokenHash string) (*SessionUser, error)
	RenewSession(ctx context.Context, tokenHash string, expiresAt time.Time) (bool, error)
	UpdateUserPreferences(ctx context.Context, userID string, patch map[string]any) (map[string]any, error)
	DeleteSession(ctx context.Context, tokenHash string) error
	CleanupExpiredSessions(ctx context.Context) error

	HasCachedChatWindow(ctx context.Context, windowKey string) (bool, error)
	SaveChatMessages(ctx context.Context, windowKey string, startMs, endMs int64, msgs []ChatMessage) error
	InsertLiveChatMessages(ctx context.Context, msgs []ChatMessage) error
	MarkChatWindowComplete(ctx context.Context, windowKey string, startMs, endMs int64, msgCount int) error
	GetChatMessages(ctx context.Context, startMs, endMs int64, limit int, after ChatCursor) ([]ChatMessage, error)
	SearchChatMessages(ctx context.Context, startMs, endMs int64, query, nick string, aroundMs int64, limit int) ([]ChatMessage, error)
	GetRecentUserChatMessages(ctx context.Context, nick string, startMs, endMs int64, limit int) ([]ChatMessage, error)
	PruneOldChatLogs(ctx context.Context, cutoffMs int64) (int64, int64, error)

	UpsertDggPoll(ctx context.Context, poll DggPoll) error
	GetDggPolls(ctx context.Context, startMs, endMs int64) ([]DggPoll, error)

	GetAdminStats(ctx context.Context) (AdminDBStats, error)
	FlushTrafficDelta(ctx context.Context, delta TrafficDelta) error
	GetOrCreateVisitorSalt(ctx context.Context) ([]byte, error)
}

const (
	sessionTouchInterval   = 5 * time.Minute
	sessionTouchMaxEntries = 8192
)

type PostgresStore struct {
	pool           *pgxpool.Pool
	sessionTouchMu sync.Mutex
	sessionTouched map[string]time.Time
}

func NewPostgresStore(ctx context.Context, databaseURL string, maxConns int32) (*PostgresStore, error) {
	cfg, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		return nil, fmt.Errorf("parse database url: %w", err)
	}
	if maxConns <= 0 {
		maxConns = 25
	}
	cfg.MaxConns = maxConns
	cfg.MinConns = 2
	cfg.MaxConnLifetime = 30 * time.Minute
	cfg.MaxConnIdleTime = 5 * time.Minute
	cfg.HealthCheckPeriod = 30 * time.Second
	cfg.ConnConfig.ConnectTimeout = 5 * time.Second
	if cfg.ConnConfig.RuntimeParams == nil {
		cfg.ConnConfig.RuntimeParams = map[string]string{}
	}
	if _, exists := cfg.ConnConfig.RuntimeParams["statement_timeout"]; !exists {
		cfg.ConnConfig.RuntimeParams["statement_timeout"] = "20000"
	}

	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, fmt.Errorf("connect postgres: %w", err)
	}

	pingCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	if err := pool.Ping(pingCtx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("ping postgres: %w", err)
	}

	s := &PostgresStore{pool: pool}
	if err := s.migrate(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("migrate schema: %w", err)
	}
	return s, nil
}

func (s *PostgresStore) migrate(ctx context.Context) error {
	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return err
	}
	defer conn.Release()

	// Disable statement_timeout for startup DDL (e.g., index builds on large tables),
	// then restore the connection default before returning it to the pool.
	if _, err := conn.Exec(ctx, "SET statement_timeout = 0"); err != nil {
		return err
	}
	defer func() {
		resetCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		_, _ = conn.Exec(resetCtx, "RESET statement_timeout")
	}()

	_, err = conn.Exec(ctx, schemaSQL)
	return err
}

func (s *PostgresStore) Ping(ctx context.Context) error {
	return s.pool.Ping(ctx)
}

func (s *PostgresStore) Close() {
	s.pool.Close()
}

func (s *PostgresStore) PlayerDuration(ctx context.Context, id string) (int, error) {
	var verified int
	err := s.pool.QueryRow(ctx, `SELECT COALESCE((SELECT duration_sec FROM vods WHERE id=$1 AND duration_source=$2), 0)`, id, DurationYouTubePlayer).Scan(&verified)
	return verified, err
}

func (s *PostgresStore) UpsertVODWithChapters(ctx context.Context, v VOD, chapters []Chapter) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	kickVODIDs := v.KickVODIDs
	if len(kickVODIDs) <= 1 {
		kickVODIDs = []string{}
	}

	_, err = tx.Exec(ctx, `
		INSERT INTO vods (
			id, source, external_id, title, date, duration_sec, thumbnail_url,
			playback_url, sheet_start_ms, kick_start_ms, kick_vod_id, kick_vod_ids, manual_start_ms, manual_offset_sec,
			sheet_id, sheet_gid, sheet_row, from_youtube_rss, duration_source, updated_at
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,NOW())
		ON CONFLICT (id) DO UPDATE SET
			title = CASE
				WHEN EXCLUDED.title <> '' AND EXCLUDED.title NOT LIKE 'Destiny VOD (%' THEN EXCLUDED.title
				WHEN vods.title = '' OR vods.title LIKE 'Destiny VOD (%' THEN COALESCE(NULLIF(EXCLUDED.title, ''), vods.title)
				ELSE vods.title
			END,
			date = CASE WHEN EXCLUDED.date <> '' THEN EXCLUDED.date ELSE vods.date END,
			duration_sec = CASE
                WHEN EXCLUDED.duration_source > 0 AND EXCLUDED.duration_source >= vods.duration_source THEN EXCLUDED.duration_sec
                WHEN vods.duration_source > 0 THEN vods.duration_sec
                ELSE GREATEST(vods.duration_sec, EXCLUDED.duration_sec)
            END,
            duration_source = GREATEST(vods.duration_source, EXCLUDED.duration_source),
			thumbnail_url = CASE WHEN EXCLUDED.thumbnail_url <> '' THEN EXCLUDED.thumbnail_url ELSE vods.thumbnail_url END,
			playback_url = CASE WHEN EXCLUDED.playback_url <> '' THEN EXCLUDED.playback_url ELSE vods.playback_url END,
			sheet_start_ms = COALESCE(EXCLUDED.sheet_start_ms, vods.sheet_start_ms),
			kick_start_ms = COALESCE(EXCLUDED.kick_start_ms, vods.kick_start_ms),
			kick_vod_id = CASE WHEN EXCLUDED.kick_vod_id <> '' THEN EXCLUDED.kick_vod_id ELSE vods.kick_vod_id END,
			kick_vod_ids = CASE
				WHEN cardinality(EXCLUDED.kick_vod_ids) > 1 THEN EXCLUDED.kick_vod_ids
				WHEN EXCLUDED.kick_vod_id <> '' AND EXCLUDED.kick_vod_id <> vods.kick_vod_id THEN '{}'::text[]
				ELSE vods.kick_vod_ids
			END,
			sheet_id = CASE WHEN EXCLUDED.sheet_id <> '' THEN EXCLUDED.sheet_id ELSE vods.sheet_id END,
			sheet_gid = CASE WHEN EXCLUDED.sheet_gid <> '' THEN EXCLUDED.sheet_gid ELSE vods.sheet_gid END,
			sheet_row = CASE WHEN EXCLUDED.sheet_row > 0 THEN EXCLUDED.sheet_row ELSE vods.sheet_row END,
			from_youtube_rss = vods.from_youtube_rss OR EXCLUDED.from_youtube_rss,
			updated_at = NOW()
	`,
		v.ID, v.Source, v.ExternalID, v.Title, v.Date, v.DurationSec, v.ThumbnailURL,
		v.PlaybackURL, v.SheetStartMs, v.KickStartMs, v.KickVODID, kickVODIDs, v.ManualStartMs, v.ManualOffsetSec,
		v.SheetID, v.SheetGID, v.SheetRow, v.FromYouTubeRSS, v.DurationSource,
	)
	if err != nil {
		return fmt.Errorf("upsert vod %s: %w", v.ID, err)
	}

	if v.Source == "youtube" && v.KickVODID != "" {
		if err := moveKickProgressTx(ctx, tx, v.KickVODID, v.ID); err != nil {
			return err
		}
		if err := mergeVODViewsTx(ctx, tx, "kick:"+v.KickVODID, v.ID); err != nil {
			return err
		}
		for _, partUUID := range kickVODIDs {
			if partUUID != "" && partUUID != v.KickVODID {
				if err := mergeVODViewsTx(ctx, tx, "kick:"+partUUID, v.ID); err != nil {
					return err
				}
			}
		}
	}

	if len(chapters) > 0 {
		unchanged, err := chaptersUnchangedTx(ctx, tx, v.ID, chapters)
		if err != nil {
			return fmt.Errorf("check chapters %s: %w", v.ID, err)
		}
		if !unchanged {
			if _, err := tx.Exec(ctx, `DELETE FROM chapters WHERE vod_id = $1`, v.ID); err != nil {
				return fmt.Errorf("clear chapters %s: %w", v.ID, err)
			}
			n := len(chapters)
			vodIDs := make([]string, n)
			startSecs := make([]int, n)
			lengthLabels := make([]string, n)
			subjects := make([]string, n)
			topics := make([]string, n)
			positions := make([]int, n)
			for i, ch := range chapters {
				vodIDs[i] = v.ID
				startSecs[i] = ch.StartSec
				lengthLabels[i] = ch.LengthLabel
				subjects[i] = ch.Subject
				topics[i] = ch.Topic
				positions[i] = i
			}
			if _, err := tx.Exec(ctx, `
				INSERT INTO chapters (vod_id, start_sec, length_label, subject, topic, position)
				SELECT * FROM UNNEST($1::text[], $2::int[], $3::text[], $4::text[], $5::text[], $6::int[])
			`, vodIDs, startSecs, lengthLabels, subjects, topics, positions); err != nil {
				return fmt.Errorf("insert chapters %s: %w", v.ID, err)
			}
		}
	}

	return tx.Commit(ctx)
}

func chaptersUnchangedTx(ctx context.Context, tx pgx.Tx, vodID string, incoming []Chapter) (bool, error) {
	rows, err := tx.Query(ctx, `
		SELECT start_sec, length_label, subject, topic, position
		FROM chapters
		WHERE vod_id = $1
		ORDER BY position ASC
	`, vodID)
	if err != nil {
		return false, err
	}
	defer rows.Close()

	idx := 0
	for rows.Next() {
		if idx >= len(incoming) {
			return false, nil
		}
		var startSec, position int
		var lengthLabel, subject, topic string
		if err := rows.Scan(&startSec, &lengthLabel, &subject, &topic, &position); err != nil {
			return false, err
		}
		ch := incoming[idx]
		if startSec != ch.StartSec || lengthLabel != ch.LengthLabel || subject != ch.Subject || topic != ch.Topic || position != idx {
			return false, nil
		}
		idx++
	}
	if err := rows.Err(); err != nil {
		return false, err
	}
	return idx == len(incoming), nil
}

func isKickVODLive(k KickVOD) bool {
	return k.IsLive && time.Since(k.UpdatedAt) < 2*time.Hour
}

func (s *PostgresStore) UpsertKickVOD(ctx context.Context, k KickVOD) error {
	_, err := s.pool.Exec(ctx, `
		INSERT INTO kick_vods (uuid, slug, title, start_ms, duration_sec, thumbnail_url, source_url, is_live, updated_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW())
		ON CONFLICT (uuid) DO UPDATE SET
			slug = EXCLUDED.slug,
			title = EXCLUDED.title,
			start_ms = EXCLUDED.start_ms,
			duration_sec = EXCLUDED.duration_sec,
			thumbnail_url = EXCLUDED.thumbnail_url,
			source_url = CASE WHEN EXCLUDED.source_url <> '' THEN EXCLUDED.source_url ELSE kick_vods.source_url END,
			is_live = EXCLUDED.is_live,
			updated_at = NOW()
	`, k.UUID, k.Slug, k.Title, k.StartMs, k.DurationSec, k.ThumbnailURL, k.SourceURL, k.IsLive)
	return err
}

func (s *PostgresStore) ListKickVODs(ctx context.Context) ([]KickVOD, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT uuid, slug, title, start_ms, duration_sec, thumbnail_url, source_url, is_live, updated_at
		FROM kick_vods
		ORDER BY start_ms DESC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []KickVOD
	for rows.Next() {
		var k KickVOD
		if err := rows.Scan(&k.UUID, &k.Slug, &k.Title, &k.StartMs, &k.DurationSec, &k.ThumbnailURL, &k.SourceURL, &k.IsLive, &k.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, k)
	}
	return out, rows.Err()
}

func (s *PostgresStore) GetKickVOD(ctx context.Context, uuid string) (*KickVOD, error) {
	var k KickVOD
	err := s.pool.QueryRow(ctx, `
		SELECT uuid, slug, title, start_ms, duration_sec, thumbnail_url, source_url, is_live, updated_at
		FROM kick_vods WHERE uuid = $1
	`, uuid).Scan(&k.UUID, &k.Slug, &k.Title, &k.StartMs, &k.DurationSec, &k.ThumbnailURL, &k.SourceURL, &k.IsLive, &k.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &k, nil
}

// ExpireKickVOD cleans up an expired Kick VOD: unlinks it from any YouTube VOD (preserving the
// YouTube VOD, its chapters, progress, and kick_start_ms chat sync), deletes any standalone Kick
// library row, and removes the cached kick_vods record.
func (s *PostgresStore) ExpireKickVOD(ctx context.Context, uuid string) (int64, int64, error) {
	if uuid == "" {
		return 0, 0, nil
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return 0, 0, err
	}
	defer tx.Rollback(ctx)

	unlinkTag, err := tx.Exec(ctx, `
		UPDATE vods
		SET
			kick_vod_id = CASE
				WHEN kick_vod_id = $1 THEN COALESCE((array_remove(kick_vod_ids, $1))[1], '')
				ELSE kick_vod_id
			END,
			kick_vod_ids = CASE
				WHEN cardinality(array_remove(kick_vod_ids, $1)) > 1 THEN array_remove(kick_vod_ids, $1)
				ELSE '{}'::text[]
			END,
			updated_at = NOW()
		WHERE source <> 'kick' AND (kick_vod_id = $1 OR $1 = ANY(kick_vod_ids))
	`, uuid)
	if err != nil {
		return 0, 0, err
	}

	delTag, err := tx.Exec(ctx, `
		DELETE FROM vods
		WHERE source = 'kick' AND (id = $1 OR kick_vod_id = $2)
	`, "kick:"+uuid, uuid)
	if err != nil {
		return 0, 0, err
	}

	if _, err := tx.Exec(ctx, `DELETE FROM kick_vods WHERE uuid = $1`, uuid); err != nil {
		return 0, 0, err
	}

	if err := tx.Commit(ctx); err != nil {
		return 0, 0, err
	}
	return unlinkTag.RowsAffected(), delTag.RowsAffected(), nil
}

func (s *PostgresStore) UpdateVODKickMatch(ctx context.Context, vodID string, kickUUID string, kickPartUUIDs []string, kickStartMs int64, kickTitle string) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	if len(kickPartUUIDs) <= 1 {
		kickPartUUIDs = []string{}
	}

	if _, err := tx.Exec(ctx, `
		UPDATE vods SET
			kick_vod_id = $2,
			kick_vod_ids = $3,
			kick_start_ms = $4,
			title = CASE
				WHEN $5 <> '' AND (NOT from_youtube_rss OR title = '' OR title LIKE 'Destiny VOD (%') THEN $5
				ELSE title
			END,
			updated_at = NOW()
		WHERE id = $1
	`, vodID, kickUUID, kickPartUUIDs, kickStartMs, kickTitle); err != nil {
		return err
	}
	if kickUUID != "" && vodID != "kick:"+kickUUID {
		if err := moveKickProgressTx(ctx, tx, kickUUID, vodID); err != nil {
			return err
		}
		if err := mergeVODViewsTx(ctx, tx, "kick:"+kickUUID, vodID); err != nil {
			return err
		}
	}
	for _, partUUID := range kickPartUUIDs {
		if partUUID != "" && partUUID != kickUUID && vodID != "kick:"+partUUID {
			if err := mergeVODViewsTx(ctx, tx, "kick:"+partUUID, vodID); err != nil {
				return err
			}
		}
	}
	return tx.Commit(ctx)
}

// moveKickProgressTx carries watch progress from a standalone Kick row to the YouTube row that
// now represents the same stream. The most recently watched position wins. The Kick copy is
// removed so a later sync cannot bring back a position the viewer has since cleared.
// Later parts of a multi-part stream are left alone because their positions start at zero.
func moveKickProgressTx(ctx context.Context, tx pgx.Tx, kickUUID string, targetID string) error {
	fromID := "kick:" + kickUUID
	if _, err := tx.Exec(ctx, `
		INSERT INTO user_vod_progress (user_id, vod_id, watched_sec, completed, last_watched_at)
		SELECT user_id, $1, watched_sec, completed, last_watched_at
		FROM user_vod_progress
		WHERE vod_id = $2
		ON CONFLICT (user_id, vod_id) DO UPDATE SET
			watched_sec = EXCLUDED.watched_sec,
			completed = EXCLUDED.completed,
			last_watched_at = EXCLUDED.last_watched_at
		WHERE EXCLUDED.last_watched_at > user_vod_progress.last_watched_at
	`, targetID, fromID); err != nil {
		return fmt.Errorf("move kick progress %s -> %s: %w", fromID, targetID, err)
	}
	if _, err := tx.Exec(ctx, `DELETE FROM user_vod_progress WHERE vod_id = $1`, fromID); err != nil {
		return fmt.Errorf("clear moved kick progress %s: %w", fromID, err)
	}
	return nil
}

// mergeVODViewsTx moves unique viewers from fromID into targetID (deduplicated),
// recomputes targetID's vod_stats.views, and clears fromID's view rows so hidden/superseded
// rows don't duplicate entries in TopVODsAllTime.
func mergeVODViewsTx(ctx context.Context, tx pgx.Tx, fromID string, targetID string) error {
	if fromID == "" || targetID == "" || fromID == targetID {
		return nil
	}
	var hasFrom bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM vod_viewers WHERE vod_id = $1)`, fromID).Scan(&hasFrom); err != nil {
		return fmt.Errorf("check vod viewers %s: %w", fromID, err)
	}
	if !hasFrom {
		return nil
	}

	if _, err := tx.Exec(ctx, `
		INSERT INTO vod_viewers (vod_id, ip_hash, viewed_at)
		SELECT $1, ip_hash, viewed_at
		FROM vod_viewers
		WHERE vod_id = $2
		ON CONFLICT (vod_id, ip_hash) DO NOTHING
	`, targetID, fromID); err != nil {
		return fmt.Errorf("merge vod viewers %s -> %s: %w", fromID, targetID, err)
	}

	if _, err := tx.Exec(ctx, `
		INSERT INTO vod_stats (vod_id, views, last_viewed_at)
		SELECT
			$1,
			COUNT(*),
			COALESCE(
				GREATEST(
					(SELECT last_viewed_at FROM vod_stats WHERE vod_id = $1),
					(SELECT last_viewed_at FROM vod_stats WHERE vod_id = $2),
					MAX(viewed_at)
				),
				NOW()
			)
		FROM vod_viewers
		WHERE vod_id = $1
		HAVING COUNT(*) > 0
		ON CONFLICT (vod_id) DO UPDATE SET
			views = EXCLUDED.views,
			last_viewed_at = GREATEST(vod_stats.last_viewed_at, EXCLUDED.last_viewed_at)
	`, targetID, fromID); err != nil {
		return fmt.Errorf("merge vod stats %s -> %s: %w", fromID, targetID, err)
	}

	if _, err := tx.Exec(ctx, `DELETE FROM vod_viewers WHERE vod_id = $1`, fromID); err != nil {
		return fmt.Errorf("clear merged vod viewers %s: %w", fromID, err)
	}
	if _, err := tx.Exec(ctx, `DELETE FROM vod_stats WHERE vod_id = $1`, fromID); err != nil {
		return fmt.Errorf("clear merged vod stats %s: %w", fromID, err)
	}
	return nil
}

// ClearSheetChapters removes a livestream row's chapters and sheet reference, but only while the row
// still points at the given tab. Canonical uploads are never touched.
func (s *PostgresStore) ClearSheetChapters(ctx context.Context, vodID, sheetID, sheetGID string) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	tag, err := tx.Exec(ctx, `
		UPDATE vods SET sheet_id = '', sheet_gid = '', sheet_row = 0, updated_at = NOW()
		WHERE id = $1 AND sheet_id = $2 AND sheet_gid = $3 AND NOT from_youtube_rss
	`, vodID, sheetID, sheetGID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return nil
	}
	if _, err := tx.Exec(ctx, `DELETE FROM chapters WHERE vod_id = $1`, vodID); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *PostgresStore) DeleteVOD(ctx context.Context, id string) error {
	if id == "" {
		return nil
	}
	_, err := s.pool.Exec(ctx, `DELETE FROM vods WHERE id = $1`, id)
	return err
}

func (s *PostgresStore) FindYouTubeVODsByKickID(ctx context.Context, kickUUID string) ([]VOD, error) {
	if kickUUID == "" {
		return nil, nil
	}
	return s.queryYouTubeVODs(ctx, `
		SELECT
			v.id, v.source, v.external_id, v.title, v.date, v.duration_sec,
			v.thumbnail_url, v.playback_url, v.sheet_start_ms, v.kick_start_ms,
			v.kick_vod_id, v.kick_vod_ids, v.manual_start_ms, v.manual_offset_sec,
			v.sheet_id, v.sheet_gid, v.sheet_row, v.from_youtube_rss,
			(SELECT COUNT(*) FROM chapters c WHERE c.vod_id = v.id) AS chapter_count,
			v.created_at, v.updated_at
		FROM vods v
		WHERE v.source = 'youtube' AND (v.kick_vod_id = $1 OR $1 = ANY(v.kick_vod_ids))
		ORDER BY v.from_youtube_rss DESC, v.created_at ASC
	`, kickUUID)
}

func (s *PostgresStore) FindYouTubeVODsByDate(ctx context.Context, date string) ([]VOD, error) {
	if date == "" {
		return nil, nil
	}
	return s.queryYouTubeVODs(ctx, `
		SELECT
			v.id, v.source, v.external_id, v.title, v.date, v.duration_sec,
			v.thumbnail_url, v.playback_url, v.sheet_start_ms, v.kick_start_ms,
			v.kick_vod_id, v.kick_vod_ids, v.manual_start_ms, v.manual_offset_sec,
			v.sheet_id, v.sheet_gid, v.sheet_row, v.from_youtube_rss,
			(SELECT COUNT(*) FROM chapters c WHERE c.vod_id = v.id) AS chapter_count,
			v.created_at, v.updated_at
		FROM vods v
		WHERE v.source = 'youtube' AND v.date = $1
		ORDER BY v.from_youtube_rss DESC, v.created_at ASC
	`, date)
}

func (s *PostgresStore) ListAllYouTubeVODs(ctx context.Context) ([]VOD, error) {
	return s.queryYouTubeVODs(ctx, `
		SELECT
			v.id, v.source, v.external_id, v.title, v.date, v.duration_sec,
			v.thumbnail_url, v.playback_url, v.sheet_start_ms, v.kick_start_ms,
			v.kick_vod_id, v.kick_vod_ids, v.manual_start_ms, v.manual_offset_sec,
			v.sheet_id, v.sheet_gid, v.sheet_row, v.from_youtube_rss,
			(SELECT COUNT(*) FROM chapters c WHERE c.vod_id = v.id) AS chapter_count,
			v.created_at, v.updated_at
		FROM vods v
		WHERE v.source = 'youtube' AND v.date <> $1
		ORDER BY v.date DESC, v.created_at ASC
	`, "")
}

func (s *PostgresStore) DeleteUndatedYouTubeVODs(ctx context.Context) (int64, error) {
	tag, err := s.pool.Exec(ctx, `DELETE FROM vods WHERE source = 'youtube' AND date = ''`)
	if err != nil {
		return 0, err
	}
	return tag.RowsAffected(), nil
}

func (s *PostgresStore) queryYouTubeVODs(ctx context.Context, query string, arg any) ([]VOD, error) {
	rows, err := s.pool.Query(ctx, query, arg)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []VOD
	for rows.Next() {
		var v VOD
		if err := rows.Scan(
			&v.ID, &v.Source, &v.ExternalID, &v.Title, &v.Date, &v.DurationSec,
			&v.ThumbnailURL, &v.PlaybackURL, &v.SheetStartMs, &v.KickStartMs,
			&v.KickVODID, &v.KickVODIDs, &v.ManualStartMs, &v.ManualOffsetSec,
			&v.SheetID, &v.SheetGID, &v.SheetRow, &v.FromYouTubeRSS,
			&v.ChapterCount, &v.CreatedAt, &v.UpdatedAt,
		); err != nil {
			return nil, err
		}
		v.SheetURL = v.BuildSheetURL()
		out = append(out, v)
	}
	return out, rows.Err()
}

// MergeVODInto hands over LWOD sheet metadata, chapters, per-user progress/sync, and manual sync
// overrides from a superseded live-stream VOD (fromID) into the canonical OmniBased VOD (targetID),
// then deletes fromID.
func (s *PostgresStore) MergeVODInto(ctx context.Context, fromID string, targetID string) error {
	if fromID == "" || targetID == "" || fromID == targetID {
		return nil
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	var from, target VOD
	scanVOD := func(id string, dst *VOD) error {
		return tx.QueryRow(ctx, `
			SELECT
				id, source, external_id, title, date, duration_sec,
				thumbnail_url, playback_url, sheet_start_ms, kick_start_ms,
				kick_vod_id, kick_vod_ids, manual_start_ms, manual_offset_sec,
				sheet_id, sheet_gid, sheet_row, from_youtube_rss,
				(SELECT COUNT(*) FROM chapters c WHERE c.vod_id = vods.id) AS chapter_count
			FROM vods WHERE id = $1
		`, id).Scan(
			&dst.ID, &dst.Source, &dst.ExternalID, &dst.Title, &dst.Date, &dst.DurationSec,
			&dst.ThumbnailURL, &dst.PlaybackURL, &dst.SheetStartMs, &dst.KickStartMs,
			&dst.KickVODID, &dst.KickVODIDs, &dst.ManualStartMs, &dst.ManualOffsetSec,
			&dst.SheetID, &dst.SheetGID, &dst.SheetRow, &dst.FromYouTubeRSS,
			&dst.ChapterCount,
		)
	}

	if err := scanVOD(fromID, &from); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		return fmt.Errorf("merge load from %s: %w", fromID, err)
	}
	if err := scanVOD(targetID, &target); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		return fmt.Errorf("merge load target %s: %w", targetID, err)
	}
	if from.FromYouTubeRSS && !target.FromYouTubeRSS {
		// Never overwrite a canonical OmniBased RSS VOD with a non-RSS live stream.
		return nil
	}

	sheetID := target.SheetID
	sheetGID := target.SheetGID
	sheetRow := target.SheetRow
	if (sheetID == "" || (from.ChapterCount > target.ChapterCount && from.SheetID != "")) && from.SheetID != "" {
		sheetID = from.SheetID
		sheetGID = from.SheetGID
		sheetRow = from.SheetRow
	}

	sheetStartMs := target.SheetStartMs
	if sheetStartMs == nil {
		sheetStartMs = from.SheetStartMs
	}
	kickVODID := target.KickVODID
	if kickVODID == "" {
		kickVODID = from.KickVODID
	}
	kickVODIDs := target.KickVODIDs
	if len(kickVODIDs) <= 1 && len(from.KickVODIDs) > 1 {
		kickVODIDs = from.KickVODIDs
	}
	if len(kickVODIDs) <= 1 {
		kickVODIDs = []string{}
	}
	kickStartMs := target.KickStartMs
	if kickStartMs == nil {
		kickStartMs = from.KickStartMs
	}
	durationSec := target.DurationSec
	if from.DurationSec > durationSec {
		durationSec = from.DurationSec
	}
	manualStartMs := target.ManualStartMs
	if manualStartMs == nil {
		manualStartMs = from.ManualStartMs
	}
	manualOffsetSec := target.ManualOffsetSec
	if manualOffsetSec == 0 && from.ManualOffsetSec != 0 {
		manualOffsetSec = from.ManualOffsetSec
	}

	_, err = tx.Exec(ctx, `
		UPDATE vods SET
			sheet_id = $2,
			sheet_gid = $3,
			sheet_row = $4,
			sheet_start_ms = $5,
			kick_vod_id = $6,
			kick_vod_ids = $7,
			kick_start_ms = $8,
			duration_sec = CASE WHEN duration_source > 0 THEN duration_sec ELSE $9 END,
			manual_start_ms = $10,
			manual_offset_sec = $11,
			updated_at = NOW()
		WHERE id = $1
	`, targetID, sheetID, sheetGID, sheetRow, sheetStartMs, kickVODID, kickVODIDs, kickStartMs, durationSec, manualStartMs, manualOffsetSec)
	if err != nil {
		return fmt.Errorf("merge update target %s: %w", targetID, err)
	}

	if from.ChapterCount > target.ChapterCount {
		if target.ChapterCount > 0 {
			if _, err := tx.Exec(ctx, `DELETE FROM chapters WHERE vod_id = $1`, targetID); err != nil {
				return fmt.Errorf("merge clear target chapters %s: %w", targetID, err)
			}
		}
		if _, err := tx.Exec(ctx, `UPDATE chapters SET vod_id = $1 WHERE vod_id = $2`, targetID, fromID); err != nil {
			return fmt.Errorf("merge move chapters %s -> %s: %w", fromID, targetID, err)
		}
	}

	// Migrate per-user watch progress from superseded VOD to canonical VOD.
	if _, err := tx.Exec(ctx, `
		INSERT INTO user_vod_progress (user_id, vod_id, watched_sec, completed, last_watched_at)
		SELECT user_id, $1, watched_sec, completed, last_watched_at
		FROM user_vod_progress
		WHERE vod_id = $2
		ON CONFLICT (user_id, vod_id) DO UPDATE SET
			watched_sec = GREATEST(user_vod_progress.watched_sec, EXCLUDED.watched_sec),
			completed = user_vod_progress.completed OR EXCLUDED.completed,
			last_watched_at = GREATEST(user_vod_progress.last_watched_at, EXCLUDED.last_watched_at)
	`, targetID, fromID); err != nil {
		return fmt.Errorf("merge user progress %s -> %s: %w", fromID, targetID, err)
	}

	// Migrate per-user sync overrides from superseded VOD if user doesn't already have one on target.
	if _, err := tx.Exec(ctx, `
		INSERT INTO user_vod_sync (user_id, vod_id, manual_start_ms, manual_offset_sec, updated_at)
		SELECT user_id, $1, manual_start_ms, manual_offset_sec, updated_at
		FROM user_vod_sync
		WHERE vod_id = $2
		ON CONFLICT (user_id, vod_id) DO NOTHING
	`, targetID, fromID); err != nil {
		return fmt.Errorf("merge user sync %s -> %s: %w", fromID, targetID, err)
	}

	// Migrate unique VOD viewers (deduplicated) from superseded VOD and any linked standalone Kick VOD.
	if err := mergeVODViewsTx(ctx, tx, fromID, targetID); err != nil {
		return err
	}
	if kickVODID != "" && "kick:"+kickVODID != fromID && "kick:"+kickVODID != targetID {
		if err := mergeVODViewsTx(ctx, tx, "kick:"+kickVODID, targetID); err != nil {
			return err
		}
	}

	if _, err := tx.Exec(ctx, `DELETE FROM vods WHERE id = $1`, fromID); err != nil {
		return fmt.Errorf("merge delete superseded %s: %w", fromID, err)
	}

	return tx.Commit(ctx)
}

func (s *PostgresStore) ListVODs(ctx context.Context, params ListVODsParams) ([]VODListItem, int, error) {
	limit := params.Limit
	if limit <= 0 || limit > 100 {
		limit = 30
	}
	offset := params.Offset
	if offset < 0 {
		offset = 0
	}

	var conditions []string
	var args []any
	argIdx := 1

	if params.Source != "" {
		conditions = append(conditions, fmt.Sprintf("v.source = $%d", argIdx))
		args = append(args, params.Source)
		argIdx++
	} else {
		// In "All Sources" view, hide standalone Kick entries that are already merged into a YouTube VOD.
		conditions = append(conditions, `NOT (
			v.source = 'kick' AND EXISTS (
				SELECT 1 FROM vods yt WHERE yt.source = 'youtube' AND (yt.kick_vod_id = v.external_id OR v.external_id = ANY(yt.kick_vod_ids))
			)
		)`)
	}

	q := strings.TrimSpace(params.Query)
	compiled := CompileSearchQuery(q, params, argIdx)
	if compiled.WhereSQL != "" {
		conditions = append(conditions, compiled.WhereSQL)
		args = append(args, compiled.Args...)
		argIdx = compiled.NextArgIdx
	}

	userSelect := "0 AS watched_sec, FALSE AS completed, NULL::timestamptz AS last_watched_at"
	userJoin := ""
	hasProgressJoin := false
	if params.UserID != "" {
		userSelect = "COALESCE(p.watched_sec, 0) AS watched_sec, COALESCE(p.completed, FALSE) AS completed, p.last_watched_at"
		userJoin = fmt.Sprintf("LEFT JOIN user_vod_progress p ON p.vod_id = v.id AND p.user_id = $%d", argIdx)
		args = append(args, params.UserID)
		argIdx++
		hasProgressJoin = true
	} else if len(params.GuestProgress) > 0 {
		gpIDs := make([]string, len(params.GuestProgress))
		gpWatched := make([]int, len(params.GuestProgress))
		gpCompleted := make([]bool, len(params.GuestProgress))
		for i, gp := range params.GuestProgress {
			gpIDs[i] = gp.VODID
			gpWatched[i] = gp.WatchedSec
			gpCompleted[i] = gp.Completed
		}
		userSelect = "COALESCE(p.watched_sec, 0) AS watched_sec, COALESCE(p.completed, FALSE) AS completed, NULL::timestamptz AS last_watched_at"
		userJoin = fmt.Sprintf(
			"LEFT JOIN UNNEST($%d::text[], $%d::int[], $%d::boolean[]) AS p(vod_id, watched_sec, completed) ON p.vod_id = v.id",
			argIdx, argIdx+1, argIdx+2,
		)
		args = append(args, gpIDs, gpWatched, gpCompleted)
		argIdx += 3
		hasProgressJoin = true
	}

	watchStatus := strings.ToLower(strings.TrimSpace(params.WatchStatus))
	if watchStatus != "" {
		const isLiveExpr = "(COALESCE(kv.is_live, FALSE) AND kv.updated_at > NOW() - INTERVAL '2 hours')"
		const effDur = "COALESCE(NULLIF(v.duration_sec, 0), kv.duration_sec, 0)"
		const watchedExpr = "(NOT " + isLiveExpr + " AND (COALESCE(p.completed, FALSE) OR (" + effDur + " > 60 AND COALESCE(p.watched_sec, 0) >= " + effDur + " - 30)))"
		switch watchStatus {
		case "watched":
			if !hasProgressJoin {
				conditions = append(conditions, "FALSE")
			} else {
				conditions = append(conditions, watchedExpr)
			}
		case "in_progress":
			if !hasProgressJoin {
				conditions = append(conditions, "FALSE")
			} else {
				conditions = append(conditions, "(COALESCE(p.watched_sec, 0) > 0 AND NOT "+watchedExpr+")")
			}
		case "unwatched":
			if hasProgressJoin {
				conditions = append(conditions, "(NOT "+watchedExpr+")")
			}
		}
	}

	where := ""
	if len(conditions) > 0 {
		where = "WHERE " + strings.Join(conditions, " AND ")
	}
	countArgs := append([]any(nil), args...)

	orderBy := "ORDER BY v.date DESC, COALESCE(v.kick_start_ms, v.sheet_start_ms, 0) DESC, v.updated_at DESC"
	switch strings.ToLower(strings.TrimSpace(params.Sort)) {
	case "oldest":
		orderBy = "ORDER BY (v.date = '') ASC, v.date ASC, COALESCE(v.kick_start_ms, v.sheet_start_ms, 0) ASC, v.created_at ASC"
	case "longest":
		orderBy = "ORDER BY v.duration_sec DESC, v.date DESC"
	}

	statsSelect := "0::bigint AS view_count"
	statsJoin := ""
	if params.IncludeStats {
		statsSelect = "COALESCE(vs.views, 0) AS view_count"
		statsJoin = "LEFT JOIN vod_stats vs ON vs.vod_id = v.id"
	}

	args = append(args, limit, offset)
	listSQL := fmt.Sprintf(`
		SELECT
			v.id, v.source, v.external_id, v.title, v.date, v.duration_sec,
			v.thumbnail_url, v.playback_url, v.sheet_start_ms, v.kick_start_ms,
			v.kick_vod_id, v.kick_vod_ids, v.manual_start_ms, v.manual_offset_sec,
			%s,
			v.sheet_id, v.sheet_gid, v.sheet_row, v.from_youtube_rss,
			(SELECT COUNT(*) FROM chapters c WHERE c.vod_id = v.id) AS chapter_count,
			v.created_at, v.updated_at,
			%s,
			kv.uuid, kv.slug, kv.title, kv.start_ms, kv.duration_sec,
			kv.thumbnail_url, kv.source_url, kv.is_live, kv.updated_at,
			COUNT(*) OVER() AS total_count
		FROM vods v
		%s
		%s
		LEFT JOIN kick_vods kv ON kv.uuid = v.kick_vod_id
		%s
		%s
		LIMIT $%d OFFSET $%d
	`, userSelect, statsSelect, userJoin, statsJoin, where, orderBy, argIdx, argIdx+1)

	rows, err := s.pool.Query(ctx, listSQL, args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	var items []VODListItem
	var vodIDs []string
	var total int
	for rows.Next() {
		var v VOD
		var viewCount int64
		var (
			kvUUID, kvSlug, kvTitle, kvThumb, kvSrc *string
			kvStartMs                               *int64
			kvDur                                   *int
			kvIsLive                                *bool
			kvUpdatedAt                             *time.Time
		)
		if err := rows.Scan(
			&v.ID, &v.Source, &v.ExternalID, &v.Title, &v.Date, &v.DurationSec,
			&v.ThumbnailURL, &v.PlaybackURL, &v.SheetStartMs, &v.KickStartMs,
			&v.KickVODID, &v.KickVODIDs, &v.ManualStartMs, &v.ManualOffsetSec,
			&v.WatchedSec, &v.Completed, &v.LastWatchedAt,
			&v.SheetID, &v.SheetGID, &v.SheetRow, &v.FromYouTubeRSS,
			&v.ChapterCount, &v.CreatedAt, &v.UpdatedAt,
			&viewCount,
			&kvUUID, &kvSlug, &kvTitle, &kvStartMs, &kvDur,
			&kvThumb, &kvSrc, &kvIsLive, &kvUpdatedAt,
			&total,
		); err != nil {
			return nil, 0, err
		}
		v.SheetURL = v.BuildSheetURL()
		chatStart, startSource := v.ResolvedChatStart()
		item := VODListItem{
			VOD:             v,
			ChatStartMs:     chatStart,
			StartTimeSource: startSource,
		}
		if params.IncludeStats {
			cnt := viewCount
			item.ViewCount = &cnt
		}
		if kvUUID != nil && *kvUUID != "" {
			kv := KickVOD{
				UUID: *kvUUID,
			}
			if kvSlug != nil {
				kv.Slug = *kvSlug
			}
			if kvTitle != nil {
				kv.Title = *kvTitle
			}
			if kvStartMs != nil {
				kv.StartMs = *kvStartMs
			}
			if kvDur != nil {
				kv.DurationSec = *kvDur
			}
			if kvThumb != nil {
				kv.ThumbnailURL = *kvThumb
			}
			if kvSrc != nil {
				kv.SourceURL = *kvSrc
			}
			if kvIsLive != nil {
				kv.IsLive = *kvIsLive
			}
			if kvUpdatedAt != nil {
				kv.UpdatedAt = *kvUpdatedAt
			}
			live := isKickVODLive(kv)
			kv.IsLive = live
			item.IsLive = live
			if item.Source == "youtube" {
				item.LinkedKick = &kv
			}
			if item.DurationSec == 0 && kv.DurationSec > 0 {
				item.DurationSec = kv.DurationSec
			}
		}
		items = append(items, item)
		vodIDs = append(vodIDs, v.ID)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, err
	}

	// COUNT(*) OVER() yields no rows when offset is past the end; fall back to COUNT(*)
	// so callers can clamp out-of-range page numbers accurately.
	if len(items) == 0 && offset > 0 {
		countSQL := fmt.Sprintf("SELECT COUNT(*) FROM vods v %s LEFT JOIN kick_vods kv ON kv.uuid = v.kick_vod_id %s", userJoin, where)
		if err := s.pool.QueryRow(ctx, countSQL, countArgs...).Scan(&total); err != nil {
			return nil, 0, err
		}
	}

	// If searching by positive terms or categories, attach up to 4 matching chapters per VOD for instant jump-links.
	if (len(compiled.PositiveTerms) > 0 || len(compiled.CategoryPats) > 0) && len(vodIDs) > 0 {
		var chConds []string
		chArgs := []any{vodIDs}
		chIdx := 2
		if len(compiled.PositiveTerms) > 0 {
			var termOrs []string
			for _, term := range compiled.PositiveTerms {
				ph := fmt.Sprintf("$%d", chIdx)
				chArgs = append(chArgs, "%"+term+"%")
				chIdx++
				termOrs = append(termOrs, fmt.Sprintf("(topic ILIKE %s OR subject ILIKE %s)", ph, ph))
			}
			chConds = append(chConds, "("+strings.Join(termOrs, " OR ")+")")
		}
		if len(compiled.CategoryPats) > 0 {
			var catOrs []string
			for _, pat := range compiled.CategoryPats {
				ph := fmt.Sprintf("$%d", chIdx)
				chArgs = append(chArgs, pat)
				chIdx++
				catOrs = append(catOrs, fmt.Sprintf("subject ILIKE %s", ph))
			}
			chConds = append(chConds, "("+strings.Join(catOrs, " OR ")+")")
		}
		chSQL := fmt.Sprintf(`
			SELECT id, vod_id, start_sec, length_label, subject, topic, position
			FROM chapters
			WHERE vod_id = ANY($1) AND %s
			ORDER BY position ASC
		`, strings.Join(chConds, " AND "))
		chRows, err := s.pool.Query(ctx, chSQL, chArgs...)
		if err == nil {
			defer chRows.Close()
			byVOD := map[string][]Chapter{}
			for chRows.Next() {
				var c Chapter
				if err := chRows.Scan(&c.ID, &c.VODID, &c.StartSec, &c.LengthLabel, &c.Subject, &c.Topic, &c.Position); err == nil {
					if len(byVOD[c.VODID]) < 4 {
						byVOD[c.VODID] = append(byVOD[c.VODID], c)
					}
				}
			}
			for i := range items {
				items[i].MatchedChapters = byVOD[items[i].ID]
			}
		}
	}

	// Attach the final chapter per VOD so the homepage can detect incomplete/in-progress LWOD coverage
	// without fetching the full chapter list on pageload.
	var vodIDsWithChapters []string
	for _, it := range items {
		if it.ChapterCount > 0 {
			vodIDsWithChapters = append(vodIDsWithChapters, it.ID)
		}
	}
	if len(vodIDsWithChapters) > 0 {
		lastRows, err := s.pool.Query(ctx, `
			SELECT DISTINCT ON (vod_id) id, vod_id, start_sec, length_label, subject, topic, position
			FROM chapters
			WHERE vod_id = ANY($1)
			ORDER BY vod_id, position DESC, id DESC
		`, vodIDsWithChapters)
		if err == nil {
			defer lastRows.Close()
			lastByVOD := make(map[string]Chapter, len(vodIDsWithChapters))
			for lastRows.Next() {
				var c Chapter
				if err := lastRows.Scan(&c.ID, &c.VODID, &c.StartSec, &c.LengthLabel, &c.Subject, &c.Topic, &c.Position); err == nil {
					lastByVOD[c.VODID] = c
				}
			}
			for i := range items {
				if c, ok := lastByVOD[items[i].ID]; ok {
					copyC := c
					items[i].LastChapter = &copyC
				}
			}
		}
	}

	return items, total, nil
}

// SitemapVOD is a lightweight projection for sitemap.xml generation.
type SitemapVOD struct {
	ID        string
	Date      string
	UpdatedAt time.Time
}

// VODTitleInfo is a lightweight projection for live watching-now stats.
type VODTitleInfo struct {
	Title string
	Date  string
}

func (s *PostgresStore) GetVODTitlesByIDs(ctx context.Context, ids []string) (map[string]VODTitleInfo, error) {
	out := make(map[string]VODTitleInfo, len(ids))
	if len(ids) == 0 {
		return out, nil
	}
	var kickUUIDs []string
	for _, id := range ids {
		if uuid, ok := strings.CutPrefix(id, "kick:"); ok && uuid != "" {
			kickUUIDs = append(kickUUIDs, uuid)
		}
	}
	rows, err := s.pool.Query(ctx, `
		SELECT id, kick_vod_id, source, title, date
		FROM vods
		WHERE id = ANY($1) OR (kick_vod_id <> '' AND kick_vod_id = ANY($2))
		ORDER BY CASE WHEN source = 'youtube' THEN 0 ELSE 1 END
	`, ids, kickUUIDs)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id, kickVODID, source, title, date string
		if err := rows.Scan(&id, &kickVODID, &source, &title, &date); err != nil {
			return nil, err
		}
		info := VODTitleInfo{Title: title, Date: date}
		if _, exists := out[id]; !exists {
			out[id] = info
		}
		if kickVODID != "" {
			kKey := "kick:" + kickVODID
			if _, exists := out[kKey]; !exists {
				out[kKey] = info
			}
		}
	}
	return out, rows.Err()
}

func (s *PostgresStore) ListSitemapVODs(ctx context.Context, limit int) ([]SitemapVOD, error) {
	if limit <= 0 || limit > 50_000 {
		limit = 50_000
	}
	rows, err := s.pool.Query(ctx, `
		SELECT v.id, v.date, v.updated_at
		FROM vods v
		WHERE NOT (
			v.source = 'kick' AND EXISTS (
				SELECT 1 FROM vods yt WHERE yt.source = 'youtube' AND yt.kick_vod_id = v.external_id
			)
		)
		ORDER BY v.date DESC, COALESCE(v.kick_start_ms, v.sheet_start_ms, 0) DESC, v.updated_at DESC
		LIMIT $1
	`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]SitemapVOD, 0, limit)
	for rows.Next() {
		var item SitemapVOD
		if err := rows.Scan(&item.ID, &item.Date, &item.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

func (s *PostgresStore) GetVODDetail(ctx context.Context, id string, userID string) (*VODDetail, error) {
	var v VOD
	var hasPersonalSync bool
	var err error
	var (
		kvUUID, kvSlug, kvTitle, kvThumb, kvSrc *string
		kvStartMs                               *int64
		kvDur                                   *int
		kvIsLive                                *bool
		kvUpdatedAt                             *time.Time
	)

	lookupVal := id
	whereClause := "WHERE v.id = $1"
	if kickUUID, ok := strings.CutPrefix(id, "kick:"); ok && kickUUID != "" {
		lookupVal = kickUUID
		whereClause = "WHERE (v.kick_vod_id = $1 OR $1 = ANY(v.kick_vod_ids)) ORDER BY CASE WHEN v.source = 'youtube' THEN 0 ELSE 1 END LIMIT 1"
	}

	if userID != "" {
		err = s.pool.QueryRow(ctx, `
			SELECT
				v.id, v.source, v.external_id, v.title, v.date, v.duration_sec,
				v.thumbnail_url, v.playback_url, v.sheet_start_ms, v.kick_start_ms,
				v.kick_vod_id, v.kick_vod_ids,
				CASE WHEN us.vod_id IS NOT NULL THEN COALESCE(us.manual_start_ms, v.manual_start_ms) ELSE v.manual_start_ms END,
				CASE WHEN us.vod_id IS NOT NULL THEN us.manual_offset_sec ELSE v.manual_offset_sec END,
				(us.vod_id IS NOT NULL) AS has_personal_sync,
				COALESCE(p.watched_sec, 0) AS watched_sec, COALESCE(p.completed, FALSE) AS completed, p.last_watched_at,
				v.sheet_id, v.sheet_gid, v.sheet_row, v.from_youtube_rss,
				v.created_at, v.updated_at,
				kv.uuid, kv.slug, kv.title, kv.start_ms, kv.duration_sec,
				kv.thumbnail_url, kv.source_url, kv.is_live, kv.updated_at
			FROM vods v
			LEFT JOIN user_vod_progress p ON p.vod_id = v.id AND p.user_id = $2
			LEFT JOIN user_vod_sync us ON us.vod_id = v.id AND us.user_id = $2
			LEFT JOIN kick_vods kv ON kv.uuid = v.kick_vod_id
			`+whereClause, lookupVal, userID).Scan(
			&v.ID, &v.Source, &v.ExternalID, &v.Title, &v.Date, &v.DurationSec,
			&v.ThumbnailURL, &v.PlaybackURL, &v.SheetStartMs, &v.KickStartMs,
			&v.KickVODID, &v.KickVODIDs, &v.ManualStartMs, &v.ManualOffsetSec, &hasPersonalSync,
			&v.WatchedSec, &v.Completed, &v.LastWatchedAt,
			&v.SheetID, &v.SheetGID, &v.SheetRow, &v.FromYouTubeRSS,
			&v.CreatedAt, &v.UpdatedAt,
			&kvUUID, &kvSlug, &kvTitle, &kvStartMs, &kvDur,
			&kvThumb, &kvSrc, &kvIsLive, &kvUpdatedAt,
		)
	} else {
		err = s.pool.QueryRow(ctx, `
			SELECT
				v.id, v.source, v.external_id, v.title, v.date, v.duration_sec,
				v.thumbnail_url, v.playback_url, v.sheet_start_ms, v.kick_start_ms,
				v.kick_vod_id, v.kick_vod_ids, v.manual_start_ms, v.manual_offset_sec,
				v.sheet_id, v.sheet_gid, v.sheet_row, v.from_youtube_rss,
				v.created_at, v.updated_at,
				kv.uuid, kv.slug, kv.title, kv.start_ms, kv.duration_sec,
				kv.thumbnail_url, kv.source_url, kv.is_live, kv.updated_at
			FROM vods v
			LEFT JOIN kick_vods kv ON kv.uuid = v.kick_vod_id
			`+whereClause, lookupVal).Scan(
			&v.ID, &v.Source, &v.ExternalID, &v.Title, &v.Date, &v.DurationSec,
			&v.ThumbnailURL, &v.PlaybackURL, &v.SheetStartMs, &v.KickStartMs,
			&v.KickVODID, &v.KickVODIDs, &v.ManualStartMs, &v.ManualOffsetSec,
			&v.SheetID, &v.SheetGID, &v.SheetRow, &v.FromYouTubeRSS,
			&v.CreatedAt, &v.UpdatedAt,
			&kvUUID, &kvSlug, &kvTitle, &kvStartMs, &kvDur,
			&kvThumb, &kvSrc, &kvIsLive, &kvUpdatedAt,
		)
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	v.SheetURL = v.BuildSheetURL()

	chRows, err := s.pool.Query(ctx, `
		SELECT id, vod_id, start_sec, length_label, subject, topic, position
		FROM chapters
		WHERE vod_id = $1
		ORDER BY position ASC
	`, v.ID)
	if err != nil {
		return nil, err
	}
	defer chRows.Close()

	chapters := []Chapter{}
	for chRows.Next() {
		var c Chapter
		if err := chRows.Scan(&c.ID, &c.VODID, &c.StartSec, &c.LengthLabel, &c.Subject, &c.Topic, &c.Position); err != nil {
			return nil, err
		}
		chapters = append(chapters, c)
	}
	if err := chRows.Err(); err != nil {
		return nil, err
	}
	v.ChapterCount = len(chapters)

	var linkedKick *KickVOD
	isLive := false
	if kvUUID != nil && *kvUUID != "" {
		kv := KickVOD{UUID: *kvUUID}
		if kvSlug != nil {
			kv.Slug = *kvSlug
		}
		if kvTitle != nil {
			kv.Title = *kvTitle
		}
		if kvStartMs != nil {
			kv.StartMs = *kvStartMs
		}
		if kvDur != nil {
			kv.DurationSec = *kvDur
		}
		if kvThumb != nil {
			kv.ThumbnailURL = *kvThumb
		}
		if kvSrc != nil {
			kv.SourceURL = *kvSrc
		}
		if kvIsLive != nil {
			kv.IsLive = *kvIsLive
		}
		if kvUpdatedAt != nil {
			kv.UpdatedAt = *kvUpdatedAt
		}
		isLive = isKickVODLive(kv)
		kv.IsLive = isLive
		if len(v.KickVODIDs) > 1 {
			partRows, pErr := s.pool.Query(ctx, `
				SELECT uuid, start_ms, duration_sec, is_live, updated_at
				FROM kick_vods
				WHERE uuid = ANY($1)
			`, v.KickVODIDs)
			if pErr == nil {
				byUUID := make(map[string]KickPart, len(v.KickVODIDs))
				for partRows.Next() {
					var p KickPart
					var pUpdated time.Time
					if scanErr := partRows.Scan(&p.UUID, &p.StartMs, &p.DurationSec, &p.IsLive, &pUpdated); scanErr == nil {
						p.IsLive = p.IsLive && time.Since(pUpdated) < 2*time.Hour
						byUUID[p.UUID] = p
					}
				}
				partRows.Close()
				parts := make([]KickPart, 0, len(v.KickVODIDs))
				totalDur := 0
				for _, u := range v.KickVODIDs {
					if p, ok := byUUID[u]; ok {
						parts = append(parts, p)
						totalDur += p.DurationSec
						if p.IsLive {
							isLive = true
						}
					}
				}
				if len(parts) > 1 {
					kv.Parts = parts
					if totalDur > 0 {
						kv.DurationSec = totalDur
					}
					kv.IsLive = isLive
				}
			}
		}
		linkedKick = &kv
	}

	chatStart, startSource := v.ResolvedChatStart()
	return &VODDetail{
		VOD:             v,
		ChatStartMs:     chatStart,
		StartTimeSource: startSource,
		HasPersonalSync: hasPersonalSync,
		Chapters:        chapters,
		LinkedKick:      linkedKick,
		IsLive:          isLive,
	}, nil
}

func (s *PostgresStore) GetVODChapters(ctx context.Context, vodID string) ([]Chapter, error) {
	chRows, err := s.pool.Query(ctx, `
		SELECT id, vod_id, start_sec, length_label, subject, topic, position
		FROM chapters
		WHERE vod_id = $1
		ORDER BY position ASC
	`, vodID)
	if err != nil {
		return nil, err
	}
	defer chRows.Close()

	chapters := []Chapter{}
	for chRows.Next() {
		var c Chapter
		if err := chRows.Scan(&c.ID, &c.VODID, &c.StartSec, &c.LengthLabel, &c.Subject, &c.Topic, &c.Position); err != nil {
			return nil, err
		}
		chapters = append(chapters, c)
	}
	if err := chRows.Err(); err != nil {
		return nil, err
	}
	return chapters, nil
}

func (s *PostgresStore) UpdateVODSync(ctx context.Context, id string, override SyncOverride) (*VODDetail, error) {
	if override.ClearManual {
		_, err := s.pool.Exec(ctx, `
			UPDATE vods SET manual_start_ms = NULL, manual_offset_sec = COALESCE($2, manual_offset_sec), updated_at = NOW()
			WHERE id = $1
		`, id, override.ManualOffsetSec)
		if err != nil {
			return nil, err
		}
	} else {
		_, err := s.pool.Exec(ctx, `
			UPDATE vods SET
				manual_start_ms = COALESCE($2, manual_start_ms),
				manual_offset_sec = COALESCE($3, manual_offset_sec),
				updated_at = NOW()
			WHERE id = $1
		`, id, override.ManualStartMs, override.ManualOffsetSec)
		if err != nil {
			return nil, err
		}
	}
	return s.GetVODDetail(ctx, id, "")
}

func (s *PostgresStore) UpdateUserVODSync(ctx context.Context, userID, vodID string, override SyncOverride) (*VODDetail, error) {
	if override.ClearManual && (override.ManualOffsetSec == nil || *override.ManualOffsetSec == 0) {
		if _, err := s.pool.Exec(ctx, `DELETE FROM user_vod_sync WHERE user_id = $1 AND vod_id = $2`, userID, vodID); err != nil {
			return nil, err
		}
		return s.GetVODDetail(ctx, vodID, userID)
	}

	if override.ClearManual {
		offset := 0
		if override.ManualOffsetSec != nil {
			offset = *override.ManualOffsetSec
		}
		_, err := s.pool.Exec(ctx, `
			INSERT INTO user_vod_sync (user_id, vod_id, manual_start_ms, manual_offset_sec, updated_at)
			VALUES ($1, $2, NULL, $3, NOW())
			ON CONFLICT (user_id, vod_id) DO UPDATE SET
				manual_start_ms = NULL,
				manual_offset_sec = EXCLUDED.manual_offset_sec,
				updated_at = NOW()
		`, userID, vodID, offset)
		if err != nil {
			var pgErr *pgconn.PgError
			if errors.As(err, &pgErr) && pgErr.Code == "23503" {
				return nil, ErrNotFound
			}
			return nil, err
		}
		return s.GetVODDetail(ctx, vodID, userID)
	}

	_, err := s.pool.Exec(ctx, `
		INSERT INTO user_vod_sync (user_id, vod_id, manual_start_ms, manual_offset_sec, updated_at)
		VALUES ($1, $2, $3, COALESCE($4, 0), NOW())
		ON CONFLICT (user_id, vod_id) DO UPDATE SET
			manual_start_ms = COALESCE($3, user_vod_sync.manual_start_ms),
			manual_offset_sec = COALESCE($4, user_vod_sync.manual_offset_sec),
			updated_at = NOW()
	`, userID, vodID, override.ManualStartMs, override.ManualOffsetSec)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23503" {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return s.GetVODDetail(ctx, vodID, userID)
}

func (s *PostgresStore) UpdateUserVODProgress(ctx context.Context, userID, vodID string, watchedSec int) error {
	if watchedSec < 0 {
		watchedSec = 0
	}
	_, err := s.pool.Exec(ctx, `
		INSERT INTO user_vod_progress (user_id, vod_id, watched_sec, completed, last_watched_at)
		SELECT $1, id, $3, FALSE, NOW() FROM vods WHERE id = $2
		ON CONFLICT (user_id, vod_id) DO UPDATE SET
			watched_sec = EXCLUDED.watched_sec,
			completed = FALSE,
			last_watched_at = NOW()
	`, userID, vodID, watchedSec)
	return err
}

func (s *PostgresStore) SetUserVODCompleted(ctx context.Context, userID, vodID string, completed bool) error {
	if !completed {
		return s.DeleteUserVODProgress(ctx, userID, vodID)
	}
	_, err := s.pool.Exec(ctx, `
		INSERT INTO user_vod_progress (user_id, vod_id, watched_sec, completed, last_watched_at)
		SELECT $1, id, 0, TRUE, NOW() FROM vods WHERE id = $2
		ON CONFLICT (user_id, vod_id) DO UPDATE SET
			completed = TRUE,
			last_watched_at = NOW()
	`, userID, vodID)
	return err
}

func (s *PostgresStore) DeleteUserVODProgress(ctx context.Context, userID, vodID string) error {
	_, err := s.pool.Exec(ctx, `DELETE FROM user_vod_progress WHERE user_id = $1 AND vod_id = $2`, userID, vodID)
	return err
}

func (s *PostgresStore) MergeUserVODProgress(ctx context.Context, userID string, items []ProgressMergeItem) error {
	if userID == "" || len(items) == 0 {
		return nil
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	batch := &pgx.Batch{}
	for _, it := range items {
		if it.VODID == "" || (it.WatchedSec < 3 && !it.Completed) {
			continue
		}
		watchedSec := it.WatchedSec
		if watchedSec < 0 {
			watchedSec = 0
		}
		ts := time.Now().UTC()
		if it.UpdatedAtMs > 0 {
			ts = time.UnixMilli(it.UpdatedAtMs).UTC()
		}
		batch.Queue(`
			INSERT INTO user_vod_progress (user_id, vod_id, watched_sec, completed, last_watched_at)
			SELECT $1, id, $3, $4, $5 FROM vods WHERE id = $2
			ON CONFLICT (user_id, vod_id) DO UPDATE SET
				watched_sec = GREATEST(user_vod_progress.watched_sec, EXCLUDED.watched_sec),
				completed = user_vod_progress.completed OR EXCLUDED.completed,
				last_watched_at = GREATEST(user_vod_progress.last_watched_at, EXCLUDED.last_watched_at)
		`, userID, it.VODID, watchedSec, it.Completed, ts)
	}
	if batch.Len() == 0 {
		return nil
	}
	br := tx.SendBatch(ctx, batch)
	for i := 0; i < batch.Len(); i++ {
		if _, err := br.Exec(); err != nil {
			br.Close()
			return err
		}
	}
	if err := br.Close(); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func newRandomUserID() (string, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	return hex.EncodeToString(b[:]), nil
}

func (s *PostgresStore) UpsertOAuthUser(ctx context.Context, provider, providerUserID, username, displayName, avatarURL string) (*User, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	if strings.TrimSpace(displayName) == "" {
		displayName = username
	}
	if strings.TrimSpace(displayName) == "" {
		displayName = provider + " user"
	}

	var existingUserID string
	err = tx.QueryRow(ctx, `
		SELECT user_id FROM oauth_accounts
		WHERE provider = $1 AND provider_user_id = $2
	`, provider, providerUserID).Scan(&existingUserID)

	var u User
	if errors.Is(err, pgx.ErrNoRows) {
		newID, idErr := newRandomUserID()
		if idErr != nil {
			return nil, idErr
		}
		if err := tx.QueryRow(ctx, `
			INSERT INTO users (id, display_name, avatar_url)
			VALUES ($1, $2, $3)
			RETURNING id, display_name, avatar_url, created_at, updated_at
		`, newID, displayName, avatarURL).Scan(&u.ID, &u.DisplayName, &u.AvatarURL, &u.CreatedAt, &u.UpdatedAt); err != nil {
			return nil, err
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO oauth_accounts (provider, provider_user_id, user_id, username, avatar_url)
			VALUES ($1, $2, $3, $4, $5)
		`, provider, providerUserID, u.ID, username, avatarURL); err != nil {
			return nil, err
		}
	} else if err != nil {
		return nil, err
	} else {
		if err := tx.QueryRow(ctx, `
			UPDATE users SET
				display_name = $2,
				avatar_url = CASE WHEN $3 <> '' THEN $3 ELSE avatar_url END,
				updated_at = NOW()
			WHERE id = $1
			RETURNING id, display_name, avatar_url, created_at, updated_at
		`, existingUserID, displayName, avatarURL).Scan(&u.ID, &u.DisplayName, &u.AvatarURL, &u.CreatedAt, &u.UpdatedAt); err != nil {
			return nil, err
		}
		if _, err := tx.Exec(ctx, `
			UPDATE oauth_accounts SET username = $3, avatar_url = $4
			WHERE provider = $1 AND provider_user_id = $2
		`, provider, providerUserID, username, avatarURL); err != nil {
			return nil, err
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return &u, nil
}

func (s *PostgresStore) CreateSession(ctx context.Context, tokenHash, userID, provider, providerUserID string, expiresAt time.Time) error {
	_, err := s.pool.Exec(ctx, `
		INSERT INTO sessions (token_hash, user_id, provider, provider_user_id, expires_at)
		VALUES ($1, $2, $3, $4, $5)
	`, tokenHash, userID, provider, providerUserID, expiresAt)
	return err
}

func (s *PostgresStore) GetSessionUser(ctx context.Context, tokenHash string) (*SessionUser, error) {
	var su SessionUser
	var rawPrefs []byte
	err := s.pool.QueryRow(ctx, `
		SELECT u.id, u.display_name, u.avatar_url, u.preferences, u.created_at, u.updated_at,
		       s.provider, s.provider_user_id, s.expires_at
		FROM sessions s
		JOIN users u ON u.id = s.user_id
		WHERE s.token_hash = $1 AND s.expires_at > NOW()
	`, tokenHash).Scan(
		&su.ID, &su.DisplayName, &su.AvatarURL, &rawPrefs, &su.CreatedAt, &su.UpdatedAt,
		&su.Provider, &su.ProviderUserID, &su.ExpiresAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if len(rawPrefs) > 0 {
		var prefs map[string]any
		if json.Unmarshal(rawPrefs, &prefs) == nil && len(prefs) > 0 {
			su.Preferences = prefs
		}
	}
	// Throttled async touch so Admin active-session stats reflect actual activity without
	// adding a synchronous write round-trip to every authenticated read.
	s.touchSessionAsync(tokenHash)
	return &su, nil
}

// RenewSession moves the end of a session. It returns false for one that is gone or already over.
func (s *PostgresStore) RenewSession(ctx context.Context, tokenHash string, expiresAt time.Time) (bool, error) {
	tag, err := s.pool.Exec(ctx, `
		UPDATE sessions SET expires_at = $2
		WHERE token_hash = $1 AND expires_at > NOW()
	`, tokenHash, expiresAt)
	return tag.RowsAffected() > 0, err
}

func (s *PostgresStore) touchSessionAsync(tokenHash string) {
	now := time.Now()
	s.sessionTouchMu.Lock()
	if s.sessionTouched == nil {
		s.sessionTouched = make(map[string]time.Time)
	}
	if last, ok := s.sessionTouched[tokenHash]; ok && now.Sub(last) < sessionTouchInterval {
		s.sessionTouchMu.Unlock()
		return
	}
	if len(s.sessionTouched) >= sessionTouchMaxEntries {
		for k, t := range s.sessionTouched {
			if now.Sub(t) >= sessionTouchInterval {
				delete(s.sessionTouched, k)
			}
		}
		if len(s.sessionTouched) >= sessionTouchMaxEntries {
			clear(s.sessionTouched)
		}
	}
	s.sessionTouched[tokenHash] = now
	s.sessionTouchMu.Unlock()

	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		_, _ = s.pool.Exec(ctx, `
			UPDATE sessions SET last_seen_at = NOW()
			WHERE token_hash = $1 AND last_seen_at < NOW() - INTERVAL '5 minutes'
		`, tokenHash)
	}()
}

func (s *PostgresStore) UpdateUserPreferences(ctx context.Context, userID string, patch map[string]any) (map[string]any, error) {
	raw, err := json.Marshal(patch)
	if err != nil {
		return nil, err
	}
	var merged []byte
	err = s.pool.QueryRow(ctx, `
		UPDATE users
		SET preferences = COALESCE(preferences, '{}'::jsonb) || $2::jsonb,
		    updated_at = NOW()
		WHERE id = $1
		RETURNING preferences
	`, userID, string(raw)).Scan(&merged)
	if err != nil {
		return nil, err
	}
	out := map[string]any{}
	if len(merged) > 0 {
		_ = json.Unmarshal(merged, &out)
	}
	return out, nil
}

func (s *PostgresStore) DeleteSession(ctx context.Context, tokenHash string) error {
	s.sessionTouchMu.Lock()
	delete(s.sessionTouched, tokenHash)
	s.sessionTouchMu.Unlock()
	_, err := s.pool.Exec(ctx, `DELETE FROM sessions WHERE token_hash = $1`, tokenHash)
	return err
}

func (s *PostgresStore) CleanupExpiredSessions(ctx context.Context) error {
	_, err := s.pool.Exec(ctx, `DELETE FROM sessions WHERE expires_at <= NOW()`)
	return err
}

func (s *PostgresStore) HasCachedChatWindow(ctx context.Context, windowKey string) (bool, error) {
	var complete bool
	err := s.pool.QueryRow(ctx, `SELECT complete FROM chat_cache_windows WHERE window_key = $1`, windowKey).Scan(&complete)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return complete, nil
}

func (s *PostgresStore) SaveChatMessages(ctx context.Context, windowKey string, startMs, endMs int64, msgs []ChatMessage) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	// When backfilling from an upstream provider (e.g. Polecat) after a partial or missed
	// live-archive window, replace any partial self-archived 'dgg' rows in this range so
	// we never end up with duplicate messages.
	if len(msgs) > 0 && endMs >= startMs {
		if _, err := tx.Exec(ctx, `
			DELETE FROM chat_messages
			WHERE timestamp_ms >= $1 AND timestamp_ms <= $2 AND provider = 'dgg'
		`, startMs, endMs); err != nil {
			return err
		}
	}

	const chunkSize = 4000
	for start := 0; start < len(msgs); start += chunkSize {
		end := start + chunkSize
		if end > len(msgs) {
			end = len(msgs)
		}
		chunk := msgs[start:end]
		n := len(chunk)
		ids := make([]int64, n)
		timestamps := make([]int64, n)
		nicks := make([]string, n)
		flairs := make([]string, n)
		texts := make([]string, n)
		providers := make([]string, n)
		for i, m := range chunk {
			ids[i] = m.ID
			timestamps[i] = m.TimestampMs
			nicks[i] = m.Nick
			flairs[i] = m.Flairs
			texts[i] = m.Text
			providers[i] = m.Provider
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO chat_messages (id, timestamp_ms, nick, flairs, text, provider)
			SELECT * FROM UNNEST($1::bigint[], $2::bigint[], $3::text[], $4::text[], $5::text[], $6::text[])
			ON CONFLICT (id) DO NOTHING
		`, ids, timestamps, nicks, flairs, texts, providers); err != nil {
			return err
		}
	}

	// Upstream rounds times down to the second. When a save stops partway through a second, drop
	// our copy of a message from the rest of it only if upstream has that same message.
	if len(msgs) > 0 {
		if _, err := tx.Exec(ctx, `
			DELETE FROM chat_messages own
			USING chat_messages upstream
			WHERE own.provider = 'dgg' AND own.timestamp_ms > $1 AND own.timestamp_ms < $2::bigint + 1000
			AND upstream.provider <> 'dgg' AND upstream.timestamp_ms >= $2 AND upstream.timestamp_ms <= $1
			AND upstream.nick = own.nick AND upstream.text = own.text
		`, endMs, endMs/1000*1000); err != nil {
			return err
		}
	}

	if windowKey != "" {
		_, err = tx.Exec(ctx, `
			INSERT INTO chat_cache_windows (window_key, start_ms, end_ms, complete, message_count, fetched_at)
			VALUES ($1,$2,$3,TRUE,$4,NOW())
			ON CONFLICT (window_key) DO UPDATE SET
				complete = TRUE,
				message_count = EXCLUDED.message_count,
				fetched_at = NOW()
		`, windowKey, startMs, endMs, len(msgs))
		if err != nil {
			return err
		}
	}

	return tx.Commit(ctx)
}

func (s *PostgresStore) InsertLiveChatMessages(ctx context.Context, msgs []ChatMessage) error {
	if len(msgs) == 0 {
		return nil
	}
	n := len(msgs)
	timestamps := make([]int64, n)
	nicks := make([]string, n)
	flairs := make([]string, n)
	texts := make([]string, n)
	for i, m := range msgs {
		timestamps[i] = m.TimestampMs
		nicks[i] = m.Nick
		flairs[i] = m.Flairs
		texts[i] = m.Text
	}
	_, err := s.pool.Exec(ctx, `
		INSERT INTO chat_messages (id, timestamp_ms, nick, flairs, text, provider)
		SELECT nextval('dgg_chat_msg_id_seq'), t.ts, t.nick, t.flairs, t.text, 'dgg'
		FROM UNNEST($1::bigint[], $2::text[], $3::text[], $4::text[]) AS t(ts, nick, flairs, text)
	`, timestamps, nicks, flairs, texts)
	return err
}

func (s *PostgresStore) MarkChatWindowComplete(ctx context.Context, windowKey string, startMs, endMs int64, msgCount int) error {
	if windowKey == "" {
		return nil
	}
	_, err := s.pool.Exec(ctx, `
		INSERT INTO chat_cache_windows (window_key, start_ms, end_ms, complete, message_count, fetched_at)
		VALUES ($1, $2, $3, TRUE, $4, NOW())
		ON CONFLICT (window_key) DO UPDATE SET
			complete = TRUE,
			message_count = EXCLUDED.message_count,
			fetched_at = NOW()
	`, windowKey, startMs, endMs, msgCount)
	return err
}

func (s *PostgresStore) GetChatMessages(ctx context.Context, startMs, endMs int64, limit int, after ChatCursor) ([]ChatMessage, error) {
	// Postgres starts its index scan at the cursor, not at startMs. An empty cursor would make it
	// read the index from the very beginning, so move it up to just before startMs.
	if after.TimestampMs < startMs {
		after = ChatCursor{TimestampMs: startMs - 1, ID: math.MaxInt64}
	}
	rows, err := s.pool.Query(ctx, `
		SELECT id, timestamp_ms, nick, flairs, text
		FROM chat_messages
		WHERE timestamp_ms >= $1 AND timestamp_ms <= $2
		AND (timestamp_ms, id) > ($4, $5)
		ORDER BY timestamp_ms ASC, id ASC
		LIMIT $3
	`, startMs, endMs, limit, after.TimestampMs, after.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []ChatMessage{}
	for rows.Next() {
		var m ChatMessage
		if err := rows.Scan(&m.ID, &m.TimestampMs, &m.Nick, &m.Flairs, &m.Text); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

func (s *PostgresStore) SearchChatMessages(ctx context.Context, startMs, endMs int64, query, nick string, aroundMs int64, limit int) ([]ChatMessage, error) {
	if limit <= 0 || limit > 50 {
		limit = 20
	}
	like := "%" + strings.TrimSpace(query) + "%"
	nick = strings.TrimSpace(nick)

	var (
		rows pgx.Rows
		err  error
	)
	if nick != "" {
		rows, err = s.pool.Query(ctx, `
			SELECT id, timestamp_ms, nick, flairs, text
			FROM chat_messages
			WHERE timestamp_ms >= $1 AND timestamp_ms <= $2
			  AND text ILIKE $3
			  AND LOWER(nick) = LOWER($4)
			ORDER BY ABS(timestamp_ms - $5) ASC, timestamp_ms ASC
			LIMIT $6
		`, startMs, endMs, like, nick, aroundMs, limit)
	} else {
		rows, err = s.pool.Query(ctx, `
			SELECT id, timestamp_ms, nick, flairs, text
			FROM chat_messages
			WHERE timestamp_ms >= $1 AND timestamp_ms <= $2
			  AND text ILIKE $3
			ORDER BY ABS(timestamp_ms - $4) ASC, timestamp_ms ASC
			LIMIT $5
		`, startMs, endMs, like, aroundMs, limit)
	}
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []ChatMessage{}
	for rows.Next() {
		var m ChatMessage
		if err := rows.Scan(&m.ID, &m.TimestampMs, &m.Nick, &m.Flairs, &m.Text); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

func (s *PostgresStore) GetRecentUserChatMessages(ctx context.Context, nick string, startMs, endMs int64, limit int) ([]ChatMessage, error) {
	if limit <= 0 || limit > 20 {
		limit = 8
	}
	nick = strings.TrimSpace(nick)
	if nick == "" {
		return []ChatMessage{}, nil
	}
	rows, err := s.pool.Query(ctx, `
		SELECT id, timestamp_ms, nick, flairs, text
		FROM chat_messages
		WHERE timestamp_ms >= $1 AND timestamp_ms <= $2
		  AND LOWER(nick) = LOWER($3)
		ORDER BY timestamp_ms DESC, id DESC
		LIMIT $4
	`, startMs, endMs, nick, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]ChatMessage, 0, limit)
	for rows.Next() {
		var m ChatMessage
		if err := rows.Scan(&m.ID, &m.TimestampMs, &m.Nick, &m.Flairs, &m.Text); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	// Reverse to chronological order (oldest -> newest)
	for i, j := 0, len(out)-1; i < j; i, j = i+1, j-1 {
		out[i], out[j] = out[j], out[i]
	}
	return out, nil
}

func (s *PostgresStore) PruneOldChatLogs(ctx context.Context, cutoffMs int64) (int64, int64, error) {
	if cutoffMs <= 0 {
		return 0, 0, nil
	}
	// Include failed and queued hours without a cache window, even with the worker paused.
	if _, err := s.pool.Exec(ctx, `DELETE FROM chat_activity_live WHERE hour_ms < $1`, cutoffMs); err != nil {
		return 0, 0, err
	}
	if _, err := s.pool.Exec(ctx, `DELETE FROM chat_activity WHERE hour_ms < $1`, cutoffMs); err != nil {
		return 0, 0, err
	}
	const batchSize = 10000
	var totalMsgs int64
	for {
		if err := ctx.Err(); err != nil {
			return totalMsgs, 0, err
		}
		tag, err := s.pool.Exec(ctx, `
			DELETE FROM chat_messages
			WHERE ctid IN (
				SELECT ctid FROM chat_messages WHERE timestamp_ms < $1 LIMIT $2
			)
		`, cutoffMs, batchSize)
		if err != nil {
			return totalMsgs, 0, err
		}
		deleted := tag.RowsAffected()
		totalMsgs += deleted
		if deleted < batchSize {
			break
		}
	}
	winTag, err := s.pool.Exec(ctx, `DELETE FROM chat_cache_windows WHERE end_ms < $1`, cutoffMs)
	if err != nil {
		return totalMsgs, 0, err
	}
	if _, err := s.pool.Exec(ctx, `DELETE FROM dgg_polls WHERE end_ms < $1`, cutoffMs); err != nil {
		return totalMsgs, winTag.RowsAffected(), err
	}
	return totalMsgs, winTag.RowsAffected(), nil
}

func (s *PostgresStore) UpsertDggPoll(ctx context.Context, poll DggPoll) error {
	if poll.ID == "" || poll.Question == "" || len(poll.Options) == 0 || poll.StartMs <= 0 {
		return nil
	}
	optsJSON, err := json.Marshal(poll.Options)
	if err != nil {
		return fmt.Errorf("marshal poll options: %w", err)
	}
	votes := poll.Votes
	if votes == nil {
		votes = make([]int, len(poll.Options))
	}
	votesJSON, err := json.Marshal(votes)
	if err != nil {
		return fmt.Errorf("marshal poll votes: %w", err)
	}
	_, err = s.pool.Exec(ctx, `
		INSERT INTO dgg_polls (
			id, question, options, votes, total_votes, weighted,
			started_by, duration_ms, start_ms, end_ms, completed, updated_at
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW())
		ON CONFLICT (id) DO UPDATE SET
			question = CASE WHEN EXCLUDED.question <> '' THEN EXCLUDED.question ELSE dgg_polls.question END,
			options = CASE WHEN jsonb_array_length(EXCLUDED.options) > 0 THEN EXCLUDED.options ELSE dgg_polls.options END,
			votes = CASE WHEN EXCLUDED.completed OR NOT dgg_polls.completed THEN EXCLUDED.votes ELSE dgg_polls.votes END,
			total_votes = CASE WHEN EXCLUDED.completed OR NOT dgg_polls.completed THEN EXCLUDED.total_votes ELSE dgg_polls.total_votes END,
			weighted = EXCLUDED.weighted OR dgg_polls.weighted,
			started_by = CASE WHEN EXCLUDED.started_by <> '' THEN EXCLUDED.started_by ELSE dgg_polls.started_by END,
			duration_ms = CASE WHEN EXCLUDED.duration_ms > 0 THEN EXCLUDED.duration_ms ELSE dgg_polls.duration_ms END,
			end_ms = CASE WHEN EXCLUDED.completed OR EXCLUDED.end_ms > dgg_polls.end_ms THEN EXCLUDED.end_ms ELSE dgg_polls.end_ms END,
			completed = dgg_polls.completed OR EXCLUDED.completed,
			updated_at = NOW()
	`,
		poll.ID, poll.Question, optsJSON, votesJSON, poll.TotalVotes, poll.Weighted,
		poll.StartedBy, poll.DurationMs, poll.StartMs, poll.EndMs, poll.Completed,
	)
	return err
}

func (s *PostgresStore) GetDggPolls(ctx context.Context, startMs, endMs int64) ([]DggPoll, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT id, question, options, votes, total_votes, weighted,
		       started_by, duration_ms, start_ms, end_ms, completed
		FROM dgg_polls
		WHERE end_ms >= $1 AND start_ms <= $2
		ORDER BY start_ms ASC
		LIMIT 500
	`, startMs, endMs)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []DggPoll{}
	for rows.Next() {
		var p DggPoll
		var optsRaw, votesRaw []byte
		if err := rows.Scan(
			&p.ID, &p.Question, &optsRaw, &votesRaw, &p.TotalVotes, &p.Weighted,
			&p.StartedBy, &p.DurationMs, &p.StartMs, &p.EndMs, &p.Completed,
		); err != nil {
			return nil, err
		}
		_ = json.Unmarshal(optsRaw, &p.Options)
		_ = json.Unmarshal(votesRaw, &p.Votes)
		if p.Options == nil {
			p.Options = []string{}
		}
		if p.Votes == nil {
			p.Votes = []int{}
		}
		out = append(out, p)
	}
	return out, rows.Err()
}
