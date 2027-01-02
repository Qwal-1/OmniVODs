package auth

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/Qwal-1/omnivods/internal/config"
	"github.com/Qwal-1/omnivods/internal/db"
)

const (
	SessionCookieName      = "omnivods_session"
	OAuthStateCookieName   = "omnivods_oauth_state"
	SessionTTL             = 30 * 24 * time.Hour // since the last visit
	sessionRenewEvery      = 24 * time.Hour
	OAuthStateTTL          = 10 * time.Minute
	sessionCacheTTL        = 45 * time.Second
	sessionCacheMaxEntries = 4096
)

type cachedSession struct {
	user             *User
	expiresAt        time.Time
	sessionExpiresAt time.Time
}

var (
	ErrProviderNotFound = errors.New("oauth provider not enabled")
	ErrInvalidState     = errors.New("invalid or expired oauth state")
)

type User struct {
	ID             string         `json:"id"`
	DisplayName    string         `json:"displayName"`
	AvatarURL      string         `json:"avatarUrl,omitempty"`
	Provider       string         `json:"provider"`
	ProviderUserID string         `json:"-"`
	IsAdmin        bool           `json:"isAdmin"`
	Preferences    map[string]any `json:"preferences,omitempty"`
}

type OAuthState struct {
	State        string `json:"s"`
	CodeVerifier string `json:"v"`
	Provider     string `json:"p"`
	ReturnTo     string `json:"r,omitempty"`
	ExpiresAt    int64  `json:"e"`
}

type Manager struct {
	store           db.Store
	providers       map[string]Provider
	providerOrder   []string
	publicBaseURL   string
	sessionSecret   []byte
	cookieSecure    bool
	adminIdentities map[string]bool
	adminSecret     string
	httpClient      *http.Client

	sessionCacheMu sync.RWMutex
	sessionCache   map[string]cachedSession
	deviceStore    *devicePairingStore
}

func NewManager(store db.Store, cfg config.Config) *Manager {
	client := &http.Client{Timeout: 15 * time.Second}
	m := &Manager{
		store:           store,
		providers:       map[string]Provider{},
		publicBaseURL:   strings.TrimRight(cfg.PublicBaseURL, "/"),
		sessionSecret:   []byte(cfg.SessionSecret),
		cookieSecure:    cfg.CookieSecure,
		adminIdentities: cfg.AdminIdentities,
		adminSecret:     cfg.AdminSecret,
		httpClient:      client,
		sessionCache:    make(map[string]cachedSession),
		deviceStore:     newDevicePairingStore(),
	}

	if cfg.DGG.Enabled() {
		p := NewDGGProvider(cfg.DGG.ClientID, cfg.DGG.ClientSecret, client)
		m.providers[p.Name()] = p
		m.providerOrder = append(m.providerOrder, p.Name())
	}
	if cfg.Discord.Enabled() {
		p := NewDiscordProvider(cfg.Discord.ClientID, cfg.Discord.ClientSecret, client)
		m.providers[p.Name()] = p
		m.providerOrder = append(m.providerOrder, p.Name())
	}
	if cfg.Google.Enabled() {
		p := NewGoogleProvider(cfg.Google.ClientID, cfg.Google.ClientSecret, client)
		m.providers[p.Name()] = p
		m.providerOrder = append(m.providerOrder, p.Name())
	}

	return m
}

// StartCleanup runs hourly cleanup of expired sessions until ctx is canceled.
func (m *Manager) StartCleanup(ctx context.Context) {
	go func() {
		ticker := time.NewTicker(time.Hour)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				m.sweepSessionCache(time.Now())
				if err := m.store.CleanupExpiredSessions(ctx); err != nil {
					slog.Warn("session cleanup failed", "err", err)
				}
			}
		}
	}()
}

func (m *Manager) EnabledProviders() []string {
	if len(m.providerOrder) == 0 {
		return []string{}
	}
	out := make([]string, len(m.providerOrder))
	copy(out, m.providerOrder)
	return out
}

func (m *Manager) RedirectURI(provider string) string {
	return m.publicBaseURL + "/api/auth/callback/" + provider
}

func (m *Manager) IsAdminIdentity(provider, providerUserID string) bool {
	if len(m.adminIdentities) == 0 {
		return false
	}
	key := strings.ToLower(strings.TrimSpace(provider)) + ":" + strings.ToLower(strings.TrimSpace(providerUserID))
	return m.adminIdentities[key]
}

