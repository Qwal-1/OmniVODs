package db

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

const HourMS int64 = 3600000
const LiveActivityMS int64 = 300000
const ActivityRules = 1

type ActivityHour struct {
	Hour, Revision           int64
	Dataset, Catalog         string
	Payload                  []byte
	Pending, Requested, Live bool
	Attempts                 int
}

func (s *PostgresStore) DiscoverActivity(ctx context.Context) (string, int64, error) {
	var id string
	var rev int64
	err := s.pool.QueryRow(ctx, "SELECT vod_id,revision FROM activity_discovery ORDER BY revision LIMIT 1").Scan(&id, &rev)
	if errors.Is(err, pgx.ErrNoRows) {
		err = nil
	}
	return id, rev, err
}

func (s *PostgresStore) FinishDiscovery(ctx context.Context, id string, rev int64) error {
	_, err := s.pool.Exec(ctx, "DELETE FROM activity_discovery WHERE vod_id=$1 AND revision=$2", id, rev)
	return err
}

func (s *PostgresStore) QueueActivity(ctx context.Context, hours []int64, requested, retry bool) error {
	_, err := s.pool.Exec(ctx, `
 INSERT INTO chat_activity(hour_ms,dataset,due,requested)
 SELECT h,coalesce((SELECT window_key FROM chat_cache_windows WHERE complete AND start_ms=h AND end_ms=h+3599999 AND
 window_key IN ('polecat:1h:'||h,'dgg:1h:'||h) ORDER BY window_key LIMIT 1),''),
 greatest(now(),to_timestamp(h/1000+3720)), $3
 FROM unnest($1::bigint[]) AS h ORDER BY h
 ON CONFLICT(hour_ms) DO UPDATE SET attempts=0,due=excluded.due,dataset=excluded.dataset,revision=excluded.revision
 ,requested=chat_activity.requested OR excluded.requested
 WHERE (chat_activity.payload IS NULL OR chat_activity.catalog='')
 AND (($2 AND chat_activity.due IS NULL) OR (excluded.requested AND NOT chat_activity.requested))`, hours, retry, requested)
	return err
}

// Only streams still considered live by the library need provisional blocks.
func (s *PostgresStore) QueueLiveActivity(ctx context.Context, start int64) error {
	_, err := s.pool.Exec(ctx, `INSERT INTO chat_activity_live(hour_ms,dataset)
 SELECT $1::bigint,'live' WHERE EXISTS (SELECT FROM kick_vods
 WHERE is_live AND updated_at>now()-interval '2 hours' AND start_ms < $1::bigint+300000)
 ON CONFLICT(hour_ms) DO UPDATE SET dataset='live',revision=excluded.revision,
 attempts=0,due=now(),payload=NULL WHERE chat_activity_live.dataset='recovered'`, start)
	return err
}

// RecoverLiveActivity probes at most one day of finished blocks. A stored
// message is evidence for its own bin only, never for a complete cache window.
func (s *PostgresStore) RecoverLiveActivity(ctx context.Context, cutoff, end int64) error {
	if end <= cutoff {
		return nil
	}
	_, err := s.pool.Exec(ctx, `
 WITH active AS (
   SELECT min(start_ms) AS first_ms FROM kick_vods
   WHERE is_live AND updated_at>now()-interval '2 hours' AND start_ms>0
 ), blocks AS (
   SELECT generate_series(greatest(first_ms/$3*$3,$1::bigint),$2::bigint-$3,$3) AS b
   FROM active WHERE first_ms IS NOT NULL
 )
 INSERT INTO chat_activity_live(hour_ms,dataset)
 SELECT b,'recovered' FROM blocks
 WHERE NOT EXISTS (SELECT FROM chat_activity_live WHERE hour_ms=b)
 AND NOT EXISTS (SELECT FROM chat_activity WHERE hour_ms=b/3600000*3600000 AND payload IS NOT NULL AND rules=$4)
 AND (SELECT true FROM chat_messages WHERE timestamp_ms>=b AND timestamp_ms<b+$3 LIMIT 1)
 ORDER BY b ON CONFLICT DO NOTHING`, max(cutoff, end-24*HourMS), end, LiveActivityMS, ActivityRules)
	return err
}

