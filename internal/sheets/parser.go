package sheets

import (
	"context"
	"encoding/csv"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/Qwal-1/omnivods/internal/db"
)

type ParsedVOD struct {
	VOD      db.VOD
	Chapters []db.Chapter

	// Placeholder is set when the block's link is a stand-in such as https://youtu.be/TBD3.
	Placeholder bool
	// AmbiguousStart is set when another block on the same tab is a placeholder and starts within
	// placeholderStartGap, so start time alone cannot tell the two streams apart.
	AmbiguousStart bool
	// LinkedVideoIDs holds every real YouTube ID that owns a block on the tabs read together.
	// Those videos have their own chapters and must not receive a placeholder block's.
	LinkedVideoIDs map[string]struct{}
}

const placeholderStartGap = 10 * time.Minute

var (
	startTimeRe = regexp.MustCompile(`(?i)(\d{1,2}):(\d{2})\s*h`)
	tParamRe    = regexp.MustCompile(`[?&]t=(\d+)(?:[^0-9hms]|$)`)
	tParamHMSRe = regexp.MustCompile(`(?i)[?&]t=(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?`)
	hmsRe       = regexp.MustCompile(`^(\d{1,2}):(\d{2})(?::(\d{2}))?$`)
	ytIDRe      = regexp.MustCompile(`^[A-Za-z0-9_-]{11}$`)
)

func FetchSheetCSV(ctx context.Context, client *http.Client, sheetID, gid string) ([]ParsedVOD, error) {
	if client == nil {
		client = &http.Client{Timeout: 30 * time.Second}
	}
	exportURL := fmt.Sprintf(
		"https://docs.google.com/spreadsheets/d/%s/export?format=csv&gid=%s",
		url.PathEscape(sheetID),
		url.QueryEscape(gid),
	)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, exportURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "omnivods/1.0")

	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("fetch sheet %s: %w", sheetID, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("sheet %s returned status %d", sheetID, resp.StatusCode)
	}
	parsed, err := ParseCSV(resp.Body)
	if err != nil {
		return nil, err
	}
	for i := range parsed {
		parsed[i].VOD.SheetID = sheetID
		parsed[i].VOD.SheetGID = gid
	}
	return parsed, nil
}