func (m *Manager) CheckAdminBearer(r *http.Request) bool {
	if m.adminSecret == "" {
		return false
	}
	authHeader := strings.TrimSpace(r.Header.Get("Authorization"))
	if !strings.HasPrefix(authHeader, "Bearer ") {
		return false
	}
	token := strings.TrimSpace(strings.TrimPrefix(authHeader, "Bearer "))
	return hmac.Equal([]byte(token), []byte(m.adminSecret))
}

func (m *Manager) BeginLogin(w http.ResponseWriter, r *http.Request, providerName, returnTo string) (string, error) {
	p, ok := m.providers[providerName]
	if !ok {
		return "", ErrProviderNotFound
	}
	// Alphanumeric state (<= 64 chars) to satisfy DGG's strict state requirement as well as Discord/Google.
	state, err := randomAlphanumeric(32)
	if err != nil {
		return "", err
	}
	// URL-safe verifier >= 43 chars (RFC 7636 & DGG OAuth).
	verifier, err := randomAlphanumeric(64)
	if err != nil {
		return "", err
	}

	safeReturn := sanitizeReturnTo(returnTo)
	st := OAuthState{
		State:        state,
		CodeVerifier: verifier,
		Provider:     providerName,
		ReturnTo:     safeReturn,
		ExpiresAt:    time.Now().UTC().Add(OAuthStateTTL).Unix(),
	}

	cookieVal, err := m.signState(st)
	if err != nil {
		return "", err
	}

	http.SetCookie(w, &http.Cookie{
		Name:     OAuthStateCookieName,
		Value:    cookieVal,
		Path:     "/api/auth/",
		MaxAge:   int(OAuthStateTTL.Seconds()),
		HttpOnly: true,
		Secure:   m.cookieSecure,
		SameSite: http.SameSiteLaxMode,
	})

	return p.AuthorizeURL(m.RedirectURI(providerName), state, verifier), nil
}

func (m *Manager) CompleteCallback(w http.ResponseWriter, r *http.Request, providerName, code, returnedState string) (*User, string, error) {
	p, ok := m.providers[providerName]
	if !ok {
		return nil, "", ErrProviderNotFound
	}
	if strings.TrimSpace(code) == "" || strings.TrimSpace(returnedState) == "" {
		return nil, "", ErrInvalidState
	}

	// Always clear the ephemeral state cookie.
	http.SetCookie(w, &http.Cookie{
		Name:     OAuthStateCookieName,
		Value:    "",
		Path:     "/api/auth/",
		MaxAge:   -1,
		HttpOnly: true,
		Secure:   m.cookieSecure,
		SameSite: http.SameSiteLaxMode,
	})

	cookie, err := r.Cookie(OAuthStateCookieName)
	if err != nil {
		return nil, "", ErrInvalidState
	}
	st, err := m.verifyState(cookie.Value)
	if err != nil {
		return nil, "", ErrInvalidState
	}
	if st.Provider != providerName || !hmac.Equal([]byte(st.State), []byte(returnedState)) {
		return nil, "", ErrInvalidState
	}

	accessToken, err := p.Exchange(r.Context(), code, m.RedirectURI(providerName), st.CodeVerifier)
	if err != nil {
		return nil, "", fmt.Errorf("token exchange: %w", err)
	}
	ident, err := p.FetchIdentity(r.Context(), accessToken)
	if err != nil {
		return nil, "", fmt.Errorf("fetch userinfo: %w", err)
	}
	if strings.TrimSpace(ident.ProviderUserID) == "" {
		return nil, "", errors.New("provider returned empty user id")
	}

	dbUser, err := m.store.UpsertOAuthUser(
		r.Context(),
		providerName,
		ident.ProviderUserID,
		ident.Username,
		ident.DisplayName,
		ident.AvatarURL,
	)
	if err != nil {
		return nil, "", fmt.Errorf("upsert user: %w", err)
	}

	if err := m.issueSessionCookie(r.Context(), w, dbUser.ID, providerName, ident.ProviderUserID); err != nil {
		return nil, "", err
	}

	user := &User{
		ID:             dbUser.ID,
		DisplayName:    dbUser.DisplayName,
		AvatarURL:      dbUser.AvatarURL,
		Provider:       providerName,
		ProviderUserID: ident.ProviderUserID,
		IsAdmin:        m.IsAdminIdentity(providerName, ident.ProviderUserID),
	}
	return user, sanitizeReturnTo(st.ReturnTo), nil
}

