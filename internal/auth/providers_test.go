package auth

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
	"time"

	"github.com/Qwal-1/omnivods/internal/config"
)

func TestDGGCodeChallenge(t *testing.T) {
	// Verify deterministic output matches base64(sha256_hex(verifier + sha256_hex(secret))).
	got := DGGCodeChallenge("test_verifier_123456789012345678901234567890123", "my_secret")
	if got == "" {
		t.Fatal("expected non-empty DGG code_challenge")
	}
	got2 := DGGCodeChallenge("test_verifier_123456789012345678901234567890123", "my_secret")
	if got != got2 {
		t.Fatalf("expected deterministic challenge, got %q vs %q", got, got2)
	}
	diff := DGGCodeChallenge("test_verifier_123456789012345678901234567890123", "other_secret")
	if got == diff {
		t.Fatal("expected different secret to produce different challenge")
	}
}

func TestStateCookieSigning(t *testing.T) {
	m := NewManager(nil, config.Config{
		PublicBaseURL: "https://omnivods.example.com",
		SessionSecret: "super-secret-signing-key-12345",
	})

	st := OAuthState{
		State:        "abc123",
		CodeVerifier: "verifier123",
		Provider:     "dgg",
		ReturnTo:     "/watch/yt:abc",
		ExpiresAt:    time.Now().UTC().Add(5 * time.Minute).Unix(),
	}
	signed, err := m.signState(st)
	if err != nil {
		t.Fatalf("signState: %v", err)
	}
	parsed, err := m.verifyState(signed)
	if err != nil {
		t.Fatalf("verifyState: %v", err)
	}
	if parsed.State != st.State || parsed.Provider != "dgg" || parsed.ReturnTo != "/watch/yt:abc" {
		t.Fatalf("unexpected parsed state: %+v", parsed)
	}

	// Tampered signature must fail.
	if _, err := m.verifyState(signed + "tamper"); err == nil {
		t.Fatal("expected tampered state to fail verification")
	}

	// Expired state must fail.
	st.ExpiresAt = time.Now().UTC().Add(-1 * time.Minute).Unix()
	expired, _ := m.signState(st)
	if _, err := m.verifyState(expired); err == nil {
		t.Fatal("expected expired state to fail verification")
	}
}

func TestDGGProviderMockFlow(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/oauth/token":
			if r.Method != http.MethodGet {
				t.Errorf("expected GET /oauth/token, got %s", r.Method)
			}
			if r.URL.Query().Get("grant_type") != "authorization_code" || r.URL.Query().Get("code") != "code123" {
				http.Error(w, "bad params", http.StatusBadRequest)
				return
			}
			_, _ = w.Write([]byte(`{"access_token":"dgg_tok_abc","token_type":"bearer"}`))
		case "/api/userinfo":
			if r.URL.Query().Get("token") != "dgg_tok_abc" {
				http.Error(w, "bad token", http.StatusUnauthorized)
				return
			}
			_, _ = w.Write([]byte(`{"userId":42,"username":"DestinyFan","nick":"DestinyFan"}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	p := NewDGGProvider("cid", "csec", srv.Client())
	p.baseURL = srv.URL

	authURL := p.AuthorizeURL("https://app.test/api/auth/callback/dgg", "state123", "verifier123456789012345678901234567890123456")
	u, err := url.Parse(authURL)
	if err != nil {
		t.Fatalf("parse auth url: %v", err)
	}
	if u.Query().Get("code_challenge") == "" || u.Query().Get("state") != "state123" {
		t.Fatalf("unexpected authorize url: %s", authURL)
	}

	tok, err := p.Exchange(context.Background(), "code123", "https://app.test/api/auth/callback/dgg", "verifier123456789012345678901234567890123456")
	if err != nil || tok != "dgg_tok_abc" {
		t.Fatalf("exchange failed: tok=%q err=%v", tok, err)
	}

	ident, err := p.FetchIdentity(context.Background(), tok)
	if err != nil {
		t.Fatalf("fetch identity: %v", err)
	}
	if ident.ProviderUserID != "42" || ident.DisplayName != "DestinyFan" {
		t.Fatalf("unexpected identity: %+v", ident)
	}
}
