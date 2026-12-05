package auth

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
)

type Identity struct {
	ProviderUserID string
	Username       string
	DisplayName    string
	AvatarURL      string
}

type Provider interface {
	Name() string
	AuthorizeURL(redirectURI, state, codeVerifier string) string
	Exchange(ctx context.Context, code, redirectURI, codeVerifier string) (string, error)
	FetchIdentity(ctx context.Context, accessToken string) (Identity, error)
}

func pkceS256(verifier string) string {
	sum := sha256.Sum256([]byte(verifier))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}

func sha256Hex(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])
}

// DGGCodeChallenge computes Destiny.gg's custom OAuth code_challenge:
// base64_encode(hash("sha256", code_verifier + hash("sha256", CLIENT_SECRET)))
func DGGCodeChallenge(codeVerifier, clientSecret string) string {
	secretHash := sha256Hex(clientSecret)
	combinedHash := sha256Hex(codeVerifier + secretHash)
	return base64.StdEncoding.EncodeToString([]byte(combinedHash))
}

// --- Destiny.gg (DGG) OAuth ---

type DGGProvider struct {
	clientID     string
	clientSecret string
	httpClient   *http.Client
	baseURL      string
}

func NewDGGProvider(clientID, clientSecret string, client *http.Client) *DGGProvider {
	return &DGGProvider{
		clientID:     clientID,
		clientSecret: clientSecret,
		httpClient:   client,
		baseURL:      "https://www.destiny.gg",
	}
}

func (p *DGGProvider) Name() string { return "dgg" }

func (p *DGGProvider) AuthorizeURL(redirectURI, state, codeVerifier string) string {
	q := url.Values{
		"response_type":  {"code"},
		"client_id":      {p.clientID},
		"redirect_uri":   {redirectURI},
		"state":          {state},
		"code_challenge": {DGGCodeChallenge(codeVerifier, p.clientSecret)},
	}
	return p.baseURL + "/oauth/authorize?" + q.Encode()
}

func (p *DGGProvider) Exchange(ctx context.Context, code, redirectURI, codeVerifier string) (string, error) {
	q := url.Values{
		"grant_type":    {"authorization_code"},
		"code":          {code},
		"client_id":     {p.clientID},
		"redirect_uri":  {redirectURI},
		"code_verifier": {codeVerifier},
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, p.baseURL+"/oauth/token?"+q.Encode(), nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Accept", "application/json")
	return parseTokenResponse(p.httpClient, req)
}

func (p *DGGProvider) FetchIdentity(ctx context.Context, accessToken string) (Identity, error) {
	endpoint := p.baseURL + "/api/userinfo?token=" + url.QueryEscape(accessToken)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return Identity{}, err
	}
	req.Header.Set("Accept", "application/json")
	resp, err := p.httpClient.Do(req)
	if err != nil {
		return Identity{}, err
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return Identity{}, err
	}
	if resp.StatusCode != http.StatusOK {
		return Identity{}, fmt.Errorf("dgg userinfo status %d", resp.StatusCode)
	}

	var raw struct {
		UserID   json.RawMessage `json:"userId"`
		ID       json.RawMessage `json:"id"`
		Username string          `json:"username"`
		Nick     string          `json:"nick"`
	}
	if err := json.Unmarshal(body, &raw); err != nil {
		return Identity{}, fmt.Errorf("decode dgg userinfo: %w", err)
	}

	uid := parseFlexibleID(raw.UserID)
	if uid == "" {
		uid = parseFlexibleID(raw.ID)
	}
	name := strings.TrimSpace(raw.Nick)
	if name == "" {
		name = strings.TrimSpace(raw.Username)
	}
	if uid == "" && name != "" {
		uid = strings.ToLower(name)
	}

	return Identity{
		ProviderUserID: uid,
		Username:       name,
		DisplayName:    name,
	}, nil
}

func parseFlexibleID(raw json.RawMessage) string {
	s := strings.TrimSpace(string(raw))
	if s == "" || s == "null" {
		return ""
	}
	return strings.Trim(s, `"`)
}

// --- Discord OAuth ---

type DiscordProvider struct {
	clientID     string
	clientSecret string
	httpClient   *http.Client
	baseURL      string
}

func NewDiscordProvider(clientID, clientSecret string, client *http.Client) *DiscordProvider {
	return &DiscordProvider{
		clientID:     clientID,
		clientSecret: clientSecret,
		httpClient:   client,
		baseURL:      "https://discord.com",
	}
}

func (p *DiscordProvider) Name() string { return "discord" }

func (p *DiscordProvider) AuthorizeURL(redirectURI, state, codeVerifier string) string {
	q := url.Values{
		"response_type":         {"code"},
		"client_id":             {p.clientID},
		"redirect_uri":          {redirectURI},
		"scope":                 {"identify"},
		"state":                 {state},
		"code_challenge":        {pkceS256(codeVerifier)},
		"code_challenge_method": {"S256"},
	}
	return p.baseURL + "/oauth2/authorize?" + q.Encode()
}