func ParseCSV(r io.Reader) ([]ParsedVOD, error) {
	cr := csv.NewReader(r)
	cr.FieldsPerRecord = -1
	cr.LazyQuotes = true

	miamiLoc, err := time.LoadLocation("America/New_York")
	if err != nil {
		// Fallback to UTC-5 if tzdata is missing in a test environment.
		miamiLoc = time.FixedZone("EST", -5*3600)
	}

	var results []ParsedVOD
	var current *ParsedVOD

	linkedVideoIDs := make(map[string]struct{})
	var placeholderStarts []int64

	flush := func() {
		if current != nil {
			// Record blocks before empty templates are dropped, since a neighbour without chapters
			// still makes a placeholder's start time ambiguous.
			current.Placeholder = strings.HasPrefix(current.VOD.ID, "lwod:placeholder:")
			if current.Placeholder && current.VOD.SheetStartMs != nil {
				placeholderStarts = append(placeholderStarts, *current.VOD.SheetStartMs)
			}
			if current.VOD.Source == "youtube" && current.VOD.ExternalID != "" {
				linkedVideoIDs[current.VOD.ExternalID] = struct{}{}
			}
		}
		if current != nil && current.VOD.ExternalID != "" {
			if current.VOD.Source == "lwod_mirror" && len(current.Chapters) == 0 {
				current = nil
				return
			}
			if isPlaceholderTitle(current.VOD.Title) {
				current.VOD.Title = ""
			}
			if current.VOD.Title == "" && current.VOD.Date != "" {
				current.VOD.Title = fmt.Sprintf("Destiny VOD (%s)", current.VOD.Date)
			}
			results = append(results, *current)
		}
		current = nil
	}

	// Default column indices match the 2025-2026 LWOD layout; dynamically updated when a header row is seen.
	dateIdx := 1
	tsIdx := 2
	lenIdx := 3
	gameIdx := -1
	subjIdx := 4
	topicIdx := 5
	linkIdx := 6
	tIdx := 7

	rowNum := 0
	for {
		rec, err := cr.Read()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, fmt.Errorf("read csv: %w", err)
		}
		rowNum++

		col := func(i int) string {
			if i < 0 || i >= len(rec) {
				return ""
			}
			return strings.TrimSpace(strings.ReplaceAll(rec[i], "\u00a0", " "))
		}

		// Detect table header row and adapt column indices for 2020-2026 LWOD layouts.
		if isHeaderRow(rec) {
			dIdx, tStartIdx, lIdx, gIdx, sIdx, topIdx, lnkIdx, tParamIdx := detectHeaderColumns(rec)
			if dIdx >= 0 {
				dateIdx = dIdx
			}
			if tStartIdx >= 0 {
				tsIdx = tStartIdx
			}
			if lIdx >= 0 {
				lenIdx = lIdx
			}
			gameIdx = gIdx
			subjIdx = sIdx
			if topIdx >= 0 {
				topicIdx = topIdx
			}
			if lnkIdx >= 0 {
				linkIdx = lnkIdx
			}
			tIdx = tParamIdx
			continue
		}

		dateCol := col(dateIdx)
		tsCol := col(tsIdx)
		lenCol := col(lenIdx)
		subjCol := col(subjIdx)
		if subjCol == "" && gameIdx >= 0 {
			subjCol = col(gameIdx)
		}
		topicCol := col(topicIdx)
		linkCol := col(linkIdx)
		tCol := col(tIdx)

		// Case 1: VOD header row — has a bare VOD link in linkCol (no timestamp/length/subject/topic/date and no ?t=<sec>)
		if dateCol == "" && tsCol == "" && lenCol == "" && subjCol == "" && topicCol == "" && linkCol != "" {
			_, hasLinkT := parseTParam(linkCol)
			_, hasColT := parseTParam(tCol)
			lowerLink := strings.ToLower(linkCol)
			if !hasLinkT && !hasColT {
				if strings.Contains(lowerLink, "youtu.be/") || strings.Contains(lowerLink, "youtube.com/") {
					flush()
					if ytID := ExtractYouTubeID(linkCol); ytID != "" {
						current = &ParsedVOD{
							VOD: db.VOD{
								ID:           "yt:" + ytID,
								Source:       "youtube",
								ExternalID:   ytID,
								ThumbnailURL: fmt.Sprintf("https://i.ytimg.com/vi/%s/hqdefault.jpg", ytID),
								SheetRow:     rowNum,
							},
						}
					} else {
						// Placeholder YouTube link (e.g. https://youtu.be/TBD3) where chapters are logged
						// before the final video ID is pasted. Treat as lwod_mirror so sync can attach
						// chapters to a matching canonical upload without creating a bogus standalone VOD.
						current = &ParsedVOD{
							VOD: db.VOD{
								ID:         fmt.Sprintf("lwod:placeholder:%d:%s", rowNum, linkCol),
								Source:     "lwod_mirror",
								ExternalID: linkCol,
								SheetRow:   rowNum,
							},
						}
					}
					continue
				}
				if strings.Contains(lowerLink, "odysee.com/") ||
					strings.Contains(lowerLink, "rumble.com/") ||
					strings.Contains(lowerLink, "kick.com/") ||
					strings.Contains(lowerLink, "twitch.tv/") {
					flush()
					current = &ParsedVOD{
						VOD: db.VOD{
							ID:         "lwod:" + linkCol,
							Source:     "lwod_mirror",
							ExternalID: linkCol,
							SheetRow:   rowNum,
						},
					}
					continue
				}
			}
		}

		// Case 2: Stream metadata row — has Date in dateCol, Title in tsCol, optional "Start time: HH:MMh Miami Steve" in linkCol
		if dateCol != "" && !strings.EqualFold(dateCol, "Date") {
			isoDate, parsedTime := parseSheetDate(dateCol)
			if isoDate != "" {
				// If the previous VOD already has a date or chapters (e.g. 2022 sheets without bare-link separator rows),
				// flush it before starting this new stream.
				if current != nil && (current.VOD.Date != "" || len(current.Chapters) > 0) {
					flush()
				}
				if current == nil {
					// Occasionally a metadata row appears before a link row (or link only appears on chapter rows).
					current = &ParsedVOD{
						VOD: db.VOD{Source: "youtube", SheetRow: rowNum},
					}
				}
				current.VOD.Date = isoDate
				if tsCol != "" {
					current.VOD.Title = tsCol
				}
				if linkCol != "" {
					if startMs := parseMiamiStartTime(parsedTime, linkCol, miamiLoc); startMs != nil {
						current.VOD.SheetStartMs = startMs
					}
				}
				continue
			}
		}

		// Case 3: Chapter row — has Timestamp (HH:MM:SS) in col 2, or non-zero ?t= in col 6/7.
		// Unfilled LWOD template rows have an empty Timestamp cell and formula-generated ?t=0, so ignore ?t=0 when tsCol is empty.
		startSec, ok := parseTimestampSec(tsCol)
		if !ok {
			if sec, ok2 := parseTParam(tCol); ok2 && sec > 0 {
				startSec = sec
				ok = true
			} else if sec, ok2 := parseTParam(linkCol); ok2 && sec > 0 {
				startSec = sec
				ok = true
			}
		}
		if !ok {
			continue
		}

		// Ensure we have a current VOD (in case header row was omitted, infer video ID from chapter link)
		if ytID := ExtractYouTubeID(linkCol); ytID != "" {
			if current == nil {
				current = &ParsedVOD{
					VOD: db.VOD{
						ID:           "yt:" + ytID,
						Source:       "youtube",
						ExternalID:   ytID,
						ThumbnailURL: fmt.Sprintf("https://i.ytimg.com/vi/%s/hqdefault.jpg", ytID),
						SheetRow:     rowNum,
					},
				}
			} else if current.VOD.ExternalID == "" || strings.HasPrefix(current.VOD.ID, "lwod:placeholder:") {
				current.VOD.ID = "yt:" + ytID
				current.VOD.Source = "youtube"
				current.VOD.ExternalID = ytID
				current.VOD.ThumbnailURL = fmt.Sprintf("https://i.ytimg.com/vi/%s/hqdefault.jpg", ytID)
			}
		}

		if current == nil || current.VOD.ExternalID == "" {
			continue
		}

		// Track duration from END marker or last chapter timestamp
		if startSec > current.VOD.DurationSec {
			current.VOD.DurationSec = startSec
		}

		// Skip pure END rows from clickable chapters list
		if strings.EqualFold(topicCol, "END") && (strings.EqualFold(lenCol, "N/A") || lenCol == "") {
			continue
		}

		if topicCol == "" && subjCol == "" {
			continue
		}

		current.Chapters = append(current.Chapters, db.Chapter{
			VODID:       current.VOD.ID,
			StartSec:    startSec,
			LengthLabel: lenCol,
			Subject:     subjCol,
			Topic:       topicCol,
			Position:    len(current.Chapters),
		})
	}

	flush()
	for i := range results {
		item := &results[i]
		item.LinkedVideoIDs = linkedVideoIDs
		if item.VOD.SheetStartMs == nil {
			continue
		}
		near := 0
		if item.Placeholder {
			near = -1 // do not count the block itself
		}
		for _, startMs := range placeholderStarts {
			gap := time.Duration(startMs-*item.VOD.SheetStartMs) * time.Millisecond
			if gap.Abs() <= placeholderStartGap {
				near++
			}
		}
		item.AmbiguousStart = near > 0
	}
	return results, nil
}

