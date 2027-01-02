package db

import (
	"context"
	"os"
	"testing"
	"time"
)

func TestRenewSessionPostgres(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	store, err := NewPostgresStore(ctx, dsn, 2)
	if err != nil {
		t.Fatalf("connect postgres: %v", err)
	}
	defer store.Close()

	user, err := store.UpsertOAuthUser(ctx, "test", "__renew_session__", "renew", "Renew", "")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _, _ = store.pool.Exec(ctx, `DELETE FROM users WHERE id = $1`, user.ID) }()

	now := time.Now().UTC()
	for hash, expiresAt := range map[string]time.Time{"__renew_open__": now.Add(time.Hour), "__renew_over__": now.Add(-time.Hour)} {
		if err := store.CreateSession(ctx, hash, user.ID, "test", "__renew_session__", expiresAt); err != nil {
			t.Fatal(err)
		}
	}

	later := now.Add(30 * 24 * time.Hour)
	if ok, err := store.RenewSession(ctx, "__renew_open__", later); err != nil || !ok {
		t.Fatalf("open session: %v, %v", ok, err)
	}
	session, err := store.GetSessionUser(ctx, "__renew_open__")
	if err != nil || session == nil || session.ExpiresAt.Sub(later).Abs() > time.Second {
		t.Fatalf("after renewal: %+v, %v", session, err)
	}
	for _, hash := range []string{"__renew_over__", "__renew_missing__"} {
		if ok, err := store.RenewSession(ctx, hash, later); err != nil || ok {
			t.Fatalf("%s: %v, %v", hash, ok, err)
		}
	}
}
