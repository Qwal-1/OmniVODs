package chat

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/Qwal-1/omnivods/internal/db"
)

type offsetHint struct {
	offset      int
	timestampMs int64
}

type PolecatProvider struct {
	baseURL          string
	httpClient       *http.Client
	rateMu           sync.Mutex
	lastReq          time.Time
	minGap           time.Duration
	rateLimitedUntil time.Time

	hintMu   sync.RWMutex
	dayHints map[string][]offsetHint
}

type polecatMsg struct {
	ID     int64  `json:"id"`
	Date   int64  `json:"date"`
	Nick   string `json:"nick"`
	Flairs string `json:"flairs"`
	Text   string `json:"text"`
}

func NewPolecatProvider(baseURL string, client *http.Client) *PolecatProvider {
	if baseURL == "" {
		baseURL = "https://polecat.me/api"
	}
	if client == nil {
		client = &http.Client{Timeout: 20 * time.Second}
	}
	return &PolecatProvider{
		baseURL:    strings.TrimRight(baseURL, "/"),
		httpClient: client,
		minGap:     120 * time.Millisecond,
		dayHints:   make(map[string][]offsetHint),
	}
}

func (p *PolecatProvider) Name() string {
	return "polecat"
}

func (p *PolecatProvider) FetchRange(ctx context.Context, startMs, endMs int64) ([]db.ChatMessage, error) {
	if endMs < startMs {
		return nil, nil
	}

	// Iterate over each UTC calendar day overlapped by [startMs, endMs].
	startDay := time.UnixMilli(startMs).UTC().Truncate(24 * time.Hour)
	endDay := time.UnixMilli(endMs).UTC().Truncate(24 * time.Hour)

	var all []db.ChatMessage
	for day := startDay; !day.After(endDay); day = day.Add(24 * time.Hour) {
		dayStr := day.Format("2006-01-02")
		dayMsgs, err := p.fetchDayRange(ctx, dayStr, startMs, endMs)
		if err != nil {
			return nil, err
		}
		all = append(all, dayMsgs...)
	}
	return all, nil
}

func (p *PolecatProvider) recordHint(dayStr string, offset int, tsMs int64) {
	p.hintMu.Lock()
	defer p.hintMu.Unlock()
	if _, exists := p.dayHints[dayStr]; !exists && len(p.dayHints) >= 64 {
		// Evict oldest calendar days to keep memory bounded across arbitrary date queries.
		days := make([]string, 0, len(p.dayHints))
		for k := range p.dayHints {
			days = append(days, k)
		}
		sort.Strings(days)
		for _, k := range days[:len(days)/2] {
			delete(p.dayHints, k)
		}
	}
	hints := p.dayHints[dayStr]
	for i := range hints {
		if hints[i].offset == offset {
			hints[i].timestampMs = tsMs
			return
		}
	}
	if len(hints) >= 256 {
		// Keep memory bounded per day.
		hints = hints[len(hints)/2:]
	}
	p.dayHints[dayStr] = append(hints, offsetHint{offset: offset, timestampMs: tsMs})
}

func (p *PolecatProvider) lookupBracket(dayStr string, startMs int64) (lo int, loTs int64, hi int, hasLo bool, hasHi bool) {
	p.hintMu.RLock()
	defer p.hintMu.RUnlock()
	for _, h := range p.dayHints[dayStr] {
		if h.timestampMs <= startMs {
			if !hasLo || h.offset > lo {
				lo = h.offset
				loTs = h.timestampMs
				hasLo = true
			}
		}
		if h.timestampMs >= startMs {
			if !hasHi || h.offset < hi {
				hi = h.offset
				hasHi = true
			}
		}
	}
	return lo, loTs, hi, hasLo, hasHi
}

