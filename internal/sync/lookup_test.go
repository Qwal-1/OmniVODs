package sync

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Qwal-1/omnivods/internal/db"
	"github.com/Qwal-1/omnivods/internal/sheets"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) {
	return f(r)
}

func httpResp(status int, body string) *http.Response {
	return &http.Response{
		StatusCode: status,
		Header:     make(http.Header),
		Body:       io.NopCloser(strings.NewReader(body)),
	}
}

const (
	fakeRootFolderID = "root_folder_id_123456789012345"
	fakeYearFolderID = "year_2026_folder_1234567890123"
	fakeDecSheetID   = "sheet_dec_2026_id_123456789012"
)

// buildFakeDriveClient simulates Google Drive root -> 2026 folder -> 12 December 2026 sheet
// with two matching weekly tabs (gid=100 and gid=200) whose CSV responses are controlled by tabCSV.
func buildFakeDriveClient(tabCSV func(gid string) (*http.Response, error)) *http.Client {
	return &http.Client{
		Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
			u := r.URL.String()
			switch {
			case strings.Contains(u, "/drive/folders/"+fakeRootFolderID):
				return httpResp(200, `"`+fakeYearFolderID+`",["`+fakeRootFolderID+`"],"2026","application/vnd.google-apps.folder"`), nil
			case strings.Contains(u, "/drive/folders/"+fakeYearFolderID):
				return httpResp(200, `"`+fakeDecSheetID+`",["`+fakeYearFolderID+`"],"12 December 2026","application/vnd.google-apps.spreadsheet"`), nil
			case strings.Contains(u, "/spreadsheets/d/"+fakeDecSheetID+"/htmlview"):
				// Two tabs both covering 06/12 (DD/MM format) so FindWeekVODsForDate fetches both gid=100 and gid=200.
				return httpResp(200, `items.push({name: "01/12 - 06/12", pageUrl: "x", gid: "100"}); items.push({name: "06/12 - 12/12", pageUrl: "x", gid: "200"});`), nil
			case strings.Contains(u, "/spreadsheets/d/"+fakeDecSheetID+"/export"):
				return tabCSV(r.URL.Query().Get("gid"))
			default:
				return httpResp(404, "not found"), nil
			}
		}),
	}
}

const (
	unrelatedTabCSV = `,Date,Timestamp,Length,Subject,Topic,Link,t
,,,,,,https://youtu.be/Unrelated01,
,2026-12-06,Unrelated Stream,,,,
,,00:00:00,10 min,Chatting,Unrelated topic,https://youtu.be/Unrelated01?t=0,?t=0
,,00:10:00,N/A,,END,https://youtu.be/Unrelated01?t=600,?t=600
`
	targetTabCSV = `,Date,Timestamp,Length,Subject,Topic,Link,t
,,,,,,https://youtu.be/TargetVod01,
,2026-12-06,Target Stream,,,,Start time: 16:00h Miami Steve
,,00:00:00,15 min,Politics,Target chapter one,https://youtu.be/TargetVod01?t=0,?t=0
,,00:15:00,N/A,,END,https://youtu.be/TargetVod01?t=900,?t=900
`
)

type failingWriteStore struct {
	*syncMemStore
	failForID string
	failCount atomic.Int32
}

func (f *failingWriteStore) UpsertVODWithChapters(ctx context.Context, v db.VOD, chapters []db.Chapter) error {
	if v.ID == f.failForID && f.failCount.Add(-1) >= 0 {
		return errors.New("simulated db write error")
	}
	return f.syncMemStore.UpsertVODWithChapters(ctx, v, chapters)
}