// shareLinkedVideoIDs lets blocks from several tabs see the videos linked on all of them.
func shareLinkedVideoIDs(items []ParsedVOD) {
	all := make(map[string]struct{})
	for _, item := range items {
		for id := range item.LinkedVideoIDs {
			all[id] = struct{}{}
		}
	}
	for i := range items {
		items[i].LinkedVideoIDs = all
	}
}

func ExtractYouTubeID(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	u, err := url.Parse(raw)
	if err != nil {
		return ""
	}
	host := strings.ToLower(u.Hostname())
	var id string
	switch host {
	case "youtu.be":
		id = strings.Trim(u.Path, "/")
		if idx := strings.IndexByte(id, '/'); idx >= 0 {
			id = id[:idx]
		}
	case "youtube.com", "www.youtube.com", "m.youtube.com":
		if v := u.Query().Get("v"); v != "" {
			id = v
		} else {
			parts := strings.Split(strings.Trim(u.Path, "/"), "/")
			if len(parts) >= 2 && (parts[0] == "embed" || parts[0] == "live" || parts[0] == "shorts") {
				id = parts[1]
			}
		}
	}
	if ytIDRe.MatchString(id) {
		return id
	}
	return ""
}

func parseSheetDate(s string) (string, time.Time) {
	s = strings.TrimSpace(s)
	layouts := []string{"02/01/06", "2/1/06", "02/01/2006", "2006-01-02"}
	for _, layout := range layouts {
		if t, err := time.Parse(layout, s); err == nil {
			return t.Format("2006-01-02"), t
		}
	}
	return "", time.Time{}
}