func (s *PostgresStore) NextActivity(ctx context.Context, earliest int64, allowImport, requestedOnly bool) (a ActivityHour, err error) {
	err = s.pool.QueryRow(ctx, `UPDATE chat_activity_live SET due=now()+interval '3 minutes'
 WHERE hour_ms=(SELECT hour_ms FROM chat_activity_live WHERE due<=now() AND hour_ms >= $1
 ORDER BY hour_ms DESC LIMIT 1 FOR UPDATE SKIP LOCKED)
 RETURNING hour_ms,revision,dataset,attempts`, earliest).Scan(&a.Hour, &a.Revision, &a.Dataset, &a.Attempts)
	if !errors.Is(err, pgx.ErrNoRows) {
		a.Live = err == nil
		return
	}
	err = s.pool.QueryRow(ctx, `UPDATE chat_activity SET due=now()+interval '3 minutes'
 WHERE hour_ms=(SELECT hour_ms FROM chat_activity WHERE due<=now() AND hour_ms >= $1 AND ($2 OR dataset <> '') AND (NOT $3 OR requested) ORDER BY (dataset=''),due,hour_ms LIMIT 1 FOR UPDATE SKIP LOCKED)
 RETURNING hour_ms,revision,dataset,attempts`, earliest, allowImport, requestedOnly).Scan(&a.Hour, &a.Revision, &a.Dataset, &a.Attempts)
	if errors.Is(err, pgx.ErrNoRows) {
		err = nil
	}
	return
}

func (s *PostgresStore) PublishActivity(ctx context.Context, a ActivityHour) error {
	var due *time.Time
	if a.Catalog == "" && a.Attempts < 3 {
		t := time.Now().Add(time.Minute << a.Attempts)
		due = &t
	}
	table := "chat_activity"
	if a.Live {
		table = "chat_activity_live"
	}
	_, err := s.pool.Exec(ctx, `UPDATE `+table+` SET payload=coalesce($3,payload),catalog=$4,rules=$5,
 last_used=now(),attempts=attempts+1,due=$6,revision=nextval('activity_revision') WHERE hour_ms=$1 AND revision=$2`,
		a.Hour, a.Revision, a.Payload, a.Catalog, ActivityRules, due)
	return err
}

func (s *PostgresStore) Activity(ctx context.Context, from, to int64) ([]ActivityHour, error) {
	rows, err := s.pool.Query(ctx, `SELECT hour_ms,revision,CASE WHEN rules=$3 THEN payload END,catalog,due IS NOT NULL,requested,false,dataset
 FROM chat_activity WHERE hour_ms >= $1 AND hour_ms < $2
 UNION ALL
 SELECT l.hour_ms,l.revision,l.payload,l.catalog,l.due IS NOT NULL,false,true,l.dataset
 FROM chat_activity_live l WHERE l.hour_ms >= $1 AND l.hour_ms < $2 AND l.rules=$3 AND l.payload IS NOT NULL
 AND NOT EXISTS (SELECT FROM chat_activity h WHERE h.hour_ms=l.hour_ms/3600000*3600000 AND h.payload IS NOT NULL AND h.rules=$3)
 ORDER BY hour_ms`, from, to, ActivityRules)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var hours []ActivityHour
	for rows.Next() {
		var a ActivityHour
		if err := rows.Scan(&a.Hour, &a.Revision, &a.Payload, &a.Catalog, &a.Pending, &a.Requested, &a.Live, &a.Dataset); err != nil {
			return nil, err
		}
		hours = append(hours, a)
	}
	return hours, rows.Err()
}

func (s *PostgresStore) RefreshActivity(ctx context.Context, cutoff int64) error {
	if _, err := s.pool.Exec(ctx, `DELETE FROM chat_activity_live WHERE hour_ms < $1 OR (payload IS NOT NULL AND rules<>$2)`, max(cutoff, time.Now().Add(-24*time.Hour).UnixMilli()), ActivityRules); err != nil {
		return err
	}
	_, err := s.pool.Exec(ctx, "DELETE FROM chat_activity WHERE hour_ms < $1", cutoff)
	if err != nil {
		return err
	}
	_, err = s.pool.Exec(ctx, `UPDATE chat_activity SET payload=NULL,due=now(),attempts=0,revision=nextval('activity_revision') WHERE rules<>$1 AND payload IS NOT NULL`, ActivityRules)
	return err
}

// TrimActivity runs on the worker. Reads only record touches in memory so
// repeated requests from viewers never write directly to PostgreSQL.
func (s *PostgresStore) TrimActivity(ctx context.Context, touched []int64, budget int64) error {
	if len(touched) > 0 {
		if _, err := s.pool.Exec(ctx, `UPDATE chat_activity SET last_used=now()
 WHERE hour_ms=ANY($1::bigint[]) AND payload IS NOT NULL`, touched); err != nil {
			return err
		}
	}
	_, err := s.pool.Exec(ctx, `
 WITH ranked AS (
    SELECT hour_ms, revision, sum(pg_column_size(payload)) OVER
       (ORDER BY last_used DESC NULLS LAST, hour_ms DESC) AS bytes
    FROM chat_activity WHERE payload IS NOT NULL AND due IS NULL
 ), expired AS (
    SELECT * FROM ranked WHERE bytes>$1 ORDER BY bytes DESC LIMIT 64
 )
 DELETE FROM chat_activity a USING expired e
 WHERE a.hour_ms=e.hour_ms AND a.revision=e.revision`, budget)
	return err
}
