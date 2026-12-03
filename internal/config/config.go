package config

import (
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"strings"
	"time"
)

type SheetConfig struct {
	ID    string `json:"id"`
	GID   string `json:"gid"`
	Label string `json:"label"`
}

type Config struct {
	ListenAddr     string
	StaticDir      string
	DatabaseURL    string
	Sheets           []SheetConfig
	LWODFolderID     string
	KickChannel      string
	YouTubeChannelID string
	ChatProvider     string
	PolecatBaseURL string
	SyncInterval   time.Duration
}

func Load() (Config, error) {
	cfg := Config{
		ListenAddr:     envOr("LISTEN_ADDR", ":8080"),
		StaticDir:      envOr("STATIC_DIR", "./web/dist"),
		DatabaseURL:    resolveDatabaseURL(),
		LWODFolderID:     envOr("LWOD_DRIVE_FOLDER_ID", "1aRv251i5bZIk223SDssmdvksKvrEYHdK"),
		KickChannel:      envOr("KICK_CHANNEL", "destiny"),
		YouTubeChannelID: envOr("YOUTUBE_CHANNEL_ID", "UClt_id2lCH-wIFjiMWSMCWA"),
		ChatProvider:     strings.ToLower(envOr("CHAT_PROVIDER", "polecat")),
		PolecatBaseURL: strings.TrimRight(envOr("POLECAT_BASE_URL", "https://polecat.me/api"), "/"),
	}

	if cfg.DatabaseURL == "" {
		return cfg, fmt.Errorf("DATABASE_URL (or PGHOST/PGUSER/PGDATABASE) must be set")
	}

	rawSheets := strings.TrimSpace(os.Getenv("SHEETS_CONFIG"))
	if rawSheets != "" {
		if err := json.Unmarshal([]byte(rawSheets), &cfg.Sheets); err != nil {
			return cfg, fmt.Errorf("invalid SHEETS_CONFIG JSON: %w", err)
		}
	}

	rawInterval := envOr("SYNC_INTERVAL", "30m")
	dur, err := time.ParseDuration(rawInterval)
	if err != nil {
		return cfg, fmt.Errorf("invalid SYNC_INTERVAL %q: %w", rawInterval, err)
	}
	cfg.SyncInterval = dur

	return cfg, nil
}

func resolveDatabaseURL() string {
	if u := strings.TrimSpace(os.Getenv("DATABASE_URL")); u != "" {
		return u
	}
	host := strings.TrimSpace(os.Getenv("PGHOST"))
	user := strings.TrimSpace(os.Getenv("PGUSER"))
	dbName := strings.TrimSpace(os.Getenv("PGDATABASE"))
	if host == "" || user == "" || dbName == "" {
		return ""
	}
	port := envOr("PGPORT", "5432")
	pass := os.Getenv("PGPASSWORD")
	sslMode := envOr("PGSSLMODE", "disable")

	u := &url.URL{
		Scheme:   "postgres",
		User:     url.UserPassword(user, pass),
		Host:     fmt.Sprintf("%s:%s", host, port),
		Path:     dbName,
		RawQuery: "sslmode=" + url.QueryEscape(sslMode),
	}
	return u.String()
}

func envOr(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}
