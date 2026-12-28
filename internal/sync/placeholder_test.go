package sync

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/Qwal-1/omnivods/internal/db"
	"github.com/Qwal-1/omnivods/internal/sheets"
)

// Rows from the 2026-12-28 sheet, logged while the stream was live and before its link was pasted.
const (
	tbdHeader = ",Date,Timestamp,Length,Subject,Topic,Link to VOD,?t=\n"
	tbdBlock  = `,,,,,,https://youtu.be/TBD7,?t=
,28/12/26,US strikes Cuba zzzzz | Vibe Coding Day,,,,Start time: 14:16h Miami Steve,
,,00:00:00,03 min,AFK,Intro screen,https://youtu.be/TBD7?t=0,?t=0
,,00:03:28,12 min,Events,NO NEW WARS,https://youtu.be/TBD7?t=208,?t=208
,,02:38:31,-158 min,ASMONSLOP,Cuba,https://youtu.be/TBD7?t=9511,?t=9511
,,,00 min,Chatting,,https://youtu.be/TBD7?t=0,?t=0
`
)

var tbdStart = time.Date(2026, 12, 28, 19, 16, 23, 0, time.UTC)

func msPtr(t time.Time) *int64 {
	ms := t.UnixMilli()
	return &ms
}

func liveRow(id, date string, start time.Time, kickID string) db.VOD {
	return db.VOD{
		ID: "yt:" + id, Source: "youtube", ExternalID: id, Date: date,
		Title: "🚨USA VS CUBA🚨 WAR TIME🚨", KickStartMs: msPtr(start), KickVODID: kickID,
	}
}

// syncTab parses a tab and applies every block, as a sheet sync does.
func syncTab(t *testing.T, store *syncMemStore, csv string, kicks []db.KickVOD) {
	t.Helper()
	parsed, err := sheets.ParseCSV(strings.NewReader(csv))
	if err != nil {
		t.Fatal(err)
	}
	syncer := &Syncer{store: store, checkYouTubeAvailable: func(context.Context, string) (bool, error) { return true, nil }}
	for _, item := range parsed {
		item.VOD.SheetID = "sheet"
		if _, _, err := syncer.upsertSheetVODWithOptions(context.Background(), item, kicks, nil, true); err != nil {
			t.Fatal(err)
		}
	}
}

func TestPlaceholderAttachesToLivestream(t *testing.T) {
	kick := db.KickVOD{UUID: "k1", Title: "US strikes Cuba zzzzz | Vibe Coding Day", StartMs: tbdStart.UnixMilli(), IsLive: true}
	otherKick := db.KickVOD{UUID: "k0", Title: "Other", StartMs: tbdStart.Add(-time.Hour).UnixMilli(), DurationSec: 1200}
	crashKick := db.KickVOD{UUID: "k0", Title: "US strikes Cuba", StartMs: tbdStart.Add(-2 * time.Minute).UnixMilli(), DurationSec: 115}
	realBlock := `,,,,,,https://youtu.be/liveVideo01,?t=
,28/12/26,First stream,,,,Start time: 14:15h Miami Steve,
,,00:00:00,01 min,AFK,Own chapter,https://youtu.be/liveVideo01?t=0,?t=0
`
	secondTBD := `,,,,,,https://youtu.be/TBD8,?t=
,28/12/26,TBD8,,,,Start time: 14:20h Miami Steve,
`
	row := func(start time.Time, kickID string) db.VOD {
		return liveRow("liveVideo01", "2026-12-28", start, kickID)
	}

	cases := []struct {
		name  string
		csv   string
		rows  []db.VOD
		kicks []db.KickVOD
		want  int // chapters on liveVideo01
	}{
		{"today's stream", tbdBlock, []db.VOD{row(tbdStart, "k1")}, []db.KickVOD{kick, otherKick}, 3},
		{"no kick data", tbdBlock, []db.VOD{row(tbdStart, "")}, nil, 3},
		{"other stream same day", tbdBlock, []db.VOD{row(tbdStart.Add(-4*time.Hour), "")}, nil, 0},
		{"just past the start limit", tbdBlock, []db.VOD{row(tbdStart.Add(3*time.Minute), "")}, nil, 0},
		{"linked to another kick recording", tbdBlock, []db.VOD{row(tbdStart, "k9")}, []db.KickVOD{kick}, 0},
		{"no start time on the row", tbdBlock, []db.VOD{{ID: "yt:liveVideo01", Source: "youtube", ExternalID: "liveVideo01", Date: "2026-12-28", Title: "US strikes Cuba zzzzz | Vibe Coding Day"}}, nil, 0},
		{"no start time in the sheet", strings.Replace(tbdBlock, "14:16h", "1x:xxh", 1), []db.VOD{row(tbdStart, "k1")}, []db.KickVOD{kick}, 0},
		{"two livestreams fit", tbdBlock, []db.VOD{row(tbdStart, ""), liveRow("liveVideo02", "2026-12-28", tbdStart.Add(time.Minute), "")}, nil, 0},
		{"crashed first attempt, restart known on kick", tbdBlock, []db.VOD{row(tbdStart.Add(-2*time.Minute), "k0")}, []db.KickVOD{kick, crashKick}, 0},
		{"crashed first attempt, restart unknown", tbdBlock, []db.VOD{row(tbdStart.Add(-2*time.Minute), "k0")}, []db.KickVOD{crashKick}, 0},
		{"video has its own block", realBlock + tbdBlock, []db.VOD{row(tbdStart, "")}, nil, 1},
		{"video has its own block below", tbdBlock + realBlock, []db.VOD{row(tbdStart, "")}, nil, 1},
		{"second placeholder starts minutes apart", tbdBlock + secondTBD, []db.VOD{row(tbdStart, "")}, nil, 0},
		{"mirror link", strings.ReplaceAll(tbdBlock, "youtu.be/TBD7", "odysee.com/x"), []db.VOD{row(tbdStart, "k1")}, []db.KickVOD{kick}, 0},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			store := newSyncMemStore()
			for _, r := range tc.rows {
				store.vods[r.ID] = r
			}
			for range 2 { // a repeated sync must reach the same result
				syncTab(t, store, tbdHeader+tc.csv, tc.kicks)
				if got := len(store.chapters["yt:liveVideo01"]); got != tc.want {
					t.Fatalf("got %d chapters, want %d", got, tc.want)
				}
			}
			if len(store.chapters["yt:liveVideo02"]) != 0 || len(store.vods) != len(tc.rows) {
				t.Fatalf("unexpected rows or chapters: vods=%v", store.vods)
			}
			if tc.want == 3 {
				got := store.vods["yt:liveVideo01"]
				if got.Title != tc.rows[0].Title || got.SheetID != "sheet" || got.SheetStartMs != nil {
					t.Fatalf("unexpected row after attach: %+v", got)
				}
			}
		})
	}
}