func parseMiamiStartTime(date time.Time, text string, loc *time.Location) *int64 {
	m := startTimeRe.FindStringSubmatch(text)
	if len(m) != 3 {
		return nil
	}
	hour, err1 := strconv.Atoi(m[1])
	min, err2 := strconv.Atoi(m[2])
	if err1 != nil || err2 != nil || hour > 23 || min > 59 {
		return nil
	}
	local := time.Date(date.Year(), date.Month(), date.Day(), hour, min, 0, 0, loc)
	ms := local.UTC().UnixMilli()
	return &ms
}

func parseTimestampSec(s string) (int, bool) {
	m := hmsRe.FindStringSubmatch(strings.TrimSpace(s))
	if len(m) == 0 {
		return 0, false
	}
	a, _ := strconv.Atoi(m[1])
	b, _ := strconv.Atoi(m[2])
	if m[3] != "" {
		c, _ := strconv.Atoi(m[3])
		return a*3600 + b*60 + c, true
	}
	return a*60 + b, true
}

func parseTParam(s string) (int, bool) {
	if m := tParamRe.FindStringSubmatch(s); len(m) == 2 {
		if v, err := strconv.Atoi(m[1]); err == nil {
			return v, true
		}
	}
	if m := tParamHMSRe.FindStringSubmatch(s); len(m) == 4 && (m[1] != "" || m[2] != "" || m[3] != "") {
		h, _ := strconv.Atoi(m[1])
		mn, _ := strconv.Atoi(m[2])
		sec, _ := strconv.Atoi(m[3])
		return h*3600 + mn*60 + sec, true
	}
	return 0, false
}

func isHeaderRow(rec []string) bool {
	hasDate := false
	hasTS := false
	for _, cell := range rec {
		c := strings.ToLower(strings.TrimSpace(strings.ReplaceAll(cell, "\u00a0", " ")))
		if c == "date" {
			hasDate = true
		}
		if c == "timestamp" || c == "start time" {
			hasTS = true
		}
	}
	return hasDate && hasTS
}

func detectHeaderColumns(rec []string) (dateIdx, tsIdx, lenIdx, gameIdx, subjIdx, topicIdx, linkIdx, tIdx int) {
	dateIdx, tsIdx, lenIdx, gameIdx, subjIdx, topicIdx, linkIdx, tIdx = -1, -1, -1, -1, -1, -1, -1, -1
	for i, cell := range rec {
		c := strings.ToLower(strings.TrimSpace(strings.ReplaceAll(cell, "\u00a0", " ")))
		switch {
		case c == "date":
			dateIdx = i
		case c == "timestamp" || c == "start time":
			tsIdx = i
		case c == "length" || c == "duration":
			lenIdx = i
		case c == "game":
			gameIdx = i
		case c == "subject":
			subjIdx = i
		case c == "topic":
			topicIdx = i
		case c == "?t=" || c == "t=":
			tIdx = i
		case strings.Contains(c, "youtube"):
			linkIdx = i
		case linkIdx == -1 && (c == "link to vod" || strings.Contains(c, "vod")):
			if !strings.Contains(c, "twitch") {
				linkIdx = i
			}
		}
	}
	return
}

var tbdTitleRe = regexp.MustCompile(`(?i)^tbd\d*$`)

func isPlaceholderTitle(s string) bool {
	s = strings.TrimSpace(s)
	if s == "" {
		return true
	}
	if tbdTitleRe.MatchString(s) {
		return true
	}
	return strings.HasPrefix(s, "Destiny VOD (")
}