func (p *PolecatProvider) fetchDayRange(ctx context.Context, dayStr string, startMs, endMs int64) ([]db.ChatMessage, error) {
	const pageSize = 1000
	const sequentialGapMs = int64(30 * time.Minute / time.Millisecond)

	lo, loTs, hi, hasLo, hasHi := p.lookupBracket(dayStr, startMs)
	startOffset := 0

	if hasLo && ((hasHi && hi-lo <= pageSize) || (!hasHi && startMs-loTs <= sequentialGapMs)) {
		// Sequential continuation or tight cached bracket: skip binary search probes!
		startOffset = lo
	} else {
		if !hasLo {
			first, err := p.fetchPage(ctx, dayStr, 1, 0)
			if err != nil {
				return nil, err
			}
			if len(first) == 0 || first[0].Date > endMs {
				return nil, nil
			}
			lo = 0
			if first[0].Date >= startMs {
				hasHi = true
				hi = 0
			}
		}

		if !hasHi {
			step := pageSize
			if lo > 0 {
				hi = lo + step
			} else {
				hi = step
			}
			for hi <= 250000 {
				probe, err := p.fetchPage(ctx, dayStr, 1, hi)
				if err != nil {
					return nil, err
				}
				if len(probe) == 0 || probe[0].Date >= startMs {
					break
				}
				lo = hi
				step *= 2
				hi = lo + step
			}
		}

		for hi-lo > pageSize {
			mid := lo + (hi-lo)/2
			probe, err := p.fetchPage(ctx, dayStr, 1, mid)
			if err != nil {
				return nil, err
			}
			if len(probe) == 0 || probe[0].Date >= startMs {
				hi = mid
			} else {
				lo = mid
			}
		}
		startOffset = lo
	}

	var out []db.ChatMessage
	offset := startOffset
	for page := 0; page < 150; page++ {
		msgs, err := p.fetchPage(ctx, dayStr, pageSize, offset)
		if err != nil {
			return nil, err
		}
		if len(msgs) == 0 {
			break
		}
		pastEnd := false
		for _, m := range msgs {
			if m.Date < startMs {
				continue
			}
			if m.Date > endMs {
				pastEnd = true
				break
			}
			out = append(out, db.ChatMessage{
				ID:          m.ID,
				TimestampMs: m.Date,
				Nick:        m.Nick,
				Flairs:      m.Flairs,
				Text:        m.Text,
				Provider:    p.Name(),
			})
		}
		if pastEnd || len(msgs) < pageSize {
			break
		}
		offset += len(msgs)
	}
	return out, nil
}

func (p *PolecatProvider) fetchPage(ctx context.Context, dayStr string, size, offset int) ([]polecatMsg, error) {
	if err := p.checkCooldown(); err != nil {
		return nil, err
	}
	p.waitRateLimit(ctx)

	u, err := url.Parse(p.baseURL + "/daylogs")
	if err != nil {
		return nil, err
	}
	q := u.Query()
	q.Set("date", dayStr)
	q.Set("size", strconv.Itoa(size))
	q.Set("offset", strconv.Itoa(offset))
	u.RawQuery = q.Encode()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "omnivods/1.0")
	req.Header.Set("Accept", "application/json")

	resp, err := p.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("polecat request: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotFound {
		if offset == 0 {
			return nil, errMissingDay
		}
		return nil, nil
	}
	if resp.StatusCode == http.StatusTooManyRequests {
		waitSec := 30
		if ra := strings.TrimSpace(resp.Header.Get("Retry-After")); ra != "" {
			if n, err := strconv.Atoi(ra); err == nil && n > 0 && n <= 900 {
				waitSec = n
			}
		}
		p.setCooldown(time.Duration(waitSec) * time.Second)
		return nil, fmt.Errorf("polecat rate limited (429), cooling down for %ds", waitSec)
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("polecat returned status %d", resp.StatusCode)
	}

	var msgs []polecatMsg
	if err := json.NewDecoder(resp.Body).Decode(&msgs); err != nil {
		return nil, fmt.Errorf("decode polecat response: %w", err)
	}
	if len(msgs) > 0 {
		p.recordHint(dayStr, offset, msgs[0].Date)
		if len(msgs) > 1 {
			p.recordHint(dayStr, offset+len(msgs)-1, msgs[len(msgs)-1].Date)
		}
	}
	return msgs, nil
}

