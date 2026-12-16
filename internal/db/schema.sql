CREATE TABLE IF NOT EXISTS vods (
    id TEXT PRIMARY KEY,
    source TEXT NOT NULL,
    external_id TEXT NOT NULL,
    title TEXT NOT NULL,
    date TEXT NOT NULL DEFAULT '',
    duration_sec INTEGER NOT NULL DEFAULT 0,
    thumbnail_url TEXT NOT NULL DEFAULT '',
    playback_url TEXT NOT NULL DEFAULT '',
    sheet_start_ms BIGINT,
    kick_start_ms BIGINT,
    kick_vod_id TEXT NOT NULL DEFAULT '',
    manual_start_ms BIGINT,
    manual_offset_sec INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_vods_date ON vods(date DESC, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_vods_source ON vods(source);

ALTER TABLE vods ADD COLUMN IF NOT EXISTS duration_source SMALLINT NOT NULL DEFAULT 0;
ALTER TABLE vods DROP COLUMN IF EXISTS watched_sec;
ALTER TABLE vods DROP COLUMN IF EXISTS last_watched_at;
ALTER TABLE vods ADD COLUMN IF NOT EXISTS sheet_id TEXT NOT NULL DEFAULT '';
ALTER TABLE vods ADD COLUMN IF NOT EXISTS sheet_gid TEXT NOT NULL DEFAULT '';
ALTER TABLE vods ADD COLUMN IF NOT EXISTS sheet_row INTEGER NOT NULL DEFAULT 0;
ALTER TABLE vods ADD COLUMN IF NOT EXISTS from_youtube_rss BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE vods ADD COLUMN IF NOT EXISTS kick_vod_ids TEXT[] NOT NULL DEFAULT '{}';

CREATE INDEX IF NOT EXISTS idx_vods_kick_vod_id ON vods(kick_vod_id) WHERE kick_vod_id <> '';
CREATE INDEX IF NOT EXISTS idx_vods_kick_vod_ids ON vods USING GIN (kick_vod_ids) WHERE cardinality(kick_vod_ids) > 0;
CREATE INDEX IF NOT EXISTS idx_vods_source_date ON vods(source, date DESC);

CREATE TABLE IF NOT EXISTS chapters (
    id BIGSERIAL PRIMARY KEY,
    vod_id TEXT NOT NULL REFERENCES vods(id) ON DELETE CASCADE,
    start_sec INTEGER NOT NULL,
    length_label TEXT NOT NULL DEFAULT '',
    subject TEXT NOT NULL DEFAULT '',
    topic TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_chapters_vod_id ON chapters(vod_id, position ASC);

CREATE TABLE IF NOT EXISTS kick_vods (
    uuid TEXT PRIMARY KEY,
    slug TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    start_ms BIGINT NOT NULL,
    duration_sec INTEGER NOT NULL DEFAULT 0,
    thumbnail_url TEXT NOT NULL DEFAULT '',
    source_url TEXT NOT NULL DEFAULT '',
    is_live BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE kick_vods ADD COLUMN IF NOT EXISTS is_live BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_kick_vods_start_ms ON kick_vods(start_ms DESC);

CREATE TABLE IF NOT EXISTS chat_messages (
    id BIGINT PRIMARY KEY,
    timestamp_ms BIGINT NOT NULL,
    nick TEXT NOT NULL,
    flairs TEXT NOT NULL DEFAULT '',
    text TEXT NOT NULL,
    provider TEXT NOT NULL DEFAULT 'polecat'
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_ts_id ON chat_messages(timestamp_ms ASC, id ASC);
DROP INDEX IF EXISTS idx_chat_messages_timestamp_ms;

-- Strictly negative ascending IDs for self-archived DGG messages:
-- never collide with Polecat's positive IDs, preserve arrival order within the same ms,
-- and stay safely inside JavaScript's Number.MAX_SAFE_INTEGER (2^53 - 1).
CREATE SEQUENCE IF NOT EXISTS dgg_chat_msg_id_seq
    START WITH -9000000000000000
    INCREMENT BY 1
    MINVALUE -9000000000000000
    MAXVALUE -1;

CREATE TABLE IF NOT EXISTS chat_cache_windows (
    window_key TEXT PRIMARY KEY,
    start_ms BIGINT NOT NULL,
    end_ms BIGINT NOT NULL,
    complete BOOLEAN NOT NULL DEFAULT TRUE,
    message_count INTEGER NOT NULL DEFAULT 0,
    fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_cache_windows_end_ms ON chat_cache_windows(end_ms);

CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    display_name TEXT NOT NULL,
    avatar_url TEXT NOT NULL DEFAULT '',
    preferences JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS preferences JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS oauth_accounts (
    provider TEXT NOT NULL,
    provider_user_id TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    username TEXT NOT NULL DEFAULT '',
    avatar_url TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (provider, provider_user_id)
);

CREATE INDEX IF NOT EXISTS idx_oauth_accounts_user_id ON oauth_accounts(user_id);

CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider TEXT NOT NULL DEFAULT '',
    provider_user_id TEXT NOT NULL DEFAULT '',
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS user_vod_progress (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    vod_id TEXT NOT NULL REFERENCES vods(id) ON DELETE CASCADE,
    watched_sec INTEGER NOT NULL DEFAULT 0,
    completed BOOLEAN NOT NULL DEFAULT FALSE,
    last_watched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, vod_id)
);

ALTER TABLE user_vod_progress ADD COLUMN IF NOT EXISTS completed BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_user_vod_progress_recent ON user_vod_progress(user_id, last_watched_at DESC);

CREATE TABLE IF NOT EXISTS daily_stats (
    day TEXT PRIMARY KEY,
    unique_visitors INTEGER NOT NULL DEFAULT 0,
    unique_watchers INTEGER NOT NULL DEFAULT 0,
    vod_views INTEGER NOT NULL DEFAULT 0,
    total_requests BIGINT NOT NULL DEFAULT 0,
    chat_requests BIGINT NOT NULL DEFAULT 0,
    kick_requests BIGINT NOT NULL DEFAULT 0,
    search_requests BIGINT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS concurrent_peaks (
    hour_ts TIMESTAMPTZ PRIMARY KEY,
    peak_active INTEGER NOT NULL DEFAULT 0,
    peak_watching INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS vod_stats (
    vod_id TEXT PRIMARY KEY REFERENCES vods(id) ON DELETE CASCADE,
    views BIGINT NOT NULL DEFAULT 0,
    last_viewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_vod_stats_views ON vod_stats(views DESC);

CREATE TABLE IF NOT EXISTS vod_viewers (
    vod_id TEXT NOT NULL REFERENCES vods(id) ON DELETE CASCADE,
    ip_hash BIGINT NOT NULL,
    viewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (vod_id, ip_hash)
);

CREATE TABLE IF NOT EXISTS site_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

-- One-time clean slate when switching from 30m session-based views to 1 unique view per IP per VOD.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM site_meta WHERE key = 'vod_views_unique_v1') THEN
        DELETE FROM vod_stats;
        UPDATE daily_stats SET vod_views = 0;
        INSERT INTO site_meta (key, value) VALUES ('vod_views_unique_v1', '1')
        ON CONFLICT (key) DO NOTHING;
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS visitor_seen (
    ip_hash BIGINT PRIMARY KEY,
    first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    watched BOOLEAN NOT NULL DEFAULT FALSE,
    is_tv BOOLEAN NOT NULL DEFAULT FALSE,
    last_tv_seen_at TIMESTAMPTZ
);

ALTER TABLE visitor_seen ADD COLUMN IF NOT EXISTS is_tv BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE visitor_seen ADD COLUMN IF NOT EXISTS last_tv_seen_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_visitor_seen_last ON visitor_seen(last_seen_at DESC);

-- Best-effort pg_trgm GIN indexes to accelerate ILIKE '%...%' searches across VOD titles & chapters.
DO $$
BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_trgm;
    CREATE INDEX IF NOT EXISTS idx_vods_title_trgm ON vods USING gin (title gin_trgm_ops);
    CREATE INDEX IF NOT EXISTS idx_chapters_topic_trgm ON chapters USING gin (topic gin_trgm_ops);
    CREATE INDEX IF NOT EXISTS idx_chapters_subject_trgm ON chapters USING gin (subject gin_trgm_ops);
EXCEPTION WHEN insufficient_privilege OR undefined_file THEN
    RAISE NOTICE 'Skipping pg_trgm search indexes: %', SQLERRM;
END $$;

CREATE TABLE IF NOT EXISTS user_vod_sync (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    vod_id TEXT NOT NULL REFERENCES vods(id) ON DELETE CASCADE,
    manual_start_ms BIGINT,
    manual_offset_sec INTEGER NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, vod_id)
);

CREATE TABLE IF NOT EXISTS dgg_polls (
    id TEXT PRIMARY KEY,
    question TEXT NOT NULL,
    options JSONB NOT NULL DEFAULT '[]'::jsonb,
    votes JSONB NOT NULL DEFAULT '[]'::jsonb,
    total_votes INTEGER NOT NULL DEFAULT 0,
    weighted BOOLEAN NOT NULL DEFAULT FALSE,
    started_by TEXT NOT NULL DEFAULT '',
    duration_ms INTEGER NOT NULL DEFAULT 0,
    start_ms BIGINT NOT NULL,
    end_ms BIGINT NOT NULL,
    completed BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dgg_polls_start_ms ON dgg_polls(start_ms ASC);
CREATE INDEX IF NOT EXISTS idx_dgg_polls_end_ms ON dgg_polls(end_ms ASC);