func TestLookupChaptersPartialFetchTabBFailsThenRecovers(t *testing.T) {
	ctx := context.Background()
	store := newSyncMemStore()

	var tabBFails atomic.Bool
	tabBFails.Store(true)

	client := buildFakeDriveClient(func(gid string) (*http.Response, error) {
		if gid == "100" {
			return httpResp(200, unrelatedTabCSV), nil
		}
		if tabBFails.Load() {
			return httpResp(503, "temporary drive error"), nil
		}
		return httpResp(200, targetTabCSV), nil
	})

	syncer := &Syncer{
		store: store,
		lwod:  sheets.NewLWODResolver(fakeRootFolderID, client),
		checkYouTubeAvailable: func(context.Context, string) (bool, error) {
			return true, nil
		},
	}

	detail := &db.VODDetail{
		VOD: db.VOD{
			ID:             "yt:TargetVod01",
			Source:         "youtube",
			ExternalID:     "TargetVod01",
			Date:           "2026-12-06",
			FromYouTubeRSS: true,
		},
	}
	_ = store.UpsertVODWithChapters(ctx, detail.VOD, nil)

	// First attempt: tab A returns unrelated rows, tab B fails -> must NOT negative-cache target.
	if ok := syncer.LookupChaptersForVOD(ctx, detail); ok {
		t.Fatalf("expected first lookup to return false while tab B is failing")
	}
	if _, hasUnrelated := store.vods["yt:Unrelated01"]; !hasUnrelated {
		t.Errorf("expected successfully fetched rows from tab A to still be imported")
	}

	// Immediate retry once tab B recovers -> must NOT be blocked by negative cache.
	tabBFails.Store(false)
	if ok := syncer.LookupChaptersForVOD(ctx, detail); !ok {
		t.Fatalf("expected immediate retry to succeed once tab B recovers")
	}
	if got := len(store.chapters["yt:TargetVod01"]); got != 1 {
		t.Fatalf("expected 1 target chapter saved after recovery, got %d", got)
	}
}

func TestLookupChaptersPartialFetchTabAContainsTarget(t *testing.T) {
	ctx := context.Background()
	store := newSyncMemStore()

	client := buildFakeDriveClient(func(gid string) (*http.Response, error) {
		if gid == "100" {
			return httpResp(200, targetTabCSV), nil
		}
		return httpResp(503, "tab B down"), nil
	})

	syncer := &Syncer{
		store: store,
		lwod:  sheets.NewLWODResolver(fakeRootFolderID, client),
		checkYouTubeAvailable: func(context.Context, string) (bool, error) {
			return true, nil
		},
	}

	detail := &db.VODDetail{
		VOD: db.VOD{
			ID:             "yt:TargetVod01",
			Source:         "youtube",
			ExternalID:     "TargetVod01",
			Date:           "2026-12-06",
			FromYouTubeRSS: true,
		},
	}
	_ = store.UpsertVODWithChapters(ctx, detail.VOD, nil)

	if ok := syncer.LookupChaptersForVOD(ctx, detail); !ok {
		t.Fatalf("expected lookup to succeed when tab A contains target even though tab B failed")
	}
	if got := len(store.chapters["yt:TargetVod01"]); got != 1 {
		t.Fatalf("expected 1 target chapter saved, got %d", got)
	}
}

func TestLookupChaptersWriteFailureAllowsImmediateRetry(t *testing.T) {
	ctx := context.Background()

	t.Run("youtube target write fails once", func(t *testing.T) {
		base := newSyncMemStore()
		store := &failingWriteStore{syncMemStore: base, failForID: "yt:TargetVod01"}
		store.failCount.Store(1)

		client := buildFakeDriveClient(func(gid string) (*http.Response, error) {
			if gid == "100" {
				return httpResp(200, targetTabCSV), nil
			}
			return httpResp(200, unrelatedTabCSV), nil
		})
		syncer := &Syncer{
			store: store,
			lwod:  sheets.NewLWODResolver(fakeRootFolderID, client),
			checkYouTubeAvailable: func(context.Context, string) (bool, error) {
				return true, nil
			},
		}

		detail := &db.VODDetail{
			VOD: db.VOD{
				ID:             "yt:TargetVod01",
				Source:         "youtube",
				ExternalID:     "TargetVod01",
				Date:           "2026-12-06",
				FromYouTubeRSS: true,
			},
		}
		_ = base.UpsertVODWithChapters(ctx, detail.VOD, nil)

		if ok := syncer.LookupChaptersForVOD(ctx, detail); ok {
			t.Fatalf("expected lookup to report false when target DB write fails")
		}
		if ok := syncer.LookupChaptersForVOD(ctx, detail); !ok {
			t.Fatalf("expected immediate retry to succeed after transient DB write failure")
		}
		if got := len(base.chapters["yt:TargetVod01"]); got != 1 {
			t.Fatalf("expected 1 chapter saved on retry, got %d", got)
		}
	})

	t.Run("standalone kick target write fails once", func(t *testing.T) {
		base := newSyncMemStore()
		store := &failingWriteStore{syncMemStore: base, failForID: "kick:kick-uuid-99"}
		store.failCount.Store(1)

		// 16:00 EST on 2026-12-06 = 21:00 UTC
		startMs := time.Date(2026, 12, 6, 21, 0, 0, 0, time.UTC).UnixMilli()
		_ = base.UpsertKickVOD(ctx, db.KickVOD{
			UUID:        "kick-uuid-99",
			StartMs:     startMs,
			DurationSec: 900,
			Title:       "Target Stream",
		})
		kickDetail := &db.VODDetail{
			VOD: db.VOD{
				ID:          "kick:kick-uuid-99",
				Source:      "kick",
				ExternalID:  "kick-uuid-99",
				Date:        "2026-12-06",
				KickVODID:   "kick-uuid-99",
				KickStartMs: &startMs,
			},
		}
		_ = base.UpsertVODWithChapters(ctx, kickDetail.VOD, nil)

		client := buildFakeDriveClient(func(gid string) (*http.Response, error) {
			if gid == "100" {
				return httpResp(200, targetTabCSV), nil
			}
			return httpResp(200, unrelatedTabCSV), nil
		})
		syncer := &Syncer{
			store: store,
			lwod:  sheets.NewLWODResolver(fakeRootFolderID, client),
			checkYouTubeAvailable: func(context.Context, string) (bool, error) {
				return true, nil
			},
		}

		if ok := syncer.LookupChaptersForVOD(ctx, kickDetail); ok {
			t.Fatalf("expected standalone kick lookup to report false when chapter write fails")
		}
		if ok := syncer.LookupChaptersForVOD(ctx, kickDetail); !ok {
			t.Fatalf("expected immediate retry for standalone kick VOD to succeed")
		}
		if got := len(base.chapters["kick:kick-uuid-99"]); got != 1 {
			t.Fatalf("expected 1 chapter saved on standalone kick retry, got %d", got)
		}
	})
}

