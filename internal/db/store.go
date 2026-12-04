package db

import (
	"context"
	_ "embed"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed schema.sql
var schemaSQL string

var ErrNotFound = errors.New("not found")

type Store interface {
	Ping(ctx context.Context) error
	Close()

	UpsertVODWithChapters(ctx context.Context, v VOD, chapters []Chapter) error
	UpsertKickVOD(ctx context.Context, k KickVOD) error
	ListKickVODs(ctx context.Context) ([]KickVOD, error)
	GetKickVOD(ctx context.Context, uuid string) (*KickVOD, error)
	UpdateVODKickMatch(ctx context.Context, vodID string, kickUUID string, kickStartMs int64, kickTitle string) error
	FindYouTubeVODsByKickID(ctx context.Context, kickUUID string) ([]VOD, error)
	FindYouTubeVODsByDate(ctx context.Context, date string) ([]VOD, error)
	MergeVODInto(ctx context.Context, fromID string, targetID string) error
	DeleteVOD(ctx context.Context, id string) error

	ListVODs(ctx context.Context, params ListVODsParams) ([]VODListItem, int, error)
	GetVODDetail(ctx context.Context, id string) (*VODDetail, error)
	UpdateVODSync(ctx context.Context, id string, override SyncOverride) (*VODDetail, error)
	UpdateVODProgress(ctx context.Context, id string, watchedSec int, durationSec int) error

	HasCachedChatWindow(ctx context.Context, windowKey string) (bool, error)
	SaveChatMessages(ctx context.Context, windowKey string, startMs, endMs int64, msgs []ChatMessage) error
	GetChatMessages(ctx context.Context, startMs, endMs int64, limit int) ([]ChatMessage, error)
	SearchChatMessages(ctx context.Context, startMs, endMs int64, query, nick string, aroundMs int64, limit int) ([]ChatMessage, error)
}

type PostgresStore struct {
	pool *pgxpool.Pool
}

func NewPostgresStore(ctx context.Context, databaseURL string) (*PostgresStore, error) {
	cfg, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		return nil, fmt.Errorf("parse database url: %w", err)
	}
	cfg.MaxConns = 15
	cfg.MinConns = 2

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
	_, err := s.pool.Exec(ctx, schemaSQL)
	return err
}

func (s *PostgresStore) Ping(ctx context.Context) error {
	return s.pool.Ping(ctx)
}

func (s *PostgresStore) Close() {
	s.pool.Close()
}

