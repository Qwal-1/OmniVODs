package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/Qwal-1/omnivods/internal/auth"
	"github.com/Qwal-1/omnivods/internal/chat"
	"github.com/Qwal-1/omnivods/internal/config"
)

// Page loads and a TV waiting for sign-in must not use up the sign-in allowance of other
// devices behind the same IP.
func TestSessionChecksAndDevicePollsDoNotBlockSignIn(t *testing.T) {
	store := newMemStore()
	authMgr := auth.NewManager(store, config.Config{SessionSecret: "test-session-secret-0123456789"})
	r := NewRouter(store, chat.NewService(store, fakeProvider{}), chat.NewAssetsCache(), nil, authMgr, nil, RouterOptions{})
	do := func(method, path, body string) int {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		return rec.Code
	}

	for i := 0; i < 20; i++ {
		if code := do(http.MethodGet, "/api/auth/me", ""); code != http.StatusOK {
			t.Fatalf("/auth/me request %d: got %d", i+1, code)
		}
	}
	for i := 0; i < 8; i++ {
		if code := do(http.MethodPost, "/api/auth/device/poll", `{"deviceCode":"x"}`); code != http.StatusOK {
			t.Fatalf("device poll %d: got %d", i+1, code)
		}
	}
	if code := do(http.MethodPost, "/api/auth/device/start", ""); code != http.StatusOK {
		t.Fatalf("device start after polling: got %d", code)
	}

	// Guessing pairing codes stays tightly limited.
	last := 0
	for i := 0; i < 6; i++ {
		last = do(http.MethodPost, "/api/auth/device/approve", `{"userCode":"AAAA"}`)
	}
	if last != http.StatusTooManyRequests {
		t.Fatalf("repeated approve: got %d, want 429", last)
	}
}
