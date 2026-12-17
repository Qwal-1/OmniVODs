package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/Qwal-1/omnivods/internal/api"
	"github.com/Qwal-1/omnivods/internal/auth"
	"github.com/Qwal-1/omnivods/internal/chat"
	"github.com/Qwal-1/omnivods/internal/config"
	"github.com/Qwal-1/omnivods/internal/db"
	"github.com/Qwal-1/omnivods/internal/kick"
	"github.com/Qwal-1/omnivods/internal/sync"
)

func main() {
	slog.SetDefault(slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo})))

	cfg, err := config.Load()
	if err != nil {
		slog.Error("failed to load config", "err", err)
		os.Exit(1)
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	store, err := db.NewPostgresStore(ctx, cfg.DatabaseURL, cfg.DBMaxConns)
	if err != nil {
		slog.Error("failed to initialize postgres store", "err", err)
		os.Exit(1)
	}
	defer store.Close()

	provider, err := chat.NewProvider(cfg.ChatProvider, cfg.PolecatBaseURL)
	if err != nil {
		slog.Error("failed to initialize chat provider", "err", err)
		os.Exit(1)
	}

	chatSvc := chat.NewService(store, provider)
	assets := chat.NewAssetsCache()
	syncer := sync.NewSyncer(store, cfg)
	syncer.Start(ctx)

	authMgr := auth.NewManager(store, cfg)
	authMgr.StartCleanup(ctx)
	kickCache := kick.NewCache(nil)

	router := api.NewRouter(store, chatSvc, assets, syncer, authMgr, kickCache, api.RouterOptions{
		ShutdownCtx:            ctx,
		RetentionDays:          cfg.ChatRetentionDays,
		StaticDir:              cfg.StaticDir,
		PublicBaseURL:          cfg.PublicBaseURL,
		AllowedOrigin:          cfg.AllowedOrigin,
		TrustProxyHeaders:      cfg.TrustProxyHeaders,
		TrustCloudflareHeaders: cfg.TrustCloudflareHeaders,
		SiteContact:            cfg.SiteContact,
		SiteContactURL:         cfg.SiteContactURL,
		Defaults: &api.UIDefaults{
			ChatDelaySec:         cfg.DefaultChatDelaySec,
			ChatMaxLines:         cfg.DefaultChatMaxLines,
			ChatShowTimestamps:   cfg.DefaultChatShowTimestamps,
			ChatHighlightDestiny: cfg.DefaultChatHighlightDestiny,
			ChatHideNsfw:         cfg.DefaultChatHideNsfw,
			ChatHideNsfl:         cfg.DefaultChatHideNsfl,
			ChapterBarPos:        cfg.DefaultChapterBarPos,
		},
	})
	srv := &http.Server{
		Addr:              cfg.ListenAddr,
		Handler:           router,
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	go func() {
		slog.Info(
			"omnivods server listening",
			"addr", cfg.ListenAddr,
			"provider", provider.Name(),
			"sheets", len(cfg.Sheets),
			"oauth", authMgr.EnabledProviders(),
		)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			slog.Error("http server error", "err", err)
			stop()
		}
	}()

	<-ctx.Done()
	slog.Info("shutting down server")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = srv.Shutdown(shutdownCtx)
}
