package api

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/Qwal-1/omnivods/internal/auth"
	"github.com/Qwal-1/omnivods/internal/chat"
	"github.com/Qwal-1/omnivods/internal/config"
	"github.com/Qwal-1/omnivods/internal/db"
)

func TestVisitsRenewTheSession(t *testing.T) {
	store := newMemStore()
	authMgr := auth.NewManager(store, config.Config{SessionSecret: "test-session-secret-0123456789"})
	r := NewRouter(store, chat.NewService(store, fakeProvider{}), chat.NewAssetsCache(), nil, authMgr, nil, RouterOptions{DisableRateLimit: true})
	_ = store.UpsertVODWithChapters(context.Background(), db.VOD{ID: "yt:6EnQdrG6-So", Source: "youtube", ExternalID: "6EnQdrG6-So", Title: "Test VOD"}, nil)

	visit := func(method, path, body, token string) (*http.Cookie, string) {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.AddCookie(&http.Cookie{Name: auth.SessionCookieName, Value: token})
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		for _, c := range rec.Result().Cookies() {
			if c.Name == auth.SessionCookieName {
				return c, rec.Body.String()
			}
		}
		return nil, rec.Body.String()
	}
	left := func(token string) time.Duration {
		return time.Until(store.sessions[auth.HashToken(token)].ExpiresAt)
	}
	const me, progress = "/api/auth/me", "/api/vods/yt%3A6EnQdrG6-So/progress"

	for _, tc := range []struct{ name, method, path, body string }{
		{"page load", http.MethodGet, me, ""},
		{"saved progress", http.MethodPatch, progress, `{"watchedSec":60}`},
	} {
		token := "tok-" + tc.name[:4]
		seedSession(store, token, "user-"+tc.name[:4], "Alice", "dgg", "1")
		cookie, _ := visit(tc.method, tc.path, tc.body, token)
		if cookie == nil || cookie.Value != token || cookie.MaxAge != int(auth.SessionTTL.Seconds()) || !cookie.HttpOnly {
			t.Fatalf("%s: cookie = %+v", tc.name, cookie)
		}
		if left(token) < auth.SessionTTL-time.Minute {
			t.Fatalf("%s: %v left", tc.name, left(token))
		}
		if cookie, _ := visit(tc.method, tc.path, tc.body, token); cookie != nil {
			t.Fatalf("%s: renewed twice in a day", tc.name)
		}
	}

	// These answers may be cached, so they must never carry someone's cookie.
	seedSession(store, "tok-list", "user-list", "Bob", "dgg", "2")
	if cookie, _ := visit(http.MethodGet, "/api/vods", "", "tok-list"); cookie != nil {
		t.Fatal("the library set a session cookie")
	}

	// A session that is over stays over.
	seedSession(store, "tok-over", "user-over", "Carol", "dgg", "3")
	over := store.sessions[auth.HashToken("tok-over")]
	over.ExpiresAt = time.Now().Add(-time.Minute)
	store.sessions[auth.HashToken("tok-over")] = over
	if cookie, body := visit(http.MethodGet, me, "", "tok-over"); cookie != nil || !strings.Contains(body, `"user":null`) {
		t.Fatalf("expired session: cookie %+v, %s", cookie, body)
	}
}