func (p *DiscordProvider) Exchange(ctx context.Context, code, redirectURI, codeVerifier string) (string, error) {
	form := url.Values{
		"grant_type":    {"authorization_code"},
		"code":          {code},
		"client_id":     {p.clientID},
		"client_secret": {p.clientSecret},
		"redirect_uri":  {redirectURI},
		"code_verifier": {codeVerifier},
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, p.baseURL+"/api/oauth2/token", strings.NewReader(form.Encode()))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Accept", "application/json")
	return parseTokenResponse(p.httpClient, req)
}

func (p *DiscordProvider) FetchIdentity(ctx context.Context, accessToken string) (Identity, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, p.baseURL+"/api/users/@me", nil)
	if err != nil {
		return Identity{}, err
	}
	req.Header.Set("Authorization", "Bearer "+accessToken)
	req.Header.Set("Accept", "application/json")

	resp, err := p.httpClient.Do(req)
	if err != nil {
		return Identity{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return Identity{}, fmt.Errorf("discord userinfo status %d", resp.StatusCode)
	}

	var raw struct {
		ID         string `json:"id"`
		Username   string `json:"username"`
		GlobalName string `json:"global_name"`
		Avatar     string `json:"avatar"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&raw); err != nil {
		return Identity{}, err
	}

	display := strings.TrimSpace(raw.GlobalName)
	if display == "" {
		display = strings.TrimSpace(raw.Username)
	}
	avatarURL := ""
	if raw.ID != "" && raw.Avatar != "" {
		avatarURL = fmt.Sprintf("https://cdn.discordapp.com/avatars/%s/%s.png?size=64", url.PathEscape(raw.ID), url.PathEscape(raw.Avatar))
	}

	return Identity{
		ProviderUserID: raw.ID,
		Username:       raw.Username,
		DisplayName:    display,
		AvatarURL:      avatarURL,
	}, nil
}

// --- Google OAuth ---

type GoogleProvider struct {
	clientID     string
	clientSecret string
	httpClient   *http.Client
	authBaseURL  string
	tokenURL     string
	userInfoURL  string
}

func NewGoogleProvider(clientID, clientSecret string, client *http.Client) *GoogleProvider {
	return &GoogleProvider{
		clientID:     clientID,
		clientSecret: clientSecret,
		httpClient:   client,
		authBaseURL:  "https://accounts.google.com/o/oauth2/v2/auth",
		tokenURL:     "https://oauth2.googleapis.com/token",
		userInfoURL:  "https://openidconnect.googleapis.com/v1/userinfo",
	}
}

func (p *GoogleProvider) Name() string { return "google" }

func (p *GoogleProvider) AuthorizeURL(redirectURI, state, codeVerifier string) string {
	q := url.Values{
		"response_type":         {"code"},
		"client_id":             {p.clientID},
		"redirect_uri":          {redirectURI},
		"scope":                 {"openid profile"},
		"state":                 {state},
		"code_challenge":        {pkceS256(codeVerifier)},
		"code_challenge_method": {"S256"},
	}
	return p.authBaseURL + "?" + q.Encode()
}

func (p *GoogleProvider) Exchange(ctx context.Context, code, redirectURI, codeVerifier string) (string, error) {
	form := url.Values{
		"grant_type":    {"authorization_code"},
		"code":          {code},
		"client_id":     {p.clientID},
		"client_secret": {p.clientSecret},
		"redirect_uri":  {redirectURI},
		"code_verifier": {codeVerifier},
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, p.tokenURL, strings.NewReader(form.Encode()))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Accept", "application/json")
	return parseTokenResponse(p.httpClient, req)
}

func (p *GoogleProvider) FetchIdentity(ctx context.Context, accessToken string) (Identity, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, p.userInfoURL, nil)
	if err != nil {
		return Identity{}, err
	}
	req.Header.Set("Authorization", "Bearer "+accessToken)
	req.Header.Set("Accept", "application/json")

	resp, err := p.httpClient.Do(req)
	if err != nil {
		return Identity{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return Identity{}, fmt.Errorf("google userinfo status %d", resp.StatusCode)
	}

	var raw struct {
		Sub     string `json:"sub"`
		Name    string `json:"name"`
		Picture string `json:"picture"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&raw); err != nil {
		return Identity{}, err
	}

	return Identity{
		ProviderUserID: raw.Sub,
		Username:       raw.Name,
		DisplayName:    raw.Name,
		AvatarURL:      raw.Picture,
	}, nil
}

func parseTokenResponse(client *http.Client, req *http.Request) (string, error) {
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return "", err
	}
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("oauth token status %d", resp.StatusCode)
	}

	var tok struct {
		AccessToken string `json:"access_token"`
		Error       string `json:"error"`
	}
	if err := json.Unmarshal(body, &tok); err != nil {
		return "", fmt.Errorf("decode token response: %w", err)
	}
	if tok.AccessToken == "" {
		if tok.Error != "" {
			return "", fmt.Errorf("oauth error: %s", tok.Error)
		}
		return "", fmt.Errorf("oauth token response missing access_token")
	}
	return tok.AccessToken, nil
}
