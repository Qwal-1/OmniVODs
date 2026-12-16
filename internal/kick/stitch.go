package kick

import (
	"bytes"
	"fmt"
	"math"
	"net/url"
	"strconv"
	"strings"
)

type MasterVariant struct {
	Height     int
	Resolution string
	Bandwidth  int
	FrameRate  string
	Codecs     string
	URI        string
}

type MasterSubtitle struct {
	Language string
	Name     string
	URI      string
}

type ParsedMaster struct {
	Variants  []MasterVariant
	Subtitles []MasterSubtitle
}

func ParseMasterManifest(data []byte) ParsedMaster {
	var out ParsedMaster
	lines := strings.Split(strings.ReplaceAll(string(data), "\r\n", "\n"), "\n")
	for i := 0; i < len(lines); i++ {
		line := strings.TrimSpace(lines[i])
		if line == "" {
			continue
		}
		if strings.HasPrefix(line, "#EXT-X-MEDIA:") {
			attrs := parseHLSAttrs(strings.TrimPrefix(line, "#EXT-X-MEDIA:"))
			if strings.EqualFold(attrs["TYPE"], "SUBTITLES") && attrs["URI"] != "" {
				lang := strings.ToLower(strings.TrimSpace(attrs["LANGUAGE"]))
				name := strings.TrimSpace(attrs["NAME"])
				if lang == "" {
					lang = strings.ToLower(name)
				}
				if name == "" {
					name = strings.ToUpper(lang)
				}
				if lang != "" {
					out.Subtitles = append(out.Subtitles, MasterSubtitle{
						Language: lang,
						Name:     name,
						URI:      attrs["URI"],
					})
				}
			}
			continue
		}
		if strings.HasPrefix(line, "#EXT-X-STREAM-INF:") {
			attrs := parseHLSAttrs(strings.TrimPrefix(line, "#EXT-X-STREAM-INF:"))
			uri := ""
			for j := i + 1; j < len(lines); j++ {
				next := strings.TrimSpace(lines[j])
				if next == "" {
					continue
				}
				if strings.HasPrefix(next, "#") {
					continue
				}
				uri = next
				i = j
				break
			}
			if uri == "" {
				continue
			}
			res := attrs["RESOLUTION"]
			height := parseResolutionHeight(res)
			bw, _ := strconv.Atoi(attrs["BANDWIDTH"])
			out.Variants = append(out.Variants, MasterVariant{
				Height:     height,
				Resolution: res,
				Bandwidth:  bw,
				FrameRate:  attrs["FRAME-RATE"],
				Codecs:     attrs["CODECS"],
				URI:        uri,
			})
		}
	}
	return out
}

func parseResolutionHeight(res string) int {
	_, hStr, ok := strings.Cut(strings.ToLower(strings.TrimSpace(res)), "x")
	if !ok {
		return 0
	}
	h, _ := strconv.Atoi(hStr)
	return h
}

func parseHLSAttrs(raw string) map[string]string {
	res := make(map[string]string)
	i := 0
	n := len(raw)
	for i < n {
		for i < n && (raw[i] == ',' || raw[i] == ' ' || raw[i] == '\t') {
			i++
		}
		keyStart := i
		for i < n && raw[i] != '=' && raw[i] != ',' {
			i++
		}
		if i >= n || raw[i] != '=' {
			break
		}
		key := strings.TrimSpace(raw[keyStart:i])
		i++ // skip '='
		var val string
		if i < n && raw[i] == '"' {
			i++ // skip opening quote
			valStart := i
			for i < n && raw[i] != '"' {
				i++
			}
			val = raw[valStart:i]
			if i < n && raw[i] == '"' {
				i++
			}
		} else {
			valStart := i
			for i < n && raw[i] != ',' {
				i++
			}
			val = strings.TrimSpace(raw[valStart:i])
		}
		if key != "" {
			res[strings.ToUpper(key)] = val
		}
	}
	return res
}

