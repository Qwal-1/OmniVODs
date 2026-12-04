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
}

var (
	startTimeRe = regexp.MustCompile(`(?i)(\d{1,2}):(\d{2})\s*h`)
	tParamRe    = regexp.MustCompile(`[?&]t=(\d+)`)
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

	flush := func() {
		if current != nil && current.VOD.ExternalID != "" {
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
			if i >= len(rec) {
				return ""
			}
			return strings.TrimSpace(strings.ReplaceAll(rec[i], "\u00a0", " "))
		}

		dateCol := col(1)
		tsCol := col(2)
		lenCol := col(3)
		subjCol := col(4)
		topicCol := col(5)
		linkCol := col(6)
		tCol := col(7)

		// Skip table header row
		if strings.EqualFold(dateCol, "Date") && strings.EqualFold(tsCol, "Timestamp") {
			continue
		}

		// Case 1: VOD header row — has a bare YouTube link in col 6 (no timestamp/length/subject/topic/date and no ?t=<sec>)
		if dateCol == "" && tsCol == "" && lenCol == "" && subjCol == "" && topicCol == "" && linkCol != "" {
			_, hasLinkT := parseTParam(linkCol)
			_, hasColT := parseTParam(tCol)
			lowerLink := strings.ToLower(linkCol)
			if !hasLinkT && !hasColT && (strings.Contains(lowerLink, "youtu.be/") || strings.Contains(lowerLink, "youtube.com/")) {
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
				}
				continue
			}
		}

		// Case 2: Stream metadata row — has Date in col 1, Title in col 2, optional "Start time: HH:MMh Miami Steve" in col 6
		if dateCol != "" && !strings.EqualFold(dateCol, "Date") {
			isoDate, parsedTime := parseSheetDate(dateCol)
			if isoDate != "" {
				if current == nil {
					// Occasionally a metadata row might appear before a link row; we'll attach when chapters have links.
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
			} else if current.VOD.ExternalID == "" {
				current.VOD.ID = "yt:" + ytID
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
	return results, nil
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
	m := tParamRe.FindStringSubmatch(s)
	if len(m) != 2 {
		return 0, false
	}
	v, err := strconv.Atoi(m[1])
	if err != nil {
		return 0, false
	}
	return v, true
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
