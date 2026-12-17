package chat

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/Qwal-1/omnivods/internal/db"
)

const IntervalMS = 15000

type Bucket struct {
	Messages int            `json:"m"`
	Sets     map[string]int `json:"s,omitempty"`
}
type Summary [240]Bucket
type Reaction struct {
	Name  string `json:"name"`
	Count int    `json:"count"`
}
type Interval struct {
	Start    int64      `json:"start"`
	Messages int        `json:"messages"`
	Selected int        `json:"selected"`
	Top      []Reaction `json:"top"`
	Leader   *Reaction  `json:"leader,omitempty"`
}

func (b Bucket) Filter(selected, available map[string]bool) Interval {
	out := Interval{Messages: b.Messages, Top: []Reaction{}}
	counts := map[string]int{}
	for group, n := range b.Sets {
		match := false
		for _, name := range strings.Split(group, " ") {
			counts[name] += n
			available[name] = true
			match = match || selected[name]
		}
		if match {
			out.Selected += n
		}
	}
	for name, n := range counts {
		out.Top = append(out.Top, Reaction{name, n})
	}
	sort.Slice(out.Top, func(i, j int) bool {
		a, b := out.Top[i], out.Top[j]
		if a.Count == b.Count {
			return a.Name < b.Name
		}
		return a.Count > b.Count
	})
	for i, r := range out.Top {
		if len(selected) == 0 || selected[r.Name] {
			out.Leader = &out.Top[i]
			break
		}
	}
	out.Top = out.Top[:min(3, len(out.Top))]
	return out
}

// Retain nicknames only for the current interval. Sorted, whitespace-free
// catalog prefixes form a canonical set key shared by identical reactions.
type counter struct {
	summary Summary
	index   int
	users   map[string]map[string]bool
	catalog map[string]bool
}

func (c *counter) flush() {
	for _, set := range c.users {
		names := make([]string, 0, len(set))
		for name := range set {
			names = append(names, name)
		}
		sort.Strings(names)
		b := &c.summary[c.index]
		if b.Sets == nil {
			b.Sets = map[string]int{}
		}
		// Do not retain the entire original message for singleton keys.
		key := strings.Join(names, " ")
		if len(names) == 1 {
			key = strings.Clone(key)
		}
		b.Sets[key]++
	}
	c.users = nil
}

func (c *counter) add(ms int64, nick, text string) {
	i := int(ms / IntervalMS)
	if i != c.index {
		c.flush()
		c.index = i
	}
	c.summary[i].Messages++
	if len(c.catalog) == 0 {
		return
	}
	nick = strings.ToLower(strings.TrimSpace(nick))
	if nick == "" {
		return
	}
	for _, token := range strings.Fields(text) {
		if !c.catalog[token] {
			continue
		}
		if c.users == nil {
			c.users = map[string]map[string]bool{}
		}
		if c.users[nick] == nil {
			c.users[nick] = map[string]bool{}
		}
		c.users[nick][token] = true
	}
}

func (s *Service) ImportActivity(ctx context.Context, hour int64) error {
	if err := s.ensureBucketCached(ctx, hour, hour+db.HourMS-1); err != nil {
		return err
	}
	for _, provider := range []string{"dgg", s.provider.Name()} {
		complete, err := s.store.HasCachedChatWindow(ctx, fmt.Sprintf("%s:1h:%d", provider, hour))
		if err != nil {
			return err
		}
		if complete {
			return nil
		}
	}
	return errors.New("incomplete hour")
}

type activityCatalog interface {
	EmotesWithETag(context.Context) ([]byte, string, error)
}

const activityPageSize = 256

// Charge database wait time as work too. This is a soft duty-cycle target,
// not a process CPU quota. Bound sleeps so a slow page cannot exhaust the lease.
func activityPageDelay(elapsed, floor time.Duration) time.Duration {
	return min(120*time.Millisecond, max(floor, 19*elapsed))
}

func activityPageFloor() time.Duration {
	ms, err := strconv.Atoi(os.Getenv("CHAT_ACTIVITY_PAGE_DELAY_MS"))
	if err != nil || ms < 10 || ms > 100 {
		ms = 25
	}
	return time.Duration(ms) * time.Millisecond
}

func (s *Service) BuildActivity(ctx context.Context, a *db.ActivityHour, assets activityCatalog) error {
	span := db.HourMS
	if a.Live {
		span = db.LiveActivityMS
	}
	end := a.Hour + span - 1
	raw, tag, _ := assets.EmotesWithETag(ctx)
	var catalog []struct {
		Prefix string
		Image  []json.RawMessage
	}
	c := counter{catalog: map[string]bool{}}
	if json.Unmarshal(raw, &catalog) == nil {
		for _, e := range catalog {
			if len(e.Image) > 0 && e.Prefix != "" {
				c.catalog[e.Prefix] = true
			}
		}
	}
	cursor := db.ChatCursor{}
	floor := activityPageFloor()
	for {
		started := time.Now()
		page, err := s.store.GetChatMessages(ctx, a.Hour, end, activityPageSize, cursor)
		if err != nil {
			return err
		}
		for _, m := range page {
			c.add(m.TimestampMs-a.Hour, m.Nick, m.Text)
			cursor = db.ChatCursor{TimestampMs: m.TimestampMs, ID: m.ID}
		}
		if len(page) < activityPageSize {
			break
		}
		// Yield between pages after releasing the database connection. Keep
		// bursty backfills from monopolizing a fractional CPU during replay.
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(activityPageDelay(time.Since(started), floor)):
		}
	}
	c.flush()
	if len(c.catalog) > 0 {
		a.Catalog = tag
	}
	var err error
	a.Payload, err = json.Marshal(c.summary[:span/IntervalMS])
	return err
}
