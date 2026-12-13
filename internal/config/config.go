package config

import (
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

type SheetConfig struct {
	ID    string `json:"id"`
	GID   string `json:"gid"`
	Label string `json:"label"`
}

type OAuthProviderConfig struct {
	ClientID     string
	ClientSecret string
}

func (c OAuthProviderConfig) Enabled() bool {
	return c.ClientID != "" && c.ClientSecret != ""
}

type Config struct {
	ListenAddr        string
	StaticDir         string
	DatabaseURL       string
	DBMaxConns        int32
	Sheets            []SheetConfig
	LWODFolderID      string
	KickChannel        string
	YouTubeChannelID   string
	YouTubeLiveChannel string
	ChatProvider      string
	PolecatBaseURL    string
	ChatRetentionDays  int
	SyncInterval       time.Duration
	RecentSyncInterval time.Duration
	PublicBaseURL     string
	SessionSecret     string
	CookieSecure      bool
	AllowedOrigin     string
	TrustProxyHeaders      bool
	TrustCloudflareHeaders bool
	DGG               OAuthProviderConfig
	Discord           OAuthProviderConfig
	Google            OAuthProviderConfig
	AdminIdentities   map[string]bool
	AdminSecret       string
	SiteContact       string
	SiteContactURL    string

	DefaultChatDelaySec         int
	DefaultChatMaxLines         int
	DefaultChatShowTimestamps   bool
	DefaultChatHighlightDestiny bool
	DefaultChatHideNsfw         bool
	DefaultChatHideNsfl         bool
	DefaultChapterBarPos        string
}

func (c Config) AnyOAuthEnabled() bool {
	return c.DGG.Enabled() || c.Discord.Enabled() || c.Google.Enabled()
}

func Load() (Config, error) {
	publicBaseURL := strings.TrimRight(envOr("PUBLIC_BASE_URL", "http://localhost:8080"), "/")
	cookieSecure := strings.HasPrefix(strings.ToLower(publicBaseURL), "https://")
	if rawSecure := strings.TrimSpace(os.Getenv("COOKIE_SECURE")); rawSecure != "" {
		if b, err := strconv.ParseBool(rawSecure); err == nil {
			cookieSecure = b
		}
	}

	dbMaxConns := int32(25)
	if rawMax := strings.TrimSpace(os.Getenv("DB_MAX_CONNS")); rawMax != "" {
		if n, err := strconv.Atoi(rawMax); err == nil && n > 0 && n <= 200 {
			dbMaxConns = int32(n)
		}
	}

	trustProxy := envBool("TRUST_PROXY_HEADERS", false)
	trustCloudflare := envBool("TRUST_CLOUDFLARE_HEADERS", false)

	adminIDs := map[string]bool{}
	for _, part := range strings.Split(os.Getenv("ADMIN_IDENTITIES"), ",") {
		part = strings.ToLower(strings.TrimSpace(part))
		if part != "" {
			adminIDs[part] = true
		}
	}

	chatRetentionDays := 367
	if rawRet := strings.TrimSpace(os.Getenv("CHAT_RETENTION_DAYS")); rawRet != "" {
		if n, err := strconv.Atoi(rawRet); err == nil && n >= 0 {
			chatRetentionDays = n
		}
	}

	defaultChatDelaySec := envInt("DEFAULT_CHAT_DELAY_SEC", 2, -3600, 3600)
	defaultChatMaxLines := envInt("DEFAULT_CHAT_MAX_LINES", 180, 20, 500)
	defaultChatShowTimestamps := envBool("DEFAULT_CHAT_SHOW_TIMESTAMPS", false)
	defaultChatHighlightDestiny := envBool("DEFAULT_CHAT_HIGHLIGHT_DESTINY", true)
	defaultChatHideNsfw := envBool("DEFAULT_CHAT_HIDE_NSFW", false)
	defaultChatHideNsfl := envBool("DEFAULT_CHAT_HIDE_NSFL", false)
	defaultChapterBarPos := "sidebar"
	if strings.EqualFold(strings.TrimSpace(os.Getenv("DEFAULT_CHAPTER_BAR_POS")), "video") {
		defaultChapterBarPos = "video"
	}

	cfg := Config{
		ListenAddr:        envOr("LISTEN_ADDR", ":8080"),
		StaticDir:         envOr("STATIC_DIR", "./web/dist"),
		DatabaseURL:       resolveDatabaseURL(),
		DBMaxConns:        dbMaxConns,
		LWODFolderID:      envOr("LWOD_DRIVE_FOLDER_ID", "1aRv251i5bZIk223SDssmdvksKvrEYHdK"),
		KickChannel:        envOr("KICK_CHANNEL", "destiny"),
		YouTubeChannelID:   envOr("YOUTUBE_CHANNEL_ID", "UClt_id2lCH-wIFjiMWSMCWA"),
		YouTubeLiveChannel: envOr("YOUTUBE_LIVE_CHANNEL", "@destiny"),
		ChatProvider:      strings.ToLower(envOr("CHAT_PROVIDER", "polecat")),
		PolecatBaseURL:    strings.TrimRight(envOr("POLECAT_BASE_URL", "https://polecat.me/api"), "/"),
		ChatRetentionDays: chatRetentionDays,
		PublicBaseURL:     publicBaseURL,
		SessionSecret:     strings.TrimSpace(os.Getenv("SESSION_SECRET")),
		CookieSecure:      cookieSecure,
		AllowedOrigin:     strings.TrimRight(strings.TrimSpace(os.Getenv("ALLOWED_ORIGIN")), "/"),
		TrustProxyHeaders:      trustProxy,
		TrustCloudflareHeaders: trustCloudflare,
		DGG: OAuthProviderConfig{
			ClientID:     strings.TrimSpace(os.Getenv("DGG_CLIENT_ID")),
			ClientSecret: strings.TrimSpace(os.Getenv("DGG_CLIENT_SECRET")),
		},
		Discord: OAuthProviderConfig{
			ClientID:     strings.TrimSpace(os.Getenv("DISCORD_CLIENT_ID")),
			ClientSecret: strings.TrimSpace(os.Getenv("DISCORD_CLIENT_SECRET")),
		},
		Google: OAuthProviderConfig{
			ClientID:     strings.TrimSpace(os.Getenv("GOOGLE_CLIENT_ID")),
			ClientSecret: strings.TrimSpace(os.Getenv("GOOGLE_CLIENT_SECRET")),
		},
		AdminIdentities:             adminIDs,
		AdminSecret:                 strings.TrimSpace(os.Getenv("ADMIN_SECRET")),
		SiteContact:                 strings.TrimSpace(os.Getenv("SITE_CONTACT")),
		SiteContactURL:              strings.TrimSpace(os.Getenv("SITE_CONTACT_URL")),
		DefaultChatDelaySec:         defaultChatDelaySec,
		DefaultChatMaxLines:         defaultChatMaxLines,
		DefaultChatShowTimestamps:   defaultChatShowTimestamps,
		DefaultChatHighlightDestiny: defaultChatHighlightDestiny,
		DefaultChatHideNsfw:         defaultChatHideNsfw,
		DefaultChatHideNsfl:         defaultChatHideNsfl,
		DefaultChapterBarPos:        defaultChapterBarPos,
	}

	if cfg.DatabaseURL == "" {
		return cfg, fmt.Errorf("DATABASE_URL (or PGHOST/PGUSER/PGDATABASE) must be set")
	}

	if cfg.AnyOAuthEnabled() && len(cfg.SessionSecret) < 16 {
		return cfg, fmt.Errorf("SESSION_SECRET (at least 16 characters) must be set when OAuth providers are enabled")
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

	rawRecentInterval := envOr("RECENT_SYNC_INTERVAL", "5m")
	recentDur, err := time.ParseDuration(rawRecentInterval)
	if err != nil {
		return cfg, fmt.Errorf("invalid RECENT_SYNC_INTERVAL %q: %w", rawRecentInterval, err)
	}
	cfg.RecentSyncInterval = recentDur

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

func envInt(key string, fallback, minVal, maxVal int) int {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback
	}
	n, err := strconv.Atoi(raw)
	if err != nil {
		return fallback
	}
	if n < minVal {
		return minVal
	}
	if n > maxVal {
		return maxVal
	}
	return n
}

func envBool(key string, fallback bool) bool {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback
	}
	b, err := strconv.ParseBool(raw)
	if err != nil {
		return fallback
	}
	return b
}