func (m *Manager) issueSessionCookie(ctx context.Context, w http.ResponseWriter, userID, providerName, providerUserID string) error {
	rawToken, err := randomToken(32)
	if err != nil {
		return err
	}
	expiresAt := time.Now().UTC().Add(SessionTTL)
	if err := m.store.CreateSession(ctx, HashToken(rawToken), userID, providerName, providerUserID, expiresAt); err != nil {
		return fmt.Errorf("create session: %w", err)
	}

	m.setSessionCookie(w, rawToken)
	m.InvalidateUserSessions(userID)
	return nil
}

func (m *Manager) setSessionCookie(w http.ResponseWriter, rawToken string) {
	http.SetCookie(w, &http.Cookie{
		Name:     SessionCookieName,
		Value:    rawToken,
		Path:     "/",
		MaxAge:   int(SessionTTL.Seconds()),
		HttpOnly: true,
		Secure:   m.cookieSecure,
		SameSite: http.SameSiteLaxMode,
	})
}

// RenewSession gives the session of an authenticated request its full time again, at most once a day.
// It sets a cookie, so only call it for responses that are never cached.
func (m *Manager) RenewSession(w http.ResponseWriter, r *http.Request) {
	cookie, err := r.Cookie(SessionCookieName)
	if err != nil {
		return
	}
	tokenHash := HashToken(cookie.Value)
	now := time.Now().UTC()
	m.sessionCacheMu.RLock()
	entry, ok := m.sessionCache[tokenHash]
	m.sessionCacheMu.RUnlock()
	if !ok || entry.sessionExpiresAt.After(now.Add(SessionTTL-sessionRenewEvery)) {
		return
	}
	expiresAt := now.Add(SessionTTL)
	renewed, err := m.store.RenewSession(r.Context(), tokenHash, expiresAt)
	if err != nil {
		slog.Warn("renew session failed", "err", err)
		return
	}
	if !renewed {
		return
	}
	m.sessionCacheMu.Lock()
	// A logout or a changed profile may have removed the entry in the meantime.
	if current, ok := m.sessionCache[tokenHash]; ok {
		current.sessionExpiresAt = expiresAt
		m.sessionCache[tokenHash] = current
	}
	m.sessionCacheMu.Unlock()
	m.setSessionCookie(w, cookie.Value)
}

// AuthenticateRequest returns the signed-in user, or nil for a guest. An error means the session
// could not be checked, so the caller must not treat the request as coming from a guest.
func (m *Manager) AuthenticateRequest(r *http.Request) (*User, error) {
	cookie, err := r.Cookie(SessionCookieName)
	if err != nil || strings.TrimSpace(cookie.Value) == "" {
		return nil, nil
	}
	tokenHash := HashToken(cookie.Value)
	now := time.Now()

	m.sessionCacheMu.RLock()
	entry, ok := m.sessionCache[tokenHash]
	m.sessionCacheMu.RUnlock()
	if ok && now.Before(entry.expiresAt) {
		return entry.user, nil
	}

	su, err := m.store.GetSessionUser(r.Context(), tokenHash)
	if err != nil {
		return nil, fmt.Errorf("look up session: %w", err)
	}
	if su == nil {
		if ok {
			m.sessionCacheMu.Lock()
			delete(m.sessionCache, tokenHash)
			m.sessionCacheMu.Unlock()
		}
		return nil, nil
	}
	user := &User{
		ID:             su.ID,
		DisplayName:    su.DisplayName,
		AvatarURL:      su.AvatarURL,
		Provider:       su.Provider,
		ProviderUserID: su.ProviderUserID,
		IsAdmin:        m.IsAdminIdentity(su.Provider, su.ProviderUserID),
		Preferences:    su.Preferences,
	}
	cacheUntil := now.Add(sessionCacheTTL)
	if !su.ExpiresAt.IsZero() && su.ExpiresAt.Before(cacheUntil) {
		cacheUntil = su.ExpiresAt
	}
	m.sessionCacheMu.Lock()
	if len(m.sessionCache) >= sessionCacheMaxEntries {
		m.sweepSessionCacheLocked(now)
		if len(m.sessionCache) >= sessionCacheMaxEntries {
			// Bound memory even if all entries are still fresh.
			clear(m.sessionCache)
		}
	}
	m.sessionCache[tokenHash] = cachedSession{user: user, expiresAt: cacheUntil, sessionExpiresAt: su.ExpiresAt}
	m.sessionCacheMu.Unlock()
	return user, nil
}

