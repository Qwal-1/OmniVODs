package auth

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Qwal-1/omnivods/internal/config"
	"github.com/Qwal-1/omnivods/internal/db"
)

type stubSessionStore struct {
	db.Store
	getCalls    atomic.Int32
	deleteCalls atomic.Int32
	user        *db.SessionUser
}

func (s *stubSessionStore) GetSessionUser(_ context.Context, _ string) (*db.SessionUser, error) {
	s.getCalls.Add(1)
	return s.user, nil
}

func (s *stubSessionStore) DeleteSession(_ context.Context, _ string) error {
	s.deleteCalls.Add(1)
	s.user = nil
	return nil
}

func TestSessionCacheHitAndInvalidation(t *testing.T) {
	st := &stubSessionStore{
		user: &db.SessionUser{
			User: db.User{
				ID:          "user-1",
				DisplayName: "Alice",
				Preferences: map[string]any{"chatDelaySec": 2},
			},
			Provider:       "dgg",
			ProviderUserID: "123",
			ExpiresAt:      time.Now().Add(time.Hour),
		},
	}
	mgr := NewManager(st, config.Config{SessionSecret: "test-secret"})

	makeReq := func() *http.Request {
		req := httptest.NewRequest(http.MethodGet, "/api/vods", nil)
		req.AddCookie(&http.Cookie{Name: SessionCookieName, Value: "raw-token-123"})
		return req
	}

	u1, _ := mgr.AuthenticateRequest(makeReq())
	if u1 == nil || u1.ID != "user-1" {
		t.Fatalf("expected user-1, got %+v", u1)
	}
	u2, _ := mgr.AuthenticateRequest(makeReq())
	if u2 == nil || u2.ID != "user-1" {
		t.Fatalf("expected cached user-1, got %+v", u2)
	}
	if got := st.getCalls.Load(); got != 1 {
		t.Fatalf("expected 1 DB GetSessionUser call due to cache hit, got %d", got)
	}

	// Preference/profile update invalidation should force a fresh lookup.
	mgr.InvalidateUserSessions("user-1")
	u3, _ := mgr.AuthenticateRequest(makeReq())
	if u3 == nil || u3.ID != "user-1" {
		t.Fatalf("expected user-1 after invalidation, got %+v", u3)
	}
	if got := st.getCalls.Load(); got != 2 {
		t.Fatalf("expected 2 DB GetSessionUser calls after invalidation, got %d", got)
	}

	// Logout should evict the cache immediately.
	rec := httptest.NewRecorder()
	mgr.Logout(rec, makeReq())
	if got := st.deleteCalls.Load(); got != 1 {
		t.Fatalf("expected 1 DeleteSession call, got %d", got)
	}
	if u4, _ := mgr.AuthenticateRequest(makeReq()); u4 != nil {
		t.Fatalf("expected nil user after logout, got %+v", u4)
	}
}
