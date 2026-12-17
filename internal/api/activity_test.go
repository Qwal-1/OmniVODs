package api

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/Qwal-1/omnivods/internal/chat"
	"github.com/Qwal-1/omnivods/internal/db"
)

func TestActivityRange(t *testing.T) {
	if len(activityHours(db.HourMS, 9*db.HourMS, 0)) != 8 {
		t.Fatal("wrong aligned range")
	}
	if len(activityHours(db.HourMS+1, 9*db.HourMS+1, 0)) != 9 {
		t.Fatal("missing partial hour")
	}
	if len(activityHours(db.HourMS, 9*db.HourMS, 2*db.HourMS)) != 7 {
		t.Fatal("expired data")
	}
}

func TestActivityPage(t *testing.T) {
	var summary chat.Summary
	summary[0] = chat.Bucket{Messages: 10, Sets: map[string]int{"A B": 2, "B": 1, "C": 4, "D": 3, "E": 5}}
	raw, _ := json.Marshal(summary)
	body, err := renderActivity([]db.ActivityHour{{Hour: db.HourMS, Payload: raw, Catalog: "v1"}, {Hour: 2 * db.HourMS}}, map[string]bool{"A": true}, false, false)
	if err != nil {
		t.Fatal(err)
	}
	var p activityPage
	if err = json.Unmarshal(body, &p); err != nil {
		t.Fatal(err)
	}
	if len(p.Covered) != 1 || len(p.Intervals) != 240 || p.Intervals[239].Messages != 0 || p.Intervals[0].Selected != 2 ||
		p.Intervals[0].Leader.Name != "A" || len(p.Intervals[0].Top) != 3 || strings.Contains(string(body), "A B") {
		t.Fatal("invalid filtered page")
	}
}

func BenchmarkActivityFilter(b *testing.B) {
	var summary chat.Summary
	for i := range summary {
		summary[i] = chat.Bucket{Messages: 22, Sets: map[string]int{"A B": 2, "B": 1, "C": 4, "D": 3, "E": 5}}
	}
	raw, _ := json.Marshal(summary)
	var hours []db.ActivityHour
	for h := int64(1); h <= 8; h++ {
		hours = append(hours, db.ActivityHour{Hour: h * db.HourMS, Payload: raw, Catalog: "test"})
	}
	selected := map[string]bool{"A": true, "B": true}
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		if _, err := renderActivity(hours, selected, false, false); err != nil {
			b.Fatal(err)
		}
	}
}

func TestActivityPollsUntilQueuedHoursFinish(t *testing.T) {
	t.Setenv("CHAT_ACTIVITY_GENERATE", "on-demand")
	body, err := renderActivity([]db.ActivityHour{{Hour: db.HourMS, Pending: true}}, nil, false, false)
	if err != nil {
		t.Fatal(err)
	}
	var p activityPage
	if err = json.Unmarshal(body, &p); err != nil {
		t.Fatal(err)
	}
	if !p.Pending || p.Generate {
		t.Fatal("fully queued range should keep polling without offering a second generation request")
	}
}

func TestReplayTimings(t *testing.T) {
	var timings replayTimings
	for i := 1; i <= 20; i++ {
		timings.record(time.Duration(i)*time.Millisecond, 200)
	}
	timings.record(time.Second, 502)
	if n, failures, p95 := timings.drain(); n != 21 || failures != 1 || p95 != 20*time.Millisecond {
		t.Fatal(n, failures, p95)
	}
	if n, failures, p95 := timings.drain(); n != 0 || failures != 0 || p95 != 0 {
		t.Fatal("unexpected samples")
	}
	for i := 0; i < 600; i++ {
		timings.record(time.Second, 200)
	}
	if n, _, p95 := timings.drain(); n != 600 || p95 != time.Second {
		t.Fatal(n, p95)
	}
}

func TestActivityDefaultsAndOverrides(t *testing.T) {
	s := Server{}
	guest := httptest.NewRequest("GET", "/", nil)
	t.Setenv("CHAT_ACTIVITY_DISPLAY", "")
	t.Setenv("CHAT_ACTIVITY_GENERATE", "")
	if !s.activityAllowed(guest) || activityGenerationMode() != "on-demand" || !generation() || requestedOnly() {
		t.Fatal("expected public on-demand heatmaps")
	}
	t.Setenv("CHAT_ACTIVITY_DISPLAY", "off")
	if s.activityAllowed(guest) || !generation() {
		t.Fatal("display override affected generation")
	}
	t.Setenv("CHAT_ACTIVITY_DISPLAY", "public")
	t.Setenv("CHAT_ACTIVITY_GENERATE", "false")
	if !s.activityAllowed(guest) || generation() {
		t.Fatal("generation override affected display")
	}
}