// BuildStitchedMasterManifest synthesizes an HLS master manifest that points each
// video rendition (and common subtitle track) to variantBaseURL for server-side
// discontinuity stitching across uuids.
func BuildStitchedMasterManifest(parts [][]byte, uuids []string, variantBaseURL string) ([]byte, error) {
	if len(parts) == 0 || len(parts) != len(uuids) {
		return nil, fmt.Errorf("mismatched manifest parts")
	}
	parsed := make([]ParsedMaster, len(parts))
	for i, raw := range parts {
		parsed[i] = ParseMasterManifest(raw)
		if len(parsed[i].Variants) == 0 {
			return nil, fmt.Errorf("kick manifest part %d has no video variants", i)
		}
	}

	// Collect subtitle languages available in every part.
	var commonSubs []MasterSubtitle
	for _, sub := range parsed[0].Subtitles {
		inAll := true
		for i := 1; i < len(parsed); i++ {
			found := false
			for _, other := range parsed[i].Subtitles {
				if other.Language == sub.Language {
					found = true
					break
				}
			}
			if !found {
				inAll = false
				break
			}
		}
		if inAll {
			commonSubs = append(commonSubs, sub)
		}
	}

	uuidsParam := url.QueryEscape(strings.Join(uuids, ","))
	var buf bytes.Buffer
	buf.WriteString("#EXTM3U\n")
	buf.WriteString("#EXT-X-VERSION:3\n")

	for _, sub := range commonSubs {
		subURI := fmt.Sprintf("%s?uuids=%s&sub=%s", variantBaseURL, uuidsParam, url.QueryEscape(sub.Language))
		fmt.Fprintf(&buf, "#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID=\"subtitles\",LANGUAGE=\"%s\",NAME=\"%s\",AUTOSELECT=YES,DEFAULT=NO,URI=\"%s\"\n",
			sub.Language, sub.Name, subURI)
	}

	seenHeight := make(map[int]bool)
	for _, v := range parsed[0].Variants {
		if v.Height > 0 && seenHeight[v.Height] {
			continue
		}
		if v.Height > 0 {
			seenHeight[v.Height] = true
		}
		var attrs []string
		if v.Bandwidth > 0 {
			attrs = append(attrs, fmt.Sprintf("BANDWIDTH=%d", v.Bandwidth))
		}
		if v.Resolution != "" {
			attrs = append(attrs, "RESOLUTION="+v.Resolution)
		}
		if v.Codecs != "" {
			attrs = append(attrs, fmt.Sprintf("CODECS=\"%s\"", v.Codecs))
		}
		if v.FrameRate != "" {
			attrs = append(attrs, "FRAME-RATE="+v.FrameRate)
		}
		if len(commonSubs) > 0 {
			attrs = append(attrs, "SUBTITLES=\"subtitles\"")
		}
		fmt.Fprintf(&buf, "#EXT-X-STREAM-INF:%s\n", strings.Join(attrs, ","))
		fmt.Fprintf(&buf, "%s?uuids=%s&res=%d\n", variantBaseURL, uuidsParam, v.Height)
	}

	return buf.Bytes(), nil
}

// ResolveVariantURI picks the variant URI from a Kick master manifest whose height
// matches targetHeight (or the closest available height if an exact match is absent).
func ResolveVariantURI(master []byte, targetHeight int) (string, error) {
	parsed := ParseMasterManifest(master)
	if len(parsed.Variants) == 0 {
		return "", fmt.Errorf("no video variants in manifest")
	}
	best := parsed.Variants[0]
	bestDiff := math.MaxInt
	for _, v := range parsed.Variants {
		if v.Height == targetHeight && targetHeight > 0 {
			return v.URI, nil
		}
		diff := v.Height - targetHeight
		if diff < 0 {
			diff = -diff
		}
		if diff < bestDiff {
			bestDiff = diff
			best = v
		}
	}
	return best.URI, nil
}

