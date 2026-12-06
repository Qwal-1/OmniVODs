package youtube

import "testing"

func TestParseStoryboardSpec(t *testing.T) {
	raw := `https://i.ytimg.com/sb/TC9aCZr1yXI/storyboard3_L$L/$N.jpg?sqp=-oaymwENSDfyq4qpAwVwAcABBqLzl_8DBgjr5unUBg==|48#27#100#10#10#0#default#rs$AOn4CLC91v_p3xukM1eyh6BjVYk0phZfnw|80#45#418#10#10#10000#M$M#rs$AOn4CLBMR8f9Po3WhSlOqzmj7ptCP8HS_A|160#90#418#5#5#10000#M$M#rs$AOn4CLBUXNHnVpNHLaJJq6tx0uvwUuxtFg|320#180#418#3#3#10000#M$M#rs$AOn4CLARkEdbiVsneMUuEHq3bi-tgU_3MQ`

	sb, err := ParseStoryboardSpec(raw, 4160)
	if err != nil {
		t.Fatalf("ParseStoryboardSpec error: %v", err)
	}
	if sb.TileWidth != 160 || sb.TileHeight != 90 {
		t.Errorf("got tile %dx%d, want 160x90", sb.TileWidth, sb.TileHeight)
	}
	if sb.Cols != 5 || sb.Rows != 5 || sb.Count != 418 || sb.IntervalSec != 10 {
		t.Errorf("unexpected grid/interval: %+v", sb)
	}
	wantURL := "https://i.ytimg.com/sb/TC9aCZr1yXI/storyboard3_L2/M{index}.jpg?sqp=-oaymwENSDfyq4qpAwVwAcABBqLzl_8DBgjr5unUBg==&sigh=rs$AOn4CLBUXNHnVpNHLaJJq6tx0uvwUuxtFg"
	if sb.URLTemplate != wantURL {
		t.Errorf("URLTemplate = %q, want %q", sb.URLTemplate, wantURL)
	}
}
