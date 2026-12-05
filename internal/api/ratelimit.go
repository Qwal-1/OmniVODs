package api

import (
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
	mu            sync.Mutex
	buckets       map[string]*ipBucket
	ratePerSec    float64
	burst         float64
	trustProxy    bool
	lastSweepTime time.Time
}

func NewRateLimiter(requestsPerMinute int, burst int, trustProxy bool) *RateLimiter {
	if requestsPerMinute <= 0 {
		requestsPerMinute = 60
	}
	if burst <= 0 {
		burst = 10
	}
	return &RateLimiter{
		buckets:       map[string]*ipBucket{},
		ratePerSec:    float64(requestsPerMinute) / 60.0,
		burst:         float64(burst),
		trustProxy:    trustProxy,
		lastSweepTime: time.Now(),
	}
}

const maxRateLimitBuckets = 8192

func (rl *RateLimiter) Allow(ip string) (bool, int) {
	now := time.Now()
	rl.mu.Lock()
	defer rl.mu.Unlock()

	if now.Sub(rl.lastSweepTime) > 5*time.Minute {
		for k, b := range rl.buckets {
			if now.Sub(b.lastSeen) > 10*time.Minute {
				delete(rl.buckets, k)
			}
		}
		rl.lastSweepTime = now
	}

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
		ip := clientIP(r, rl.trustProxy)
		ok, retryAfter := rl.Allow(ip)
		if !ok {
			w.Header().Set("Retry-After", strconv.Itoa(retryAfter))
			writeErr(w, http.StatusTooManyRequests, "rate limit exceeded")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func clientIP(r *http.Request, trustProxy bool) string {
	if trustProxy {
		if cf := strings.TrimSpace(r.Header.Get("CF-Connecting-IP")); cf != "" {
			return cf
		}
		if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
			if idx := strings.IndexByte(xff, ','); idx >= 0 {
				xff = strings.TrimSpace(xff[:idx])
			}
			if xff != "" {
				return xff
			}
		}
		if xri := strings.TrimSpace(r.Header.Get("X-Real-IP")); xri != "" {
			return xri
		}
	}
	host, _, err := net.SplitHostPort(strings.TrimSpace(r.RemoteAddr))
	if err == nil && host != "" {
		return host
	}
	return strings.TrimSpace(r.RemoteAddr)
}