func TestLookupChaptersConfirmedMissCachesWithoutExtendingExpiry(t *testing.T) {
	ctx := context.Background()
	store := newSyncMemStore()

	var csvFetches atomic.Int32
	client := buildFakeDriveClient(func(gid string) (*http.Response, error) {
		csvFetches.Add(1)
		return httpResp(200, unrelatedTabCSV), nil
	})
	resolver := sheets.NewLWODResolver(fakeRootFolderID, client)
	syncer := &Syncer{
		store: store,
		lwod:  resolver,
		checkYouTubeAvailable: func(context.Context, string) (bool, error) {
			return true, nil
		},
	}

	detail := &db.VODDetail{
		VOD: db.VOD{
			ID:             "yt:MissingVod1",
			Source:         "youtube",
			ExternalID:     "MissingVod1",
			Date:           "2026-12-06",
			FromYouTubeRSS: true,
		},
	}
	_ = store.UpsertVODWithChapters(ctx, detail.VOD, nil)

	// 1. Conclusive miss: fetches both tabs once and caches miss.
	if ok := syncer.LookupChaptersForVOD(ctx, detail); ok {
		t.Fatalf("expected miss to return false")
	}
	firstFetches := csvFetches.Load()
	if firstFetches != 2 {
		t.Fatalf("expected 2 tab CSV fetches on initial lookup, got %d", firstFetches)
	}
	firstExpiry, ok := resolver.NegativeExpiry("yt:MissingVod1")
	if !ok {
		t.Fatalf("expected yt:MissingVod1 to be negative-cached after conclusive miss")
	}

	time.Sleep(15 * time.Millisecond)

	// 2. Repeat request within TTL: must NOT fetch CSVs again and must NOT extend expiry.
	if ok := syncer.LookupChaptersForVOD(ctx, detail); ok {
		t.Fatalf("expected cached miss to return false")
	}
	if csvFetches.Load() != firstFetches {
		t.Fatalf("expected no additional CSV fetches on cached miss, got %d", csvFetches.Load())
	}
	secondExpiry, ok := resolver.NegativeExpiry("yt:MissingVod1")
	if !ok || !secondExpiry.Equal(firstExpiry) {
		t.Fatalf("expected negative cache expiry to stay %v, got %v", firstExpiry, secondExpiry)
	}
}

type failingMatchStore struct {
	*syncMemStore
	failFindByDate atomic.Int32
	failListKick   atomic.Int32
}

func (f *failingMatchStore) FindYouTubeVODsByDate(ctx context.Context, date string) ([]db.VOD, error) {
	if f.failFindByDate.Add(-1) >= 0 {
		return nil, errors.New("simulated FindYouTubeVODsByDate db error")
	}
	return f.syncMemStore.FindYouTubeVODsByDate(ctx, date)
}

