package api

import (
	"testing"
	"time"
)

func TestParseDggPollFrame_StartAndStop(t *testing.T) {
	recvStart := time.Date(2026, 12, 16, 5, 6, 8, 0, time.UTC)
	startFrame := `POLLSTART {"canvote":true,"myvote":0,"nick":"Fajosu","weighted":false,"start":"2026-12-16T05:06:08Z","now":"2026-12-16T05:06:08Z","time":30000,"question":"VIDEOGAMES vs monkaS ?","options":["VIDEOGAMES wins","monkaS wins","temmieDank wuh"],"totals":[0,0,0],"totalvotes":0}`

	pStart, ok := parseDggPollFrame(startFrame, recvStart)
	if !ok {
		t.Fatalf("expected POLLSTART to parse")
	}
	if pStart.Completed {
		t.Errorf("expected Completed=false for POLLSTART")
	}
	if pStart.Question != "VIDEOGAMES vs monkaS ?" {
		t.Errorf("unexpected question: %q", pStart.Question)
	}
	if pStart.StartedBy != "Fajosu" || pStart.DurationMs != 30000 {
		t.Errorf("unexpected metadata: startedBy=%q durationMs=%d", pStart.StartedBy, pStart.DurationMs)
	}
	if pStart.EndMs-pStart.StartMs != 30000 {
		t.Errorf("expected endMs - startMs == 30000, got %d", pStart.EndMs-pStart.StartMs)
	}

	recvStop := time.Date(2026, 12, 16, 5, 6, 38, 0, time.UTC)
	stopFrame := `POLLSTOP {"canvote":false,"myvote":0,"nick":"Fajosu","weighted":true,"start":"2026-12-16T05:06:08Z","now":"2026-12-16T05:06:38Z","time":30000,"question":"VIDEOGAMES vs monkaS ?","options":["VIDEOGAMES wins","monkaS wins","temmieDank wuh"],"totals":[89,50,45],"totalvotes":184}`

	pStop, ok := parseDggPollFrame(stopFrame, recvStop)
	if !ok {
		t.Fatalf("expected POLLSTOP to parse")
	}
	if !pStop.Completed || !pStop.Weighted {
		t.Errorf("expected Completed=true and Weighted=true")
	}
	if pStop.ID != pStart.ID {
		t.Errorf("expected POLLSTOP ID (%s) to match POLLSTART ID (%s)", pStop.ID, pStart.ID)
	}
	if pStop.TotalVotes != 184 || len(pStop.Votes) != 3 || pStop.Votes[0] != 89 || pStop.Votes[1] != 50 || pStop.Votes[2] != 45 {
		t.Errorf("unexpected votes: total=%d votes=%v", pStop.TotalVotes, pStop.Votes)
	}
}

func TestParseDggPollFrame_IgnoresNonPollFrames(t *testing.T) {
	if _, ok := parseDggPollFrame(`MSG {"nick":"test","data":"hi"}`, time.Now()); ok {
		t.Errorf("expected MSG frame to be ignored")
	}
	if _, ok := parseDggPollFrame(`POLLSTART {"question":"","options":[]}`, time.Now()); ok {
		t.Errorf("expected empty poll to be rejected")
	}
}
