package auth

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"
)

const (
	DevicePairingTTL      = 5 * time.Minute
	DevicePollIntervalSec = 3
	DeviceMaxPending      = 2048

	// 32 unambiguous uppercase alphanumeric characters (omits 0, O, 1, I).
	deviceUserCodeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
)

var (
	ErrDeviceCodeInvalid = errors.New("invalid or expired pairing code")
	ErrDeviceCodeUsed    = errors.New("pairing code already approved")
)

type DeviceStartResult struct {
	DeviceCode      string `json:"deviceCode"`
	UserCode        string `json:"userCode"`
	VerificationURL string `json:"verificationUrl"`
	ExpiresIn       int    `json:"expiresIn"`
	Interval        int    `json:"interval"`
}

type deviceEntry struct {
	deviceCode string
	userCode   string // normalized (no dash, uppercase)
	expiresAt  time.Time
	approved   bool
	user       *User
}

type devicePairingStore struct {
	mu           sync.Mutex
	byDeviceCode map[string]*deviceEntry
	byUserCode   map[string]*deviceEntry
	nowFn        func() time.Time
}

func newDevicePairingStore() *devicePairingStore {
	return &devicePairingStore{
		byDeviceCode: make(map[string]*deviceEntry),
		byUserCode:   make(map[string]*deviceEntry),
		nowFn:        time.Now,
	}
}

func (s *devicePairingStore) now() time.Time {
	if s.nowFn != nil {
		return s.nowFn()
	}
	return time.Now()
}

func (s *devicePairingStore) sweepLocked(now time.Time) {
	for dc, e := range s.byDeviceCode {
		if !now.Before(e.expiresAt) {
			delete(s.byDeviceCode, dc)
			delete(s.byUserCode, e.userCode)
		}
	}
}

func normalizeUserCode(raw string) string {
	raw = strings.ToUpper(strings.TrimSpace(raw))
	var b strings.Builder
	b.Grow(len(raw))
	for _, r := range raw {
		if (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func formatUserCode(norm string) string {
	if len(norm) == 8 {
		return norm[:4] + "-" + norm[4:]
	}
	return norm
}

func randomUserCode() (string, error) {
	buf := make([]byte, 8)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	out := make([]byte, 8)
	for i, b := range buf {
		out[i] = deviceUserCodeAlphabet[int(b)%len(deviceUserCodeAlphabet)]
	}
	return string(out), nil
}

// StartDevicePairing creates a short-lived in-memory pairing code for TV QR login.
func (m *Manager) StartDevicePairing(baseURL string) (*DeviceStartResult, error) {
	if m.deviceStore == nil {
		m.deviceStore = newDevicePairingStore()
	}

	deviceCode, err := randomToken(32)
	if err != nil {
		return nil, err
	}

	now := m.deviceStore.now()
	m.deviceStore.mu.Lock()
	defer m.deviceStore.mu.Unlock()

	m.deviceStore.sweepLocked(now)
	if len(m.deviceStore.byDeviceCode) >= DeviceMaxPending {
		// Evict oldest expired/stale entries to bound memory.
		clear(m.deviceStore.byDeviceCode)
		clear(m.deviceStore.byUserCode)
	}

	var normUserCode string
	for range 8 {
		candidate, err := randomUserCode()
		if err != nil {
			return nil, err
		}
		if _, exists := m.deviceStore.byUserCode[candidate]; !exists {
			normUserCode = candidate
			break
		}
	}
	if normUserCode == "" {
		return nil, errors.New("failed to allocate unique pairing code")
	}

	entry := &deviceEntry{
		deviceCode: deviceCode,
		userCode:   normUserCode,
		expiresAt:  now.Add(DevicePairingTTL),
	}
	m.deviceStore.byDeviceCode[deviceCode] = entry
	m.deviceStore.byUserCode[normUserCode] = entry

	formatted := formatUserCode(normUserCode)
	base := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	return &DeviceStartResult{
		DeviceCode:      deviceCode,
		UserCode:        formatted,
		VerificationURL: base + "/tv-login?code=" + formatted,
		ExpiresIn:       int(DevicePairingTTL.Seconds()),
		Interval:        DevicePollIntervalSec,
	}, nil
}

// ApproveDevicePairing attaches an authenticated user to a pending TV pairing code.
func (m *Manager) ApproveDevicePairing(userCode string, user *User) error {
	if user == nil || user.ID == "" {
		return errors.New("authentication required")
	}
	if m.deviceStore == nil {
		return ErrDeviceCodeInvalid
	}
	norm := normalizeUserCode(userCode)
	if len(norm) != 8 {
		return ErrDeviceCodeInvalid
	}

	now := m.deviceStore.now()
	m.deviceStore.mu.Lock()
	defer m.deviceStore.mu.Unlock()

	entry, ok := m.deviceStore.byUserCode[norm]
	if !ok || !now.Before(entry.expiresAt) {
		if ok {
			delete(m.deviceStore.byDeviceCode, entry.deviceCode)
			delete(m.deviceStore.byUserCode, entry.userCode)
		}
		return ErrDeviceCodeInvalid
	}
	if entry.approved {
		return ErrDeviceCodeUsed
	}

	userCopy := *user
	entry.approved = true
	entry.user = &userCopy
	return nil
}

// PollDevicePairing checks a TV's deviceCode and, once approved, consumes the code
// and issues a standard HttpOnly omnivods_session cookie on the response.
func (m *Manager) PollDevicePairing(ctx context.Context, w http.ResponseWriter, deviceCode string) (string, *User, error) {
	if m.deviceStore == nil || strings.TrimSpace(deviceCode) == "" {
		return "expired", nil, nil
	}

	now := m.deviceStore.now()
	m.deviceStore.mu.Lock()
	entry, ok := m.deviceStore.byDeviceCode[deviceCode]
	if !ok || !now.Before(entry.expiresAt) {
		if ok {
			delete(m.deviceStore.byDeviceCode, entry.deviceCode)
			delete(m.deviceStore.byUserCode, entry.userCode)
		}
		m.deviceStore.mu.Unlock()
		return "expired", nil, nil
	}
	if !entry.approved || entry.user == nil {
		m.deviceStore.mu.Unlock()
		return "pending", nil, nil
	}

	approvedUser := entry.user
	delete(m.deviceStore.byDeviceCode, entry.deviceCode)
	delete(m.deviceStore.byUserCode, entry.userCode)
	m.deviceStore.mu.Unlock()

	if err := m.issueSessionCookie(ctx, w, approvedUser.ID, approvedUser.Provider, approvedUser.ProviderUserID); err != nil {
		return "", nil, fmt.Errorf("create device session: %w", err)
	}
	return "approved", approvedUser, nil
}
