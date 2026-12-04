package sheets

import (
	"strings"
	"testing"
	"time"
)

const sampleCSV = `,Date,Timestamp,Length,Subject,Topic,Link to VOD,?t=
,,,,,,https://youtu.be/HdEp2eYpmdE,?t=
,01/12/26,chillin' breh,,,,Start time: 12:50h Miami Steve,
,,00:00:00,01 min,Watching,The Lesser Evil podcast (Dan/Hutch/BonerBox),https://youtu.be/HdEp2eYpmdE?t=0,?t=0
,,00:01:54,00 min,Chatting,"crashes stream, lmao",https://youtu.be/HdEp2eYpmdE?t=114,?t=114
,,00:01:55,N/A,Chatting,END,https://youtu.be/HdEp2eYpmdE?t=115,?t=115
,,,,,,https://youtu.be/6EnQdrG6-So,?t=
,01/12/26,chillin' breh,,,,Start time: 12:50h Miami Steve,
,,00:00:00,19 min,Watching,The Lesser Evil podcast,https://youtu.be/6EnQdrG6-So?t=0,?t=0
,,01:53:53,50 min,Convo w/,"Adam Dunigan (John CIA, friend of the stream)",https://youtu.be/6EnQdrG6-So?t=6833,?t=6833
`

func TestParseCSV(t *testing.T) {
	vods, err := ParseCSV(strings.NewReader(sampleCSV))
	if err != nil {
		t.Fatalf("ParseCSV error: %v", err)
	}
	if len(vods) != 2 {
		t.Fatalf("expected 2 vods, got %d", len(vods))
	}

	v0 := vods[0]
	if v0.VOD.ID != "yt:HdEp2eYpmdE" {
		t.Errorf("unexpected id: %s", v0.VOD.ID)
	}
	if v0.VOD.Date != "2026-12-01" {
		t.Errorf("unexpected date: %s", v0.VOD.Date)
	}
	if v0.VOD.Title != "chillin' breh" {
		t.Errorf("unexpected title: %q", v0.VOD.Title)
	}
	if v0.VOD.DurationSec != 115 {
		t.Errorf("expected duration 115 from END row, got %d", v0.VOD.DurationSec)
	}
	if len(v0.Chapters) != 2 {
		t.Fatalf("expected 2 chapters (END excluded), got %d", len(v0.Chapters))
	}
	if v0.VOD.SheetStartMs == nil {
		t.Fatalf("expected SheetStartMs to be parsed")
	}
	// 2026-12-01 12:50 EST = 17:50 UTC
	wantUTC := time.Date(2026, 12, 1, 17, 50, 0, 0, time.UTC).UnixMilli()
	if *v0.VOD.SheetStartMs != wantUTC {
		t.Errorf("SheetStartMs = %d, want %d", *v0.VOD.SheetStartMs, wantUTC)
	}

	v1 := vods[1]
	if len(v1.Chapters) != 2 || v1.Chapters[1].StartSec != 6833 {
		t.Errorf("unexpected chapters on second VOD: %+v", v1.Chapters)
	}
}

func TestParseCSVIgnoresUnfilledTemplateRows(t *testing.T) {
	csvWithTemplates := `,Date,Timestamp,Length,Subject,Topic,Link to VOD,?t=
,,,,,,https://youtu.be/YLE7nATEI24,?t=
,03/12/26,Jensen Testimony | Supreme Court AR-15 arguments | Other memes,,,,Start time: 14:53h Miami Steve,
,,00:00:00,00 min,AFK,Intro screen (made by mrGemzar),https://youtu.be/YLE7nATEI24?t=0,?t=0
,,00:31:20,204 min,Watching,Jensen hearing,https://youtu.be/YLE7nATEI24?t=1880,?t=1880
,,,00 min,Chatting,Jon Stewart,https://youtu.be/YLE7nATEI24?t=0,?t=0
,,,00 min,Chatting,,https://youtu.be/YLE7nATEI24?t=0,?t=0
,,,00 min,Watching,,https://youtu.be/YLE7nATEI24?t=0,?t=0
,,,N/A,Chatting,END,https://youtu.be/YLE7nATEI24?t=0,?t=0
`
	vods, err := ParseCSV(strings.NewReader(csvWithTemplates))
	if err != nil {
		t.Fatalf("ParseCSV error: %v", err)
	}
	if len(vods) != 1 {
		t.Fatalf("expected 1 vod (template rows must not split VOD), got %d", len(vods))
	}
	v := vods[0]
	if v.VOD.ID != "yt:YLE7nATEI24" {
		t.Errorf("id = %q, want yt:YLE7nATEI24", v.VOD.ID)
	}
	if v.VOD.Title != "Jensen Testimony | Supreme Court AR-15 arguments | Other memes" {
		t.Errorf("title = %q, want real title", v.VOD.Title)
	}
	if v.VOD.SheetRow != 2 {
		t.Errorf("sheetRow = %d, want 2", v.VOD.SheetRow)
	}
	if len(v.Chapters) != 2 {
		t.Fatalf("expected 2 real chapters (ignoring unfilled template rows), got %d: %+v", len(v.Chapters), v.Chapters)
	}
}