func (f *failingMatchStore) ListKickVODs(ctx context.Context) ([]db.KickVOD, error) {
	if f.failListKick.Add(-1) >= 0 {
		return nil, errors.New("simulated ListKickVODs db error")
	}
	return f.syncMemStore.ListKickVODs(ctx)
}

func TestLookupChaptersDBMatchingFailureAllowsImmediateRetry(t *testing.T) {
	ctx := context.Background()

	t.Run("FindYouTubeVODsByDate fails once on canonical redirect", func(t *testing.T) {
		base := newSyncMemStore()
		store := &failingMatchStore{syncMemStore: base}
		store.failFindByDate.Store(1)

		// OmniBased upload has a different YouTube ID than the LWOD row (TargetVod01),
		// matched by date + title ("Target Stream").
		detail := &db.VODDetail{
			VOD: db.VOD{
				ID:             "yt:OmniMirror1",
				Source:         "youtube",
				ExternalID:     "OmniMirror1",
				Title:          "Target Stream",
				Date:           "2026-12-06",
				DurationSec:    900,
				FromYouTubeRSS: true,
			},
		}
		_ = base.UpsertVODWithChapters(ctx, detail.VOD, nil)

		client := buildFakeDriveClient(func(gid string) (*http.Response, error) {
			if gid == "100" {
				return httpResp(200, targetTabCSV), nil
			}
			return httpResp(200, unrelatedTabCSV), nil
		})
		syncer := &Syncer{
			store: store,
			lwod:  sheets.NewLWODResolver(fakeRootFolderID, client),
			checkYouTubeAvailable: func(context.Context, string) (bool, error) {
				return true, nil
			},
		}

		// First lookup fails during canonical matching -> must NOT negative-cache.
		if ok := syncer.LookupChaptersForVOD(ctx, detail); ok {
			t.Fatalf("expected lookup to return false when FindYouTubeVODsByDate fails")
		}
		// Immediate retry succeeds and redirects chapters onto yt:OmniMirror1.
		if ok := syncer.LookupChaptersForVOD(ctx, detail); !ok {
			t.Fatalf("expected immediate retry to succeed once FindYouTubeVODsByDate recovers")
		}
		if got := len(base.chapters["yt:OmniMirror1"]); got != 1 {
			t.Fatalf("expected 1 redirected chapter on yt:OmniMirror1, got %d", got)
		}
	})

	t.Run("ListKickVODs fails once on YouTube VOD matched by Kick ID", func(t *testing.T) {
		base := newSyncMemStore()
		store := &failingMatchStore{syncMemStore: base}
		store.failListKick.Store(1)

		startMs := time.Date(2026, 12, 6, 21, 0, 0, 0, time.UTC).UnixMilli()
		_ = base.UpsertKickVOD(ctx, db.KickVOD{
			UUID:        "kick-match-77",
			StartMs:     startMs,
			DurationSec: 900,
			Title:       "Different Title On Kick",
		})
		detail := &db.VODDetail{
			VOD: db.VOD{
				ID:             "yt:OmniByKick1",
				Source:         "youtube",
				ExternalID:     "OmniByKick1",
				Title:          "Completely Different YouTube Title",
				Date:           "2026-12-06",
				KickVODID:      "kick-match-77",
				FromYouTubeRSS: true,
			},
		}
		_ = base.UpsertVODWithChapters(ctx, detail.VOD, nil)

		client := buildFakeDriveClient(func(gid string) (*http.Response, error) {
			if gid == "100" {
				return httpResp(200, targetTabCSV), nil
			}
			return httpResp(200, unrelatedTabCSV), nil
		})
		syncer := &Syncer{
			store: store,
			lwod:  sheets.NewLWODResolver(fakeRootFolderID, client),
			checkYouTubeAvailable: func(context.Context, string) (bool, error) {
				return true, nil
			},
		}

		// First lookup cannot read Kick mirrors -> must NOT negative-cache.
		if ok := syncer.LookupChaptersForVOD(ctx, detail); ok {
			t.Fatalf("expected lookup to return false when ListKickVODs fails")
		}
		// Immediate retry succeeds via Kick mirror match.
		if ok := syncer.LookupChaptersForVOD(ctx, detail); !ok {
			t.Fatalf("expected immediate retry to succeed once ListKickVODs recovers")
		}
		if got := len(base.chapters["yt:OmniByKick1"]); got != 1 {
			t.Fatalf("expected 1 redirected chapter on yt:OmniByKick1, got %d", got)
		}
	})
}
