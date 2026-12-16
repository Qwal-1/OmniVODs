package kick

import (
	"strings"
	"testing"
)

func TestBuildStitchedMasterManifest(t *testing.T) {
	part1 := []byte(`#EXTM3U
#EXT-X-VERSION:1
#EXT-X-MEDIA:LANGUAGE="en",AUTOSELECT=YES,FORCED=NO,TYPE=SUBTITLES,URI="https://cdn.example/p1/en.m3u8",GROUP-ID="subtitles",DEFAULT=NO,NAME="English"
#EXT-X-MEDIA:LANGUAGE="de",AUTOSELECT=YES,FORCED=NO,TYPE=SUBTITLES,URI="https://cdn.example/p1/de.m3u8",GROUP-ID="subtitles",DEFAULT=NO,NAME="German"
#EXT-X-STREAM-INF:CODECS="avc1.64002A,mp4a.40.2",RESOLUTION=1920x1080,SUBTITLES="subtitles",FRAME-RATE=60.0,BANDWIDTH=7081380
https://cdn.example/p1/0.m3u8
#EXT-X-STREAM-INF:CODECS="avc1.4D401F,mp4a.40.2",RESOLUTION=1280x720,SUBTITLES="subtitles",FRAME-RATE=60.0,BANDWIDTH=3579482
https://cdn.example/p1/1.m3u8
`)
	part2 := []byte(`#EXTM3U
#EXT-X-VERSION:1
#EXT-X-MEDIA:LANGUAGE="en",AUTOSELECT=YES,FORCED=NO,TYPE=SUBTITLES,URI="https://cdn.example/p2/en.m3u8",GROUP-ID="subtitles",DEFAULT=NO,NAME="English"
#EXT-X-STREAM-INF:CODECS="avc1.64002A,mp4a.40.2",RESOLUTION=1920x1080,SUBTITLES="subtitles",FRAME-RATE=60.0,BANDWIDTH=5900680
https://cdn.example/p2/0.m3u8
#EXT-X-STREAM-INF:CODECS="avc1.4D401F,mp4a.40.2",RESOLUTION=1280x720,SUBTITLES="subtitles",FRAME-RATE=60.0,BANDWIDTH=3575614
https://cdn.example/p2/1.m3u8
`)

	uuids := []string{"01a27b6b-66f0-7ab5-abe8-9b3ec06c2934", "01a27cde-09c0-721f-b1e6-8551719506ee"}
	out, err := BuildStitchedMasterManifest([][]byte{part1, part2}, uuids, "/api/kick/stitch/variant.m3u8")
	if err != nil {
		t.Fatalf("BuildStitchedMasterManifest failed: %v", err)
	}
	s := string(out)
	if !strings.Contains(s, "LANGUAGE=\"en\"") {
		t.Fatalf("expected common English subtitle track, got:\n%s", s)
	}
	if strings.Contains(s, "LANGUAGE=\"de\"") {
		t.Fatalf("did not expect non-common German subtitle track, got:\n%s", s)
	}
	if !strings.Contains(s, "/api/kick/stitch/variant.m3u8?uuids=01a27b6b-66f0-7ab5-abe8-9b3ec06c2934%2C01a27cde-09c0-721f-b1e6-8551719506ee&res=1080") {
		t.Fatalf("expected 1080p stitched variant URL, got:\n%s", s)
	}
	if !strings.Contains(s, "&res=720") {
		t.Fatalf("expected 720p stitched variant URL, got:\n%s", s)
	}
}

func TestBuildStitchedMediaPlaylist(t *testing.T) {
	pl1 := []byte(`#EXTM3U
#EXT-X-VERSION:3
#EXT-X-PLAYLIST-TYPE:EVENT
#EXT-X-TARGETDURATION:14
#EXT-X-MEDIA-SEQUENCE:0
#EXT-X-TWITCH-TOTAL-SECS:24212.351
#EXTINF:10.75,
https://stream.kick.com/p1/0.ts
#EXTINF:5.468,
https://stream.kick.com/p1/1937.ts
#EXT-X-ENDLIST
`)
	pl2 := []byte(`#EXTM3U
#EXT-X-VERSION:3
#EXT-X-PLAYLIST-TYPE:EVENT
#EXT-X-TARGETDURATION:13
#EXT-X-MEDIA-SEQUENCE:0
#EXT-X-TWITCH-TOTAL-SECS:8759.135
#EXTINF:12.5,
https://stream.kick.com/p2/0.ts
#EXT-X-ENDLIST
`)

	out, err := BuildStitchedMediaPlaylist([][]byte{pl1, pl2}, nil, false)
	if err != nil {
		t.Fatalf("BuildStitchedMediaPlaylist failed: %v", err)
	}
	s := string(out)
	if !strings.Contains(s, "#EXT-X-TARGETDURATION:14") {
		t.Fatalf("expected max target duration 14, got:\n%s", s)
	}
	if strings.Count(s, "#EXT-X-DISCONTINUITY\n") != 1 {
		t.Fatalf("expected exactly one #EXT-X-DISCONTINUITY marker, got:\n%s", s)
	}
	if strings.Count(s, "#EXT-X-ENDLIST") != 1 || !strings.HasSuffix(strings.TrimSpace(s), "#EXT-X-ENDLIST") {
		t.Fatalf("expected single trailing #EXT-X-ENDLIST, got:\n%s", s)
	}
	if !strings.Contains(s, "https://stream.kick.com/p1/1937.ts") || !strings.Contains(s, "https://stream.kick.com/p2/0.ts") {
		t.Fatalf("expected segments from both parts, got:\n%s", s)
	}

	// When last part is live, omit #EXT-X-ENDLIST
	liveOut, err := BuildStitchedMediaPlaylist([][]byte{pl1, pl2}, nil, true)
	if err != nil {
		t.Fatalf("live BuildStitchedMediaPlaylist failed: %v", err)
	}
	if strings.Contains(string(liveOut), "#EXT-X-ENDLIST") {
		t.Fatalf("expected no #EXT-X-ENDLIST when lastIsLive=true, got:\n%s", string(liveOut))
	}
}