func (s *PostgresStore) UpsertVODWithChapters(ctx context.Context, v VOD, chapters []Chapter) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	_, err = tx.Exec(ctx, `
		INSERT INTO vods (
			id, source, external_id, title, date, duration_sec, thumbnail_url,
			playback_url, sheet_start_ms, kick_start_ms, kick_vod_id, manual_start_ms, manual_offset_sec,
			sheet_id, sheet_gid, sheet_row, from_youtube_rss, updated_at
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,NOW())
		ON CONFLICT (id) DO UPDATE SET
			title = CASE
				WHEN EXCLUDED.title <> '' AND EXCLUDED.title NOT LIKE 'Destiny VOD (%' THEN EXCLUDED.title
				WHEN vods.title = '' OR vods.title LIKE 'Destiny VOD (%' THEN COALESCE(NULLIF(EXCLUDED.title, ''), vods.title)
				ELSE vods.title
			END,
			date = CASE WHEN EXCLUDED.date <> '' THEN EXCLUDED.date ELSE vods.date END,
			duration_sec = GREATEST(vods.duration_sec, EXCLUDED.duration_sec),
			thumbnail_url = CASE WHEN EXCLUDED.thumbnail_url <> '' THEN EXCLUDED.thumbnail_url ELSE vods.thumbnail_url END,
			playback_url = CASE WHEN EXCLUDED.playback_url <> '' THEN EXCLUDED.playback_url ELSE vods.playback_url END,
			sheet_start_ms = COALESCE(EXCLUDED.sheet_start_ms, vods.sheet_start_ms),
			kick_start_ms = COALESCE(EXCLUDED.kick_start_ms, vods.kick_start_ms),
			kick_vod_id = CASE WHEN EXCLUDED.kick_vod_id <> '' THEN EXCLUDED.kick_vod_id ELSE vods.kick_vod_id END,
			sheet_id = CASE WHEN EXCLUDED.sheet_id <> '' THEN EXCLUDED.sheet_id ELSE vods.sheet_id END,
			sheet_gid = CASE WHEN EXCLUDED.sheet_gid <> '' THEN EXCLUDED.sheet_gid ELSE vods.sheet_gid END,
			sheet_row = CASE WHEN EXCLUDED.sheet_row > 0 THEN EXCLUDED.sheet_row ELSE vods.sheet_row END,
			from_youtube_rss = vods.from_youtube_rss OR EXCLUDED.from_youtube_rss,
			updated_at = NOW()
	`,
		v.ID, v.Source, v.ExternalID, v.Title, v.Date, v.DurationSec, v.ThumbnailURL,
		v.PlaybackURL, v.SheetStartMs, v.KickStartMs, v.KickVODID, v.ManualStartMs, v.ManualOffsetSec,
		v.SheetID, v.SheetGID, v.SheetRow, v.FromYouTubeRSS,
	)
	if err != nil {
		return fmt.Errorf("upsert vod %s: %w", v.ID, err)
	}

	if len(chapters) > 0 {
		if _, err := tx.Exec(ctx, `DELETE FROM chapters WHERE vod_id = $1`, v.ID); err != nil {
			return fmt.Errorf("clear chapters %s: %w", v.ID, err)
		}
		batch := &pgx.Batch{}
		for i, ch := range chapters {
			batch.Queue(`
				INSERT INTO chapters (vod_id, start_sec, length_label, subject, topic, position)
				VALUES ($1,$2,$3,$4,$5,$6)
			`, v.ID, ch.StartSec, ch.LengthLabel, ch.Subject, ch.Topic, i)
		}
		br := tx.SendBatch(ctx, batch)
		for range chapters {
			if _, err := br.Exec(); err != nil {
				br.Close()
				return fmt.Errorf("insert chapter: %w", err)
			}
		}
		if err := br.Close(); err != nil {
			return err
		}
	}

	return tx.Commit(ctx)
}

func (s *PostgresStore) UpsertKickVOD(ctx context.Context, k KickVOD) error {
	_, err := s.pool.Exec(ctx, `
		INSERT INTO kick_vods (uuid, slug, title, start_ms, duration_sec, thumbnail_url, source_url, updated_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())
		ON CONFLICT (uuid) DO UPDATE SET
			slug = EXCLUDED.slug,
			title = EXCLUDED.title,
			start_ms = EXCLUDED.start_ms,
			duration_sec = EXCLUDED.duration_sec,
			thumbnail_url = EXCLUDED.thumbnail_url,
			source_url = CASE WHEN EXCLUDED.source_url <> '' THEN EXCLUDED.source_url ELSE kick_vods.source_url END,
			updated_at = NOW()
	`, k.UUID, k.Slug, k.Title, k.StartMs, k.DurationSec, k.ThumbnailURL, k.SourceURL)
	return err
}

func (s *PostgresStore) ListKickVODs(ctx context.Context) ([]KickVOD, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT uuid, slug, title, start_ms, duration_sec, thumbnail_url, source_url, updated_at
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
		if err := rows.Scan(&k.UUID, &k.Slug, &k.Title, &k.StartMs, &k.DurationSec, &k.ThumbnailURL, &k.SourceURL, &k.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, k)
	}
	return out, rows.Err()
}

