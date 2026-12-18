package youtube

import "testing"

func TestSelectCaption(t *testing.T) {
	const id = "abcdefghijk"
	const base = "https://www.youtube.com/api/timedtext?v=" + id
	tracks := []captionTrack{
		{BaseURL: "https://example.com/api/timedtext?v=" + id, Language: "en"},
		{BaseURL: base + "x", Language: "en"},
		{BaseURL: "https://www.youtube.com/other?v=" + id, Language: "en"},
		{BaseURL: base + "&lang=de", Language: "de"},
		{BaseURL: base + "&lang=en&kind=asr", Language: "en", Kind: "asr"},
		{BaseURL: base + "&lang=en-US", Language: "en-US"},
	}
	if selectCaption(tracks[:3], id) != "" {
		t.Fatal("accepted unrelated caption URL")
	}
	for i := 3; i < len(tracks); i++ {
		if got := selectCaption(tracks[:i+1], id); got != tracks[i].BaseURL {
			t.Errorf("track %d: got %q", i, got)
		}
	}
}
