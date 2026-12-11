package youtube

import "testing"

func TestSplitStreamPlayerDuration(t *testing.T) {
	const body = `"lengthSeconds":"19298"; var ytInitialPlayerResponse = {"videoDetails":{"videoId":"first","lengthSeconds":"2480"}};`
	if got := playerDuration(body, "first"); got != 2480 {
		t.Fatalf("first segment duration = %d", got)
	}
	if got := playerDuration(body, "restart"); got != 0 {
		t.Fatalf("accepted duration from different ID: %d", got)
	}
}