func (s *PostgresStore) GetKickVOD(ctx context.Context, uuid string) (*KickVOD, error) {
	var k KickVOD
	err := s.pool.QueryRow(ctx, `
		SELECT uuid, slug, title, start_ms, duration_sec, thumbnail_url, source_url, updated_at
		FROM kick_vods WHERE uuid = $1
	`, uuid).Scan(&k.UUID, &k.Slug, &k.Title, &k.StartMs, &k.DurationSec, &k.ThumbnailURL, &k.SourceURL, &k.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &k, nil
}

func (s *PostgresStore) UpdateVODKickMatch(ctx context.Context, vodID string, kickUUID string, kickStartMs int64, kickTitle string) error {
	_, err := s.pool.Exec(ctx, `
		UPDATE vods SET
			kick_vod_id = $2,
			kick_start_ms = $3,
			title = CASE
				WHEN $4 <> '' AND (NOT from_youtube_rss OR title = '' OR title LIKE 'Destiny VOD (%') THEN $4
				ELSE title
			END,
			updated_at = NOW()
		WHERE id = $1
	`, vodID, kickUUID, kickStartMs, kickTitle)
	return err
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
			v.kick_vod_id, v.manual_start_ms, v.manual_offset_sec,
			v.watched_sec, v.last_watched_at,
			v.sheet_id, v.sheet_gid, v.sheet_row, v.from_youtube_rss,
			(SELECT COUNT(*) FROM chapters c WHERE c.vod_id = v.id) AS chapter_count,
			v.created_at, v.updated_at
		FROM vods v
		WHERE v.source = 'youtube' AND v.kick_vod_id = $1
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
			v.kick_vod_id, v.manual_start_ms, v.manual_offset_sec,
			v.watched_sec, v.last_watched_at,
			v.sheet_id, v.sheet_gid, v.sheet_row, v.from_youtube_rss,
			(SELECT COUNT(*) FROM chapters c WHERE c.vod_id = v.id) AS chapter_count,
			v.created_at, v.updated_at
		FROM vods v
		WHERE v.source = 'youtube' AND v.date = $1
		ORDER BY v.from_youtube_rss DESC, v.created_at ASC
	`, date)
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
			&v.KickVODID, &v.ManualStartMs, &v.ManualOffsetSec,
			&v.WatchedSec, &v.LastWatchedAt,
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

// MergeVODInto hands over LWOD sheet metadata, chapters, watch progress, and manual sync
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
				kick_vod_id, manual_start_ms, manual_offset_sec,
				watched_sec, last_watched_at,
				sheet_id, sheet_gid, sheet_row, from_youtube_rss,
				(SELECT COUNT(*) FROM chapters c WHERE c.vod_id = vods.id) AS chapter_count
			FROM vods WHERE id = $1
		`, id).Scan(
			&dst.ID, &dst.Source, &dst.ExternalID, &dst.Title, &dst.Date, &dst.DurationSec,
			&dst.ThumbnailURL, &dst.PlaybackURL, &dst.SheetStartMs, &dst.KickStartMs,
			&dst.KickVODID, &dst.ManualStartMs, &dst.ManualOffsetSec,
			&dst.WatchedSec, &dst.LastWatchedAt,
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
	if from.FromYouTubeRSS {
		// Never delete a canonical OmniBased RSS VOD.
		return nil
	}
	if err := scanVOD(targetID, &target); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		return fmt.Errorf("merge load target %s: %w", targetID, err)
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
	kickStartMs := target.KickStartMs
	if kickStartMs == nil {
		kickStartMs = from.KickStartMs
	}
	durationSec := target.DurationSec
	if from.DurationSec > durationSec {
		durationSec = from.DurationSec
	}
	watchedSec := target.WatchedSec
	if from.WatchedSec > watchedSec {
		watchedSec = from.WatchedSec
	}
	lastWatchedAt := target.LastWatchedAt
	if from.LastWatchedAt != nil && (lastWatchedAt == nil || from.LastWatchedAt.After(*lastWatchedAt)) {
		lastWatchedAt = from.LastWatchedAt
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
			kick_start_ms = $7,
			duration_sec = $8,
			watched_sec = $9,
			last_watched_at = $10,
			manual_start_ms = $11,
			manual_offset_sec = $12,
			updated_at = NOW()
		WHERE id = $1
	`, targetID, sheetID, sheetGID, sheetRow, sheetStartMs, kickVODID, kickStartMs, durationSec, watchedSec, lastWatchedAt, manualStartMs, manualOffsetSec)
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
				SELECT 1 FROM vods yt WHERE yt.source = 'youtube' AND yt.kick_vod_id = v.external_id
			)
		)`)
	}

	q := strings.TrimSpace(params.Query)
	if q != "" {
		like := "%" + q + "%"
		conditions = append(conditions, fmt.Sprintf(`(
			v.title ILIKE $%d OR v.date ILIKE $%d OR EXISTS (
				SELECT 1 FROM chapters c
				WHERE c.vod_id = v.id AND (c.topic ILIKE $%d OR c.subject ILIKE $%d)
			)
		)`, argIdx, argIdx, argIdx, argIdx))
		args = append(args, like)
		argIdx++
	}

	where := ""
	if len(conditions) > 0 {
		where = "WHERE " + strings.Join(conditions, " AND ")
	}

	var total int
	countSQL := fmt.Sprintf("SELECT COUNT(*) FROM vods v %s", where)
	if err := s.pool.QueryRow(ctx, countSQL, args...).Scan(&total); err != nil {
		return nil, 0, err
	}

	listSQL := fmt.Sprintf(`
		SELECT
			v.id, v.source, v.external_id, v.title, v.date, v.duration_sec,
			v.thumbnail_url, v.playback_url, v.sheet_start_ms, v.kick_start_ms,
			v.kick_vod_id, v.manual_start_ms, v.manual_offset_sec,
			v.watched_sec, v.last_watched_at,
			v.sheet_id, v.sheet_gid, v.sheet_row, v.from_youtube_rss,
			(SELECT COUNT(*) FROM chapters c WHERE c.vod_id = v.id) AS chapter_count,
			v.created_at, v.updated_at
		FROM vods v
		%s
		ORDER BY v.date DESC, COALESCE(v.kick_start_ms, v.sheet_start_ms, 0) DESC, v.updated_at DESC
		LIMIT $%d OFFSET $%d
	`, where, argIdx, argIdx+1)
	args = append(args, limit, offset)

	rows, err := s.pool.Query(ctx, listSQL, args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	var items []VODListItem
	var vodIDs []string
	for rows.Next() {
		var v VOD
		if err := rows.Scan(
			&v.ID, &v.Source, &v.ExternalID, &v.Title, &v.Date, &v.DurationSec,
			&v.ThumbnailURL, &v.PlaybackURL, &v.SheetStartMs, &v.KickStartMs,
			&v.KickVODID, &v.ManualStartMs, &v.ManualOffsetSec,
			&v.WatchedSec, &v.LastWatchedAt,
			&v.SheetID, &v.SheetGID, &v.SheetRow, &v.FromYouTubeRSS,
			&v.ChapterCount, &v.CreatedAt, &v.UpdatedAt,
		); err != nil {
			return nil, 0, err
		}
		v.SheetURL = v.BuildSheetURL()
		chatStart, startSource := v.ResolvedChatStart()
		items = append(items, VODListItem{
			VOD:             v,
			ChatStartMs:     chatStart,
			StartTimeSource: startSource,
		})
		vodIDs = append(vodIDs, v.ID)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, err
	}

	// If searching, attach up to 4 matching chapters per VOD for instant jump-links.
	if q != "" && len(vodIDs) > 0 {
		like := "%" + q + "%"
		chRows, err := s.pool.Query(ctx, `
			SELECT id, vod_id, start_sec, length_label, subject, topic, position
			FROM chapters
			WHERE vod_id = ANY($1) AND (topic ILIKE $2 OR subject ILIKE $2)
			ORDER BY position ASC
		`, vodIDs, like)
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

	// Attach linked Kick metadata for merged YouTube+Kick cards.
	var kickUUIDs []string
	for _, it := range items {
		if it.Source == "youtube" && it.KickVODID != "" {
			kickUUIDs = append(kickUUIDs, it.KickVODID)
		}
	}
	if len(kickUUIDs) > 0 {
		kRows, err := s.pool.Query(ctx, `
			SELECT uuid, slug, title, start_ms, duration_sec, thumbnail_url, source_url, updated_at
			FROM kick_vods
			WHERE uuid = ANY($1)
		`, kickUUIDs)
		if err == nil {
			defer kRows.Close()
			byUUID := map[string]KickVOD{}
			for kRows.Next() {
				var k KickVOD
				if err := kRows.Scan(&k.UUID, &k.Slug, &k.Title, &k.StartMs, &k.DurationSec, &k.ThumbnailURL, &k.SourceURL, &k.UpdatedAt); err == nil {
					byUUID[k.UUID] = k
				}
			}
			for i := range items {
				if kv, ok := byUUID[items[i].KickVODID]; ok {
					copyKV := kv
					items[i].LinkedKick = &copyKV
					if items[i].DurationSec == 0 && kv.DurationSec > 0 {
						items[i].DurationSec = kv.DurationSec
					}
				}
			}
		}
	}

	return items, total, nil
}

func (s *PostgresStore) GetVODDetail(ctx context.Context, id string) (*VODDetail, error) {
	var v VOD
	err := s.pool.QueryRow(ctx, `
		SELECT
			v.id, v.source, v.external_id, v.title, v.date, v.duration_sec,
			v.thumbnail_url, v.playback_url, v.sheet_start_ms, v.kick_start_ms,
			v.kick_vod_id, v.manual_start_ms, v.manual_offset_sec,
			v.watched_sec, v.last_watched_at,
			v.sheet_id, v.sheet_gid, v.sheet_row, v.from_youtube_rss,
			(SELECT COUNT(*) FROM chapters c WHERE c.vod_id = v.id) AS chapter_count,
			v.created_at, v.updated_at
		FROM vods v
		WHERE v.id = $1
	`, id).Scan(
		&v.ID, &v.Source, &v.ExternalID, &v.Title, &v.Date, &v.DurationSec,
		&v.ThumbnailURL, &v.PlaybackURL, &v.SheetStartMs, &v.KickStartMs,
		&v.KickVODID, &v.ManualStartMs, &v.ManualOffsetSec,
		&v.WatchedSec, &v.LastWatchedAt,
		&v.SheetID, &v.SheetGID, &v.SheetRow, &v.FromYouTubeRSS,
		&v.ChapterCount, &v.CreatedAt, &v.UpdatedAt,
	)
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
	`, id)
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

	var linkedKick *KickVOD
	if v.KickVODID != "" {
		linkedKick, _ = s.GetKickVOD(ctx, v.KickVODID)
	}

	chatStart, startSource := v.ResolvedChatStart()
	return &VODDetail{
		VOD:             v,
		ChatStartMs:     chatStart,
		StartTimeSource: startSource,
		Chapters:        chapters,
		LinkedKick:      linkedKick,
	}, nil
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
	return s.GetVODDetail(ctx, id)
}

func (s *PostgresStore) UpdateVODProgress(ctx context.Context, id string, watchedSec int, durationSec int) error {
	if watchedSec < 0 {
		watchedSec = 0
	}
	_, err := s.pool.Exec(ctx, `
		UPDATE vods SET
			watched_sec = $2,
			duration_sec = CASE WHEN $3 > 0 THEN $3 ELSE duration_sec END,
			last_watched_at = NOW()
		WHERE id = $1
	`, id, watchedSec, durationSec)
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

	if len(msgs) > 0 {
		batch := &pgx.Batch{}
		for _, m := range msgs {
			batch.Queue(`
				INSERT INTO chat_messages (id, timestamp_ms, nick, flairs, text, provider)
				VALUES ($1,$2,$3,$4,$5,$6)
				ON CONFLICT (id) DO NOTHING
			`, m.ID, m.TimestampMs, m.Nick, m.Flairs, m.Text, m.Provider)
		}
		br := tx.SendBatch(ctx, batch)
		for range msgs {
			if _, err := br.Exec(); err != nil {
				br.Close()
				return err
			}
		}
		if err := br.Close(); err != nil {
			return err
		}
	}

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

	return tx.Commit(ctx)
}

func (s *PostgresStore) GetChatMessages(ctx context.Context, startMs, endMs int64, limit int) ([]ChatMessage, error) {
	if limit <= 0 || limit > 10000 {
		limit = 5000
	}
	rows, err := s.pool.Query(ctx, `
		SELECT id, timestamp_ms, nick, flairs, text
		FROM chat_messages
		WHERE timestamp_ms >= $1 AND timestamp_ms <= $2
		ORDER BY timestamp_ms ASC, id ASC
		LIMIT $3
	`, startMs, endMs, limit)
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
