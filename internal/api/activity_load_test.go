package api

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"sort"
	"sync"
	"testing"
	"time"

	"github.com/Qwal-1/omnivods/internal/chat"
	"github.com/Qwal-1/omnivods/internal/db"
)

type fixtureCatalog struct{}

func (fixtureCatalog) EmotesWithETag(context.Context) ([]byte, string, error) {
	return []byte(`[{"prefix":"A","image":[{}]},{"prefix":"B","image":[{}]}]`), "fixture", nil
}

// Diagnostic only. Keep latency out of pass/fail assertions since host load varies.
func TestActivityReplayLoad(t *testing.T) {
	if os.Getenv("ACTIVITY_LOAD_TEST") != "1" {
		t.Skip("opt in with ACTIVITY_LOAD_TEST=1")
	}
	store, conn := activityTestDB(t)
	ctx := context.Background()
	svc := chat.NewService(store, nil)
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	var jobs []db.ActivityHour
	for i, rate := range []int{2, 22, 200} {
		hour := int64(i+1) * db.HourMS
		_, err := conn.Exec(ctx, `INSERT INTO chat_messages(id,timestamp_ms,nick,text)
 SELECT -($1::bigint+n),$1::bigint+(n/$2::int)*15000,'User'||(n%($2::int/2)),
 (ARRAY['A','A B','B','ordinary message'])[1+n%4] FROM generate_series(0,240*$2::int-1) n`, hour, rate)
		check(err)
		check(store.MarkChatWindowComplete(ctx, fmt.Sprintf("dgg:1h:%d", hour), hour, hour+db.HourMS-1, rate*240))
		job, err := store.NextActivity(ctx, 0, true, false)
		check(err)
		started := time.Now()
		check(svc.BuildActivity(ctx, &job, fixtureCatalog{}))
		check(store.PublishActivity(ctx, job))
		t.Logf("%d messages/bin: %v, %d JSON bytes", rate, time.Since(started), len(job.Payload))
		var summary chat.Summary
		check(json.Unmarshal(job.Payload, &summary))
		for i, b := range summary {
			if b.Messages != rate {
				t.Fatalf("bin %d got %d messages, want %d", i, b.Messages, rate)
			}
		}
		jobs = append(jobs, job)
	}
	var size int64
	check(conn.QueryRow(ctx, "SELECT pg_total_relation_size('chat_activity')").Scan(&size))
	t.Logf("3 rows including table, TOAST and indexes: %d bytes, naive 8808-hour projection: %d", size, size/3*8808)
	for _, viewers := range []int{1, 4} {
		for _, concurrent := range []bool{false, true} {
			var wg sync.WaitGroup
			start := make(chan struct{})
			if concurrent {
				wg.Add(1)
				go func() {
					defer wg.Done()
					<-start
					job := jobs[2]
					if err := svc.BuildActivity(ctx, &job, fixtureCatalog{}); err != nil {
						t.Error(err)
					}
				}()
			}
			times := make([]time.Duration, viewers*500)
			for j := 0; j < viewers; j++ {
				wg.Add(1)
				go func() {
					defer wg.Done()
					<-start
					for n := 0; n < 500; n++ {
						from := jobs[2].Hour + int64((j*50+n)%240)*15000
						before := time.Now()
						rows, err := store.GetChatMessages(ctx, from, from+14999, 200, db.ChatCursor{})
						times[j*500+n] = time.Since(before)
						if err != nil || len(rows) != 200 {
							t.Errorf("replay rows=%d err=%v", len(rows), err)
							return
						}
					}
				}()
			}
			close(start)
			wg.Wait()
			sort.Slice(times, func(i, j int) bool { return times[i] < times[j] })
			t.Logf("readers=%d worker=%v 200-row PostgreSQL replay read p95=%v", viewers, concurrent, times[len(times)*95/100-1])
		}
	}
}