// SearchUserMessages queries Polecat's /api/stalksearch/:username/:keyword endpoint,
// paging backwards from newest (up to 3 pages of 100) and filtering to [startMs, endMs]
// when bounds are non-zero.
func (p *PolecatProvider) SearchUserMessages(ctx context.Context, nick, query string, startMs, endMs, aroundMs int64, limit int) ([]db.ChatMessage, error) {
	nick = strings.TrimSpace(nick)
	query = strings.TrimSpace(query)
	if nick == "" || len(query) < 2 {
		return nil, nil
	}
	if limit <= 0 || limit > 50 {
		limit = 20
	}

	const (
		pageSize = 100
		maxPages = 3
	)

	var matches []db.ChatMessage
	seenIDs := make(map[int64]struct{})

	for pageIdx := 0; pageIdx < maxPages; pageIdx++ {
		page, err := p.fetchStalkSearchPage(ctx, nick, query, pageSize, pageIdx*pageSize)
		if err != nil {
			if len(matches) > 0 {
				break
			}
			return nil, err
		}
		if len(page) == 0 {
			break
		}

		// Polecat returns each page sorted oldest-first while paging backwards from newest.
		for _, m := range page {
			if startMs > 0 && m.Date < startMs {
				continue
			}
			if endMs > 0 && m.Date > endMs {
				continue
			}
			if _, dup := seenIDs[m.ID]; dup {
				continue
			}
			seenIDs[m.ID] = struct{}{}
			matches = append(matches, db.ChatMessage{
				ID:          m.ID,
				TimestampMs: m.Date,
				Nick:        m.Nick,
				Flairs:      m.Flairs,
				Text:        m.Text,
			})
		}

		if len(page) < pageSize {
			break
		}
		if startMs > 0 && page[0].Date < startMs {
			break
		}
		if len(matches) >= limit && (aroundMs <= 0 || page[0].Date < aroundMs) {
			break
		}
	}

	if aroundMs > 0 {
		sort.Slice(matches, func(i, j int) bool {
			di := matches[i].TimestampMs - aroundMs
			if di < 0 {
				di = -di
			}
			dj := matches[j].TimestampMs - aroundMs
			if dj < 0 {
				dj = -dj
			}
			if di != dj {
				return di < dj
			}
			return matches[i].TimestampMs < matches[j].TimestampMs
		})
	} else {
		sort.Slice(matches, func(i, j int) bool {
			return matches[i].TimestampMs > matches[j].TimestampMs
		})
	}

	if len(matches) > limit {
		matches = matches[:limit]
	}
	return matches, nil
}

func (p *PolecatProvider) fetchStalkSearchPage(ctx context.Context, nick, query string, size, offset int) ([]polecatMsg, error) {
	if err := p.checkCooldown(); err != nil {
		return nil, err
	}
	p.waitRateLimit(ctx)

	endpoint := fmt.Sprintf("%s/stalksearch/%s/%s", p.baseURL, url.PathEscape(nick), url.PathEscape(query))
	u, err := url.Parse(endpoint)
	if err != nil {
		return nil, err
	}
	q := u.Query()
	q.Set("size", strconv.Itoa(size))
	if offset > 0 {
		q.Set("offset", strconv.Itoa(offset))
	}
	u.RawQuery = q.Encode()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "omnivods/1.0")
	req.Header.Set("Accept", "application/json")

	resp, err := p.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("polecat stalksearch request: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotFound {
		return nil, nil
	}
	if resp.StatusCode == http.StatusTooManyRequests {
		waitSec := 30
		if ra := strings.TrimSpace(resp.Header.Get("Retry-After")); ra != "" {
			if n, err := strconv.Atoi(ra); err == nil && n > 0 && n <= 900 {
				waitSec = n
			}
		}
		p.setCooldown(time.Duration(waitSec) * time.Second)
		return nil, fmt.Errorf("polecat rate limited (429), cooling down for %ds", waitSec)
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("polecat stalksearch returned status %d", resp.StatusCode)
	}

	var msgs []polecatMsg
	if err := json.NewDecoder(resp.Body).Decode(&msgs); err != nil {
		return nil, fmt.Errorf("decode polecat stalksearch response: %w", err)
	}
	return msgs, nil
}

func (p *PolecatProvider) checkCooldown() error {
	p.rateMu.Lock()
	defer p.rateMu.Unlock()
	if rem := time.Until(p.rateLimitedUntil); rem > 0 {
		return fmt.Errorf("polecat rate limited (429), retry in %ds", int(rem.Seconds())+1)
	}
	return nil
}

func (p *PolecatProvider) setCooldown(d time.Duration) {
	p.rateMu.Lock()
	defer p.rateMu.Unlock()
	until := time.Now().Add(d)
	if until.After(p.rateLimitedUntil) {
		p.rateLimitedUntil = until
	}
}

func (p *PolecatProvider) waitRateLimit(ctx context.Context) {
	if p.minGap <= 0 {
		return
	}
	p.rateMu.Lock()
	defer p.rateMu.Unlock()
	elapsed := time.Since(p.lastReq)
	if elapsed < p.minGap {
		select {
		case <-ctx.Done():
			return
		case <-time.After(p.minGap - elapsed):
		}
	}
	p.lastReq = time.Now()
}
