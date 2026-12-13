package api

import (
	"context"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

type ipBucket struct {
	tokens   float64
	lastRef  time.Time
	lastSeen time.Time
}

// RateLimiter implements a lightweight per-IP token bucket with bounded memory.
type RateLimiter struct {
	mu              sync.Mutex
	buckets         map[string]*ipBucket
	ratePerSec      float64
	burst           float64
	trustProxy      bool
	trustCloudflare bool
	lastSweepTime   time.Time
}

func NewRateLimiter(requestsPerMinute int, burst int, trustProxy bool, trustCloudflare ...bool) *RateLimiter {
	if requestsPerMinute <= 0 {
		requestsPerMinute = 60
	}
	if burst <= 0 {
		burst = 10
	}
	cf := len(trustCloudflare) > 0 && trustCloudflare[0]
	return &RateLimiter{
		buckets:         map[string]*ipBucket{},
		ratePerSec:      float64(requestsPerMinute) / 60.0,
		burst:           float64(burst),
		trustProxy:      trustProxy,
		trustCloudflare: cf,
		lastSweepTime:   time.Now(),
	}
}

const maxRateLimitBuckets = 8192

// StartSweeper periodically evicts stale IP buckets on a background ticker
// so Allow() stays O(1) on the request hot path.
func (rl *RateLimiter) StartSweeper(ctx context.Context) {
	if ctx == nil {
		return
	}
	go func() {
		ticker := time.NewTicker(5 * time.Minute)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case now := <-ticker.C:
				rl.Sweep(now)
			}
		}
	}()
}

func (rl *RateLimiter) Sweep(now time.Time) {
	rl.mu.Lock()
	defer rl.mu.Unlock()
	for k, b := range rl.buckets {
		if now.Sub(b.lastSeen) > 10*time.Minute {
			delete(rl.buckets, k)
		}
	}
	rl.lastSweepTime = now
}

func (rl *RateLimiter) Allow(ip string) (bool, int) {
	now := time.Now()
	rl.mu.Lock()
	defer rl.mu.Unlock()

	b, ok := rl.buckets[ip]
	if !ok {
		// Enforce cap in O(1) without rescanning the full map on every request.
		if len(rl.buckets) >= maxRateLimitBuckets {
			for k := range rl.buckets {
				delete(rl.buckets, k)
				break
			}
		}
		b = &ipBucket{
			tokens:   rl.burst,
			lastRef:  now,
			lastSeen: now,
		}
		rl.buckets[ip] = b
	}

	elapsed := now.Sub(b.lastRef).Seconds()
	if elapsed > 0 {
		b.tokens += elapsed * rl.ratePerSec
		if b.tokens > rl.burst {
			b.tokens = rl.burst
		}
		b.lastRef = now
	}
	b.lastSeen = now

	if b.tokens >= 1.0 {
		b.tokens -= 1.0
		return true, 0
	}

	retryAfter := int((1.0-b.tokens)/rl.ratePerSec) + 1
	if retryAfter < 1 {
		retryAfter = 1
	}
	return false, retryAfter
}

func (rl *RateLimiter) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ip := clientIPWithCloudflare(r, rl.trustProxy, rl.trustCloudflare)
		ok, retryAfter := rl.Allow(ip)
		if !ok {
			w.Header().Set("Retry-After", strconv.Itoa(retryAfter))
			writeErr(w, http.StatusTooManyRequests, "rate limit exceeded")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func parseValidIP(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	if host, _, err := net.SplitHostPort(raw); err == nil {
		raw = host
	}
	ip := net.ParseIP(raw)
	if ip == nil {
		return ""
	}
	return ip.String()
}

func clientIP(r *http.Request, trustProxy bool) string {
	return clientIPWithCloudflare(r, trustProxy, false)
}

func clientIPWithCloudflare(r *http.Request, trustProxy bool, trustCloudflare bool) string {
	if trustCloudflare {
		if cf := parseValidIP(r.Header.Get("CF-Connecting-IP")); cf != "" {
			return cf
		}
	}
	if trustProxy {
		if xri := parseValidIP(r.Header.Get("X-Real-IP")); xri != "" {
			return xri
		}
		if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
			// Parse from right to left so client-prepended spoofed IPs are ignored.
			parts := strings.Split(xff, ",")
			var fallback string
			for i := len(parts) - 1; i >= 0; i-- {
				candidate := parseValidIP(parts[i])
				if candidate == "" {
					continue
				}
				if fallback == "" {
					fallback = candidate
				}
				ip := net.ParseIP(candidate)
				if ip != nil && !ip.IsPrivate() && !ip.IsLoopback() && !ip.IsLinkLocalUnicast() {
					return candidate
				}
			}
			if fallback != "" {
				return fallback
			}
		}
	}
	if host := parseValidIP(r.RemoteAddr); host != "" {
		return host
	}
	return strings.TrimSpace(r.RemoteAddr)
}