// ResolveSubtitleURI picks the subtitle playlist URI for lang from a Kick master manifest.
func ResolveSubtitleURI(master []byte, lang string) (string, error) {
	target := strings.ToLower(strings.TrimSpace(lang))
	parsed := ParseMasterManifest(master)
	for _, s := range parsed.Subtitles {
		if s.Language == target {
			return s.URI, nil
		}
	}
	return "", fmt.Errorf("subtitle language %q not found", lang)
}

// BuildStitchedMediaPlaylist concatenates multiple HLS media playlists into a single
// continuous playlist separated by #EXT-X-DISCONTINUITY markers.
func BuildStitchedMediaPlaylist(playlists [][]byte, baseURLs []string, lastIsLive bool) ([]byte, error) {
	if len(playlists) == 0 {
		return nil, fmt.Errorf("no media playlists to stitch")
	}

	maxTargetDur := 0
	for _, pl := range playlists {
		for _, rawLine := range strings.Split(strings.ReplaceAll(string(pl), "\r\n", "\n"), "\n") {
			line := strings.TrimSpace(rawLine)
			if strings.HasPrefix(line, "#EXT-X-TARGETDURATION:") {
				val, _ := strconv.Atoi(strings.TrimPrefix(line, "#EXT-X-TARGETDURATION:"))
				if val > maxTargetDur {
					maxTargetDur = val
				}
			}
		}
	}
	if maxTargetDur <= 0 {
		maxTargetDur = 14
	}

	var buf bytes.Buffer
	buf.WriteString("#EXTM3U\n")
	buf.WriteString("#EXT-X-VERSION:3\n")
	if lastIsLive {
		buf.WriteString("#EXT-X-PLAYLIST-TYPE:EVENT\n")
	} else {
		buf.WriteString("#EXT-X-PLAYLIST-TYPE:VOD\n")
	}
	fmt.Fprintf(&buf, "#EXT-X-TARGETDURATION:%d\n", maxTargetDur)
	buf.WriteString("#EXT-X-MEDIA-SEQUENCE:0\n")
	buf.WriteString("#EXT-X-DISCONTINUITY-SEQUENCE:0\n")

	for i, pl := range playlists {
		if i > 0 {
			buf.WriteString("#EXT-X-DISCONTINUITY\n")
		}
		var base *url.URL
		if i < len(baseURLs) && baseURLs[i] != "" {
			base, _ = url.Parse(baseURLs[i])
		}
		for _, rawLine := range strings.Split(strings.ReplaceAll(string(pl), "\r\n", "\n"), "\n") {
			line := strings.TrimSpace(rawLine)
			if line == "" {
				continue
			}
			if strings.HasPrefix(line, "#") {
				switch {
				case line == "#EXTM3U",
					strings.HasPrefix(line, "#EXT-X-VERSION:"),
					strings.HasPrefix(line, "#EXT-X-PLAYLIST-TYPE:"),
					strings.HasPrefix(line, "#EXT-X-TARGETDURATION:"),
					strings.HasPrefix(line, "#EXT-X-MEDIA-SEQUENCE:"),
					strings.HasPrefix(line, "#EXT-X-DISCONTINUITY-SEQUENCE:"),
					strings.HasPrefix(line, "#EXT-X-TWITCH-"),
					line == "#EXT-X-ENDLIST":
					continue
				default:
					buf.WriteString(line)
					buf.WriteByte('\n')
				}
				continue
			}
			resolved := line
			if base != nil && !strings.HasPrefix(line, "http://") && !strings.HasPrefix(line, "https://") {
				if ref, err := url.Parse(line); err == nil {
					resolved = base.ResolveReference(ref).String()
				}
			}
			buf.WriteString(resolved)
			buf.WriteByte('\n')
		}
	}

	if !lastIsLive {
		buf.WriteString("#EXT-X-ENDLIST\n")
	}
	return buf.Bytes(), nil
}
