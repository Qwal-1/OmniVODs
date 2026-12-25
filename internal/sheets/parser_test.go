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

func TestParseCSVLegacy2022And2024Layouts(t *testing.T) {
	csv2022 := `,Date,Start Time,End Time,Duration,Game,Subject,Topic,Link to YouTube VoD,Link to Twitch VoD
,,,,,,,,,
,03/01/22,Debating Mark Collett,,,,,,,
,,0:00:00,0:05:39,0:05:39,Just Chatting,,Intro talk,https://youtu.be/cjHuKHSC4ZU?t=0h0m0s,
,,1:35:43,1:48:33,0:12:50,Just Chatting,,Talking about vaccines,https://youtu.be/cjHuKHSC4ZU?t=1h35m31s,
,04/01/22,Second Day Stream,,,,,,,
,,0:00:00,0:20:00,0:20:00,League,Gaming,Playing League,https://youtu.be/9OIIe2GyHCk?t=0,
`
	vods, err := ParseCSV(strings.NewReader(csv2022))
	if err != nil {
		t.Fatalf("ParseCSV 2022 error: %v", err)
	}
	if len(vods) != 2 {
		t.Fatalf("expected 2 vods from 2022 layout, got %d", len(vods))
	}
	if vods[0].VOD.ID != "yt:cjHuKHSC4ZU" || vods[0].VOD.Date != "2022-01-03" || vods[0].VOD.Title != "Debating Mark Collett" {
		t.Errorf("unexpected 2022 vod[0]: %+v", vods[0].VOD)
	}
	if len(vods[0].Chapters) != 2 || vods[0].Chapters[0].Subject != "Just Chatting" || vods[0].Chapters[1].StartSec != 3600+35*60+43 {
		t.Errorf("unexpected 2022 chapters[0]: %+v", vods[0].Chapters)
	}
	if vods[1].VOD.ID != "yt:9OIIe2GyHCk" || vods[1].VOD.Date != "2022-01-04" || vods[1].Chapters[0].Subject != "Gaming" {
		t.Errorf("unexpected 2022 vod[1]: %+v", vods[1])
	}

	csv2024 := `,Date,Start Time,End Time,Duration,Game,Subject,Topic,Link to VOD,?t=
,,,,,,,,https://youtu.be/9OIIe2GyHCk,?t=
,01/01/24,Reading through the Trump Indictments,,,,,,,
,,00:02:04,00:04:37,00:02:33,Life,Chatting,New years joke,https://youtu.be/9OIIe2GyHCk?t=124,?t=124
`
	vods24, err := ParseCSV(strings.NewReader(csv2024))
	if err != nil {
		t.Fatalf("ParseCSV 2024 error: %v", err)
	}
	if len(vods24) != 1 || vods24[0].VOD.ID != "yt:9OIIe2GyHCk" || vods24[0].VOD.Date != "2024-01-01" || len(vods24[0].Chapters) != 1 {
		t.Fatalf("unexpected 2024 vods: %+v", vods24)
	}

	csvOdysee := `,Date,Timestamp,Length,Subject,Topic,Link to VOD,?t=
,,,,,,https://odysee.com/@odysteve:7/106953613-r-kick399:2,?t=
,01/05/26,[YT] [SPOTIFY] deposition review @ 1400 EST | Streamin' and chillin',,,,Start time: 13:26h Miami Steve,
,,00:00:00,03 min,AFK,Intro screen,https://odysee.com/@odysteve:7/106953613-r-kick399:2?t=0,?t=0
,,01:00:00,N/A,Chatting,END,https://odysee.com/@odysteve:7/106953613-r-kick399:2?t=3600,?t=3600
`
	vodsOd, err := ParseCSV(strings.NewReader(csvOdysee))
	if err != nil {
		t.Fatalf("ParseCSV odysee error: %v", err)
	}
	if len(vodsOd) != 1 || vodsOd[0].VOD.Source != "lwod_mirror" || vodsOd[0].VOD.Date != "2026-05-01" || vodsOd[0].VOD.DurationSec != 3600 || len(vodsOd[0].Chapters) != 1 {
		t.Fatalf("unexpected odysee vods: %+v", vodsOd)
	}
}

func TestParseCSVPlaceholderYouTubeTBD(t *testing.T) {
	csvData := `,Date,Timestamp,Length,Subject,Topic,Link to VOD,?t=
,,,,,,https://youtu.be/TBD3,?t=
,24/12/26,chillin' and streamin',,,,Start time: 13:55h Miami Steve,
,,00:00:00,02 min,AFK,Intro screen (made by mrGemzar),https://youtu.be/TBD3?t=0,?t=0
,,00:02:56,01 min,Chatting,Merry Christmas From DESTINY,https://youtu.be/TBD3?t=176,?t=176
,,04:22:41,N/A,Chatting,END,https://youtu.be/TBD3?t=15761,?t=15761
,,,,,,https://youtu.be/TBD4,?t=
,01/12/26,TBD4,,,,Start time: 1x:xxh Miami Steve,
`
	vods, err := ParseCSV(strings.NewReader(csvData))
	if err != nil {
		t.Fatalf("ParseCSV placeholder error: %v", err)
	}
	// TBD4 has 0 chapters and must be skipped; TBD3 has chapters and becomes lwod_mirror.
	if len(vods) != 1 {
		t.Fatalf("expected 1 parsed VOD (TBD3 only), got %d: %+v", len(vods), vods)
	}
	v := vods[0]
	if v.VOD.Source != "lwod_mirror" {
		t.Fatalf("expected source lwod_mirror, got %q", v.VOD.Source)
	}
	if v.VOD.Date != "2026-12-24" || v.VOD.DurationSec != 15761 || len(v.Chapters) != 2 {
		t.Fatalf("unexpected TBD3 parsed vod: date=%q dur=%d chapters=%d", v.VOD.Date, v.VOD.DurationSec, len(v.Chapters))
	}
	if v.VOD.SheetStartMs == nil {
		t.Fatalf("expected SheetStartMs to be parsed for 13:55h Miami Steve")
	}
}