func TestPlaceholderLateStreamUsesUTCDate(t *testing.T) {
	store := newSyncMemStore()
	start := time.Date(2026, 12, 28, 1, 30, 10, 0, time.UTC) // 20:30 on the 27th in Miami
	row := liveRow("liveVideo01", "2026-12-28", start, "")
	store.vods[row.ID] = row
	csv := strings.NewReplacer("28/12/26", "27/12/26", "14:16h", "20:30h").Replace(tbdBlock)
	syncTab(t, store, tbdHeader+csv, nil)
	if len(store.chapters[row.ID]) != 3 || store.vods[row.ID].Date != "2026-12-28" {
		t.Fatalf("late stream not matched: %+v", store.vods[row.ID])
	}
}

func TestPlaceholderRejectsChaptersThatHaveNotAired(t *testing.T) {
	loc, err := time.LoadLocation("America/New_York")
	if err != nil {
		t.Skip(err)
	}
	start := time.Now().Add(-20 * time.Minute)
	local := start.In(loc)
	csv := strings.NewReplacer("28/12/26", local.Format("02/01/06"), "14:16h", local.Format("15:04h")).Replace(tbdBlock)
	store := newSyncMemStore()
	row := liveRow("liveVideo01", start.UTC().Format("2006-01-02"), start, "")
	store.vods[row.ID] = row
	syncTab(t, store, tbdHeader+csv, nil)
	if n := len(store.chapters[row.ID]); n != 0 {
		t.Fatalf("attached %d chapters logged 2h38m into a 20 minute old stream", n)
	}
}

func TestPlaceholderThenRealLinkAndUpload(t *testing.T) {
	store := newSyncMemStore()
	kicks := []db.KickVOD{{UUID: "k1", Title: "US strikes Cuba", StartMs: tbdStart.UnixMilli(), IsLive: true}}
	row := liveRow("liveVideo01", "2026-12-28", tbdStart, "k1")
	store.vods[row.ID] = row
	syncTab(t, store, tbdHeader+tbdBlock, kicks)

	// The editors paste the link and log one more chapter.
	linked := strings.ReplaceAll(tbdBlock, "TBD7", "liveVideo01") +
		fmt.Sprintf(",,02:50:00,05 min,Chatting,More,https://youtu.be/liveVideo01?t=%d,\n", 10200)
	syncTab(t, store, tbdHeader+linked, kicks)
	if n := len(store.chapters[row.ID]); n != 4 {
		t.Fatalf("got %d chapters after the link was pasted, want 4", n)
	}

	// A later OmniBased upload takes the chapters over.
	upload := db.VOD{ID: "yt:omniUpload1", Source: "youtube", ExternalID: "omniUpload1", Date: "2026-12-28", Title: "US strikes Cuba", KickVODID: "k1", FromYouTubeRSS: true}
	store.vods[upload.ID] = upload
	(&Syncer{store: store}).handoverToOmniBased(context.Background(), upload, kicks)
	if len(store.chapters[upload.ID]) != 4 {
		t.Fatalf("upload got %d chapters, want 4", len(store.chapters[upload.ID]))
	}
}

