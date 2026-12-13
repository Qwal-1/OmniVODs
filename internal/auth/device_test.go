package auth

import (
	"context"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Qwal-1/omnivods/internal/config"
	"github.com/Qwal-1/omnivods/internal/db"
)

type stubDeviceSessionStore struct {
	db.Store
	created atomic.Int32
	lastUID string
}

func (s *stubDeviceSessionStore) CreateSession(_ context.Context, _ string, userID, _, _ string, _ time.Time) error {
	s.created.Add(1)
	s.lastUID = userID
	return nil
}

func TestDevicePairingLifecycle(t *testing.T) {
	st := &stubDeviceSessionStore{}
	mgr := NewManager(st, config.Config{
		PublicBaseURL: "https://omnivods.com",
		SessionSecret: "test-secret-0123456789",
		CookieSecure:  true,
	})

	now := time.Date(2026, 12, 13, 12, 0, 0, 0, time.UTC)
	mgr.deviceStore.nowFn = func() time.Time { return now }

	res, err := mgr.StartDevicePairing("https://omnivods.com")
	if err != nil {
		t.Fatalf("StartDevicePairing failed: %v", err)
	}
	if len(res.UserCode) != 9 || res.UserCode[4] != '-' {
		t.Fatalf("expected XXXX-XXXX userCode, got %q", res.UserCode)
	}
	if !strings.HasPrefix(res.VerificationURL, "https://omnivods.com/tv-login?code=") {
		t.Fatalf("unexpected verificationUrl: %q", res.VerificationURL)
	}

	// Poll before approval -> pending
	rec := httptest.NewRecorder()
	status, user, err := mgr.PollDevicePairing(context.Background(), rec, res.DeviceCode)
	if err != nil || status != "pending" || user != nil {
		t.Fatalf("expected pending, got status=%q user=%+v err=%v", status, user, err)
	}

	// Approve with lowercase / no-dash code
	approver := &User{
		ID:             "u-42",
		DisplayName:    "Qwal",
		Provider:       "google",
		ProviderUserID: "g-999",
	}
	rawCode := strings.ToLower(strings.ReplaceAll(res.UserCode, "-", ""))
	if err := mgr.ApproveDevicePairing(rawCode, approver); err != nil {
		t.Fatalf("ApproveDevicePairing failed: %v", err)
	}

	// Double approval rejected
	if err := mgr.ApproveDevicePairing(res.UserCode, approver); err != ErrDeviceCodeUsed {
		t.Fatalf("expected ErrDeviceCodeUsed on second approve, got %v", err)
	}

	// Poll after approval -> approved + HttpOnly cookie + session created
	rec = httptest.NewRecorder()
	status, user, err = mgr.PollDevicePairing(context.Background(), rec, res.DeviceCode)
	if err != nil || status != "approved" || user == nil || user.ID != "u-42" {
		t.Fatalf("expected approved for u-42, got status=%q user=%+v err=%v", status, user, err)
	}
	if st.created.Load() != 1 || st.lastUID != "u-42" {
		t.Fatalf("expected 1 session created for u-42, got count=%d uid=%q", st.created.Load(), st.lastUID)
	}
	cookies := rec.Result().Cookies()
	if len(cookies) != 1 || cookies[0].Name != SessionCookieName || !cookies[0].HttpOnly || !cookies[0].Secure {
		t.Fatalf("expected HttpOnly Secure %s cookie, got %+v", SessionCookieName, cookies)
	}

	// Second poll after consumption -> expired (single-use)
	rec = httptest.NewRecorder()
	status, _, err = mgr.PollDevicePairing(context.Background(), rec, res.DeviceCode)
	if err != nil || status != "expired" {
		t.Fatalf("expected expired after single-use claim, got status=%q err=%v", status, err)
	}
}

func TestDevicePairingExpiry(t *testing.T) {
	st := &stubDeviceSessionStore{}
	mgr := NewManager(st, config.Config{SessionSecret: "test-secret-0123456789"})

	now := time.Date(2026, 12, 13, 12, 0, 0, 0, time.UTC)
	mgr.deviceStore.nowFn = func() time.Time { return now }

	res, err := mgr.StartDevicePairing("https://omnivods.com")
	if err != nil {
		t.Fatalf("StartDevicePairing failed: %v", err)
	}

	// Advance clock past TTL
	now = now.Add(DevicePairingTTL + time.Second)

	if err := mgr.ApproveDevicePairing(res.UserCode, &User{ID: "u-1"}); err != ErrDeviceCodeInvalid {
		t.Fatalf("expected ErrDeviceCodeInvalid after expiry, got %v", err)
	}
	rec := httptest.NewRecorder()
	status, _, err := mgr.PollDevicePairing(context.Background(), rec, res.DeviceCode)
	if err != nil || status != "expired" {
		t.Fatalf("expected expired after TTL, got status=%q err=%v", status, err)
	}
}
