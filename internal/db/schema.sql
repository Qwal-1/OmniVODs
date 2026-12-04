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

ALTER TABLE vods ADD COLUMN IF NOT EXISTS watched_sec INTEGER NOT NULL DEFAULT 0;
ALTER TABLE vods ADD COLUMN IF NOT EXISTS last_watched_at TIMESTAMPTZ;
ALTER TABLE vods ADD COLUMN IF NOT EXISTS sheet_id TEXT NOT NULL DEFAULT '';
ALTER TABLE vods ADD COLUMN IF NOT EXISTS sheet_gid TEXT NOT NULL DEFAULT '';
ALTER TABLE vods ADD COLUMN IF NOT EXISTS sheet_row INTEGER NOT NULL DEFAULT 0;
ALTER TABLE vods ADD COLUMN IF NOT EXISTS from_youtube_rss BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_vods_kick_vod_id ON vods(kick_vod_id) WHERE kick_vod_id <> '';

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
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_kick_vods_start_ms ON kick_vods(start_ms DESC);

CREATE TABLE IF NOT EXISTS chat_messages (
    id BIGINT PRIMARY KEY,
    timestamp_ms BIGINT NOT NULL,
    nick TEXT NOT NULL,
    flairs TEXT NOT NULL DEFAULT '',
    text TEXT NOT NULL,
    provider TEXT NOT NULL DEFAULT 'polecat'
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_timestamp_ms ON chat_messages(timestamp_ms ASC);

CREATE TABLE IF NOT EXISTS chat_cache_windows (
    window_key TEXT PRIMARY KEY,
    start_ms BIGINT NOT NULL,
    end_ms BIGINT NOT NULL,
    complete BOOLEAN NOT NULL DEFAULT TRUE,
    message_count INTEGER NOT NULL DEFAULT 0,
    fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