func TestPlaceholderSkipsVideoLinkedOnAnotherTab(t *testing.T) {
	ownBlock := `,,,,,,https://youtu.be/liveVideo01,?t=
,28/12/26,Own block,,,,Start time: 14:16h Miami Steve,
,,00:00:00,01 min,AFK,Own chapter,https://youtu.be/liveVideo01?t=0,?t=0
`
	// Whichever tab is read first, the linked block's single chapter must win.
	for _, tabs := range []map[string]string{
		{"100": tbdHeader + tbdBlock, "200": tbdHeader + ownBlock},
		{"100": tbdHeader + ownBlock, "200": tbdHeader + tbdBlock},
	} {
		client := buildFakeDriveClient(func(gid string) (*http.Response, error) { return httpResp(200, tabs[gid]), nil })
		parsed, err := sheets.NewLWODResolver(fakeRootFolderID, client).FindWeekVODsForDates(context.Background(), []string{"2026-12-06"})
		if err != nil || len(parsed) != 2 {
			t.Fatalf("parsed %d blocks, err %v", len(parsed), err)
		}
		store := newSyncMemStore()
		row := liveRow("liveVideo01", "2026-12-28", tbdStart, "")
		store.vods[row.ID] = row
		syncer := &Syncer{store: store, checkYouTubeAvailable: func(context.Context, string) (bool, error) { return true, nil }}
		for _, item := range parsed {
			id, _, err := syncer.upsertSheetVODWithOptions(context.Background(), item, nil, nil, true)
			if err != nil || (item.Placeholder && id != "") {
				t.Fatalf("placeholder attached to %q, err %v", id, err)
			}
		}
		if n := len(store.chapters[row.ID]); n != 1 {
			t.Fatalf("got %d chapters, want the linked block's 1", n)
		}
	}
}

func TestPlaceholderSkipsVideoFilledFromAnotherTab(t *testing.T) {
	store := newSyncMemStore()
	row := liveRow("liveVideo01", "2026-12-28", tbdStart, "")
	row.SheetID, row.SheetGID = "sheet", "other-tab"
	store.vods[row.ID] = row
	store.chapters[row.ID] = []db.Chapter{{Topic: "Own chapter"}}
	syncTab(t, store, tbdHeader+tbdBlock, nil)
	if ch := store.chapters[row.ID]; len(ch) != 1 || ch[0].Topic != "Own chapter" {
		t.Fatalf("linked chapters were replaced: %+v", ch)
	}
}

func TestPlaceholderSkipsUploadWithItsOwnBlock(t *testing.T) {
	store := newSyncMemStore()
	upload := db.VOD{ID: "yt:omniUpload1", Source: "youtube", ExternalID: "omniUpload1", Date: "2026-12-28", Title: "US strikes Cuba zzzzz | Vibe Coding Day", FromYouTubeRSS: true}
	store.vods[upload.ID] = upload
	own := `,,,,,,https://youtu.be/omniUpload1,?t=
,28/12/26,US strikes Cuba zzzzz | Vibe Coding Day,,,,Start time: 09:00h Miami Steve,
,,00:00:00,01 min,AFK,Own chapter,https://youtu.be/omniUpload1?t=0,?t=0
`
	syncTab(t, store, tbdHeader+own+tbdBlock, nil)
	if ch := store.chapters[upload.ID]; len(ch) != 1 || ch[0].Topic != "Own chapter" {
		t.Fatalf("upload's own chapters were replaced: %+v", ch)
	}
}

func TestRealLinkToAnotherVideoClearsStartTimeMatch(t *testing.T) {
	for _, tc := range []struct {
		name, rowKick string
		wantOld       int
	}{
		{"different broadcast", "", 0},
		{"same broadcast", "k1", 3},
	} {
		t.Run(tc.name, func(t *testing.T) {
			kicks := []db.KickVOD{{UUID: "k1", Title: "US strikes Cuba", StartMs: tbdStart.UnixMilli(), IsLive: true}}
			store := newSyncMemStore()
			row := liveRow("liveVideo01", "2026-12-28", tbdStart, tc.rowKick)
			store.vods[row.ID] = row
			if tc.rowKick == "" {
				syncTab(t, store, tbdHeader+tbdBlock, nil)
			} else {
				syncTab(t, store, tbdHeader+tbdBlock, kicks)
			}
			if n := len(store.chapters[row.ID]); n != 3 {
				t.Fatalf("placeholder gave %d chapters, want 3", n)
			}
			linked := tbdHeader + strings.ReplaceAll(tbdBlock, "TBD7", "liveVideo02")
			for range 2 {
				syncTab(t, store, linked, kicks)
				if n := len(store.chapters["yt:liveVideo02"]); n != 3 {
					t.Fatalf("linked video has %d chapters, want 3", n)
				}
				if n := len(store.chapters[row.ID]); n != tc.wantOld {
					t.Fatalf("earlier match has %d chapters, want %d", n, tc.wantOld)
				}
			}
		})
	}
}