// InvalidateUserSessions evicts all cached sessions belonging to userID so
// preference updates or profile changes take effect immediately.
func (m *Manager) InvalidateUserSessions(userID string) {
	if userID == "" {
		return
	}
	m.sessionCacheMu.Lock()
	for k, v := range m.sessionCache {
		if v.user != nil && v.user.ID == userID {
			delete(m.sessionCache, k)
		}
	}
	m.sessionCacheMu.Unlock()
}

func (m *Manager) sweepSessionCache(now time.Time) {
	m.sessionCacheMu.Lock()
	m.sweepSessionCacheLocked(now)
	m.sessionCacheMu.Unlock()
}

func (m *Manager) sweepSessionCacheLocked(now time.Time) {
	for k, v := range m.sessionCache {
		if !now.Before(v.expiresAt) {
			delete(m.sessionCache, k)
		}
	}
}

func (m *Manager) Logout(w http.ResponseWriter, r *http.Request) {
	if cookie, err := r.Cookie(SessionCookieName); err == nil && strings.TrimSpace(cookie.Value) != "" {
		tokenHash := HashToken(cookie.Value)
		m.sessionCacheMu.Lock()
		delete(m.sessionCache, tokenHash)
		m.sessionCacheMu.Unlock()
		_ = m.store.DeleteSession(r.Context(), tokenHash)
	}
	http.SetCookie(w, &http.Cookie{
		Name:     SessionCookieName,
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		HttpOnly: true,
		Secure:   m.cookieSecure,
		SameSite: http.SameSiteLaxMode,
	})
}

func HashToken(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:])
}

func (m *Manager) signState(st OAuthState) (string, error) {
	payload, err := json.Marshal(st)
	if err != nil {
		return "", err
	}
	encoded := base64.RawURLEncoding.EncodeToString(payload)
	mac := hmac.New(sha256.New, m.sessionSecret)
	mac.Write([]byte(encoded))
	sig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	return encoded + "." + sig, nil
}

func (m *Manager) verifyState(val string) (OAuthState, error) {
	var st OAuthState
	parts := strings.Split(val, ".")
	if len(parts) != 2 {
		return st, ErrInvalidState
	}
	mac := hmac.New(sha256.New, m.sessionSecret)
	mac.Write([]byte(parts[0]))
	expectedSig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	if !hmac.Equal([]byte(parts[1]), []byte(expectedSig)) {
		return st, ErrInvalidState
	}
	raw, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return st, ErrInvalidState
	}
	if err := json.Unmarshal(raw, &st); err != nil {
		return st, ErrInvalidState
	}
	if time.Now().UTC().Unix() > st.ExpiresAt {
		return st, ErrInvalidState
	}
	return st, nil
}

func sanitizeReturnTo(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" || !strings.HasPrefix(raw, "/") || strings.HasPrefix(raw, "//") {
		return "/"
	}
	if strings.ContainsAny(raw, "\\\r\n\t") {
		return "/"
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "" || u.Host != "" || !strings.HasPrefix(u.Path, "/") || strings.HasPrefix(u.Path, "//") {
		return "/"
	}
	return raw
}

func randomToken(numBytes int) (string, error) {
	b := make([]byte, numBytes)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

const alphanumChars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"

func randomAlphanumeric(length int) (string, error) {
	b := make([]byte, length)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	for i := range b {
		b[i] = alphanumChars[int(b[i])%len(alphanumChars)]
	}
	return string(b), nil
}

type userContextKey struct{}

func WithUser(ctx context.Context, u *User) context.Context {
	return context.WithValue(ctx, userContextKey{}, u)
}

func UserFromContext(ctx context.Context) *User {
	u, _ := ctx.Value(userContextKey{}).(*User)
	return u
}
