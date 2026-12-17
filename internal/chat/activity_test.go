package chat

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Qwal-1/omnivods/internal/db"
)

func TestDistinctActivity(t *testing.T) {
	c := counter{catalog: map[string]bool{"A": true, "B": true}}
	c.add(0, "Ana", "A A")
	c.add(2, " aNA ", "B B")
	c.add(3, "Ben", "A")
	c.add(4, "Other", "a A! https://example.com/A B:spin")
	c.add(14999, "Cal", "B")
	c.add(15000, "Ana", "B")
	c.add(3599999, "Ana", "A")
	c.flush()
	got := c.summary[0].Filter(c.catalog, map[string]bool{})
	if got.Messages != 5 || got.Selected != 3 || len(got.Top) != 2 || got.Top[0].Count != 2 || got.Top[1].Count != 2 {
		t.Fatal(got)
	}
	if c.summary[1].Messages != 1 || c.summary[239].Messages != 1 || c.summary[2].Messages != 0 {
		t.Fatal("incorrect interval boundary")
	}
	raw, _ := json.Marshal(c.summary)
	if strings.Contains(strings.ToLower(string(raw)), "ana") {
		t.Fatal("nickname retained")
	}
}

type brokenProvider struct{}

func (brokenProvider) Name() string { return "polecat" }

func (brokenProvider) FetchRange(context.Context, int64, int64) ([]db.ChatMessage, error) {
	return nil, errors.New("unavailable")
}

func TestMissingActivityProviderFailure(t *testing.T) {
	s := NewService(&stubChatStore{}, brokenProvider{})
	a := db.ActivityHour{Hour: db.HourMS}
	if s.ImportActivity(context.Background(), a.Hour) == nil || a.Payload != nil {
		t.Fatal("failed import became coverage")
	}
}

func BenchmarkActivity(b *testing.B) {
	for _, rate := range []int{2, 22, 200} {
		for _, distinct := range []bool{true, false} {
			b.Run(fmt.Sprintf("%d/distinct=%v", rate, distinct), func(b *testing.B) {
				nicks := make([]string, rate)
				for i := range nicks {
					nicks[i] = fmt.Sprint("user", i%(rate/2))
				}
				b.ReportAllocs()
				for n := 0; n < b.N; n++ {
					c := counter{catalog: map[string]bool{"A": true, "B": true}}
					for i := 0; i < 240; i++ {
						for j, nick := range nicks {
							c.add(int64(i)*IntervalMS, nick, []string{"A B", "B", "hello", "A A"}[j%4])
							if !distinct {
								c.flush()
							}
						}
					}
					c.flush()
					raw, _ := json.Marshal(c.summary)
					b.ReportMetric(float64(len(raw)), "bytes/hour")
				}
			})
		}
	}
}

func TestActivityCatalogFailureAndRecovery(t *testing.T) {
	start := db.HourMS
	store := &stubChatStore{savedMsgs: []db.ChatMessage{{ID: -1, TimestampMs: start, Nick: "Ana", Text: "A"}}}
	svc := NewService(store, brokenProvider{})
	assets := NewAssetsCache()
	assets.emotesExpiry = time.Now().Add(time.Hour)
	for _, catalog := range []string{"invalid", `[{"prefix":"A","image":[{}]}]`} {
		assets.emotesRaw = []byte(catalog)
		assets.emotesETag = "v1"
		a := db.ActivityHour{Hour: start, Dataset: "dgg"}
		if err := svc.BuildActivity(context.Background(), &a, assets); err != nil {
			t.Fatal(err)
		}
		var summary Summary
		if err := json.Unmarshal(a.Payload, &summary); err != nil {
			t.Fatal(err)
		}
		if summary[0].Messages != 1 || (a.Catalog == "") != (catalog == "invalid") || (summary[0].Sets["A"] == 0) != (catalog == "invalid") {
			t.Fatal(summary[0], a.Catalog)
		}
	}
}

func TestActivityMissingDay(t *testing.T) {
	var requests atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { requests.Add(1); w.WriteHeader(http.StatusNotFound) }))
	defer srv.Close()
	store := &stubChatStore{}
	svc := NewService(store, NewPolecatProvider(srv.URL, srv.Client()))
	for i := int64(1); i <= 2; i++ {
		if !errors.Is(svc.ImportActivity(context.Background(), i*db.HourMS), errMissingDay) {
			t.Fatal("missing day should be a gap")
		}
	}
	if requests.Load() != 1 || store.saveCalls.Load() != 0 {
		t.Fatal("missing day repeated or marked complete")
	}
}

func TestActivityPagePacing(t *testing.T) {
	t.Setenv("CHAT_ACTIVITY_PAGE_DELAY_MS", "bad")
	if activityPageFloor() != 25*time.Millisecond {
		t.Fatal("missing safe fallback")
	}
	t.Setenv("CHAT_ACTIVITY_PAGE_DELAY_MS", "40")
	for _, tc := range []struct{ work, want time.Duration }{{1, 40}, {4, 76}, {20, 120}} {
		if got := activityPageDelay(tc.work*time.Millisecond, activityPageFloor()); got != tc.want*time.Millisecond {
			t.Fatalf("work=%dms pause=%v", tc.work, got)
		}
	}
}

func TestLiveActivityBlock(t *testing.T) {
	start := db.HourMS
	store := &stubChatStore{savedMsgs: []db.ChatMessage{
		{ID: -1, TimestampMs: start + db.LiveActivityMS - 1, Nick: "Ana", Text: "A"},
		{ID: -2, TimestampMs: start + db.LiveActivityMS, Nick: "Ben", Text: "B"},
	}}
	assets := NewAssetsCache()
	assets.emotesExpiry = time.Now().Add(time.Hour)
	assets.emotesRaw = []byte("[]")
	a := db.ActivityHour{Hour: start, Live: true}
	if err := NewService(store, brokenProvider{}).BuildActivity(context.Background(), &a, assets); err != nil {
		t.Fatal(err)
	}
	var bins []Bucket
	if err := json.Unmarshal(a.Payload, &bins); err != nil || len(bins) != 20 || bins[19].Messages != 1 {
		t.Fatal(err, bins)
	}
}
