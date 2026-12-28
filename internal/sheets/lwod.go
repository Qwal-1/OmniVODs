package sheets

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

const DefaultLWODFolderID = "1aRv251i5bZIk223SDssmdvksKvrEYHdK"

// ErrNegativeCached is returned when an on-demand lookup hits an active negative cache entry.
// Callers must NOT re-mark or extend the negative cache on this error.
var ErrNegativeCached = errors.New("lwod lookup negative-cached")

type DriveEntry struct {
	ID       string
	Name     string
	MimeType string
}

type SheetTab struct {
	Name string
	GID  string
}

type ArchiveTab struct {
	Year      string
	MonthName string
	SheetID   string
	TabName   string
	GID       string
}

var yearFolderRe = regexp.MustCompile(`^\d{4}$`)

// ListAllArchiveTabs walks the LWOD Google Drive archive (YYYY -> monthly spreadsheets -> weekly tabs)
// and returns all non-landing tabs ordered newest-first.
func (r *LWODResolver) ListAllArchiveTabs(ctx context.Context) ([]ArchiveTab, error) {
	rootEntries, err := r.listDriveFolder(ctx, r.rootFolderID)
	if err != nil {
		return nil, err
	}

	var yearFolders []DriveEntry
	for _, e := range rootEntries {
		name := strings.TrimSpace(e.Name)
		if strings.Contains(e.MimeType, "folder") && yearFolderRe.MatchString(name) {
			yearFolders = append(yearFolders, DriveEntry{ID: e.ID, Name: name, MimeType: e.MimeType})
		}
	}
	sort.Slice(yearFolders, func(i, j int) bool {
		return yearFolders[i].Name > yearFolders[j].Name
	})

	var tabs []ArchiveTab
	for _, yf := range yearFolders {
		if ctx.Err() != nil {
			return tabs, ctx.Err()
		}
		monthEntries, err := r.listDriveFolder(ctx, yf.ID)
		if err != nil {
			continue
		}
		var monthSheets []DriveEntry
		for _, me := range monthEntries {
			if strings.Contains(me.MimeType, "spreadsheet") {
				monthSheets = append(monthSheets, me)
			}
		}
		sort.Slice(monthSheets, func(i, j int) bool {
			return monthSheets[i].Name > monthSheets[j].Name
		})

		for _, ms := range monthSheets {
			if ctx.Err() != nil {
				return tabs, ctx.Err()
			}
			sheetTabs, err := r.listSheetTabs(ctx, ms.ID)
			if err != nil {
				continue
			}
			// Reverse tab order so later weeks in the month are processed first.
			for i := len(sheetTabs) - 1; i >= 0; i-- {
				st := sheetTabs[i]
				if strings.Contains(strings.ToLower(st.Name), "landing") {
					continue
				}
				tabs = append(tabs, ArchiveTab{
					Year:      yf.Name,
					MonthName: ms.Name,
					SheetID:   ms.ID,
					TabName:   st.Name,
					GID:       st.GID,
				})
			}
		}
	}
	return tabs, nil
}

type LWODResolver struct {
	rootFolderID string
	client       *http.Client

	mu           sync.Mutex
	folderCache  map[string]cachedFolder
	tabCache     map[string]cachedTabs
	negativeHit  map[string]time.Time
}

type cachedFolder struct {
	entries []DriveEntry
	expiry  time.Time
}

type cachedTabs struct {
	tabs   []SheetTab
	expiry time.Time
}

func NewLWODResolver(rootFolderID string, client *http.Client) *LWODResolver {
	if rootFolderID == "" {
		rootFolderID = DefaultLWODFolderID
	}
	if client == nil {
		client = &http.Client{Timeout: 25 * time.Second}
	}
	return &LWODResolver{
		rootFolderID: rootFolderID,
		client:       client,
		folderCache:  make(map[string]cachedFolder),
		tabCache:     make(map[string]cachedTabs),
		negativeHit:  make(map[string]time.Time),
	}
}

var (
	tabPushRe   = regexp.MustCompile(`items\.push\(\{name:\s*"([^"]+)",\s*pageUrl:\s*"[^"]+",\s*gid:\s*"([0-9]+)"`)
	weekRangeRe = regexp.MustCompile(`(\d{1,2})/(\d{1,2})\s*-\s*(\d{1,2})/(\d{1,2})`)
)

type resolvedTab struct {
	sheetID string
	gid     string
}

// resolveTabsForDate navigates Root Folder -> YYYY -> MM Month YYYY -> matching weekly tab(s)
// for a single date without fetching any CSVs.
func (r *LWODResolver) resolveTabsForDate(ctx context.Context, t time.Time) ([]resolvedTab, error) {
	yearStr := fmt.Sprintf("%04d", t.Year())
	monthPrefix := fmt.Sprintf("%02d ", int(t.Month()))
	monthName := strings.ToLower(t.Month().String())

	// 1. Find year folder in root Drive folder
	rootEntries, err := r.listDriveFolder(ctx, r.rootFolderID)
	if err != nil {
		return nil, err
	}
	var yearFolderID string
	for _, e := range rootEntries {
		if strings.TrimSpace(e.Name) == yearStr && strings.Contains(e.MimeType, "folder") {
			yearFolderID = e.ID
			break
		}
	}
	if yearFolderID == "" {
		return nil, nil
	}

	// 2. Find monthly spreadsheet in year folder
	yearEntries, err := r.listDriveFolder(ctx, yearFolderID)
	if err != nil {
		return nil, err
	}
	var sheetID string
	for _, e := range yearEntries {
		if !strings.Contains(e.MimeType, "spreadsheet") {
			continue
		}
		lower := strings.ToLower(e.Name)
		if strings.HasPrefix(e.Name, monthPrefix) || strings.Contains(lower, monthName) {
			sheetID = e.ID
			break
		}
	}
	if sheetID == "" {
		return nil, nil
	}

	// 3. Discover weekly tabs on that monthly spreadsheet
	tabs, err := r.listSheetTabs(ctx, sheetID)
	if err != nil {
		return nil, err
	}

	// Pick matching weekly tab(s) for t.Day()/t.Month()
	var targetTabs []SheetTab
	for _, tab := range tabs {
		if tabMatchesDate(tab.Name, t) {
			targetTabs = append(targetTabs, tab)
		}
	}
	// Fallback: if no tab matched by range name, check all non-landing tabs (usually <= 5)
	if len(targetTabs) == 0 {
		for _, tab := range tabs {
			if !strings.Contains(strings.ToLower(tab.Name), "landing") {
				targetTabs = append(targetTabs, tab)
			}
		}
	}

	out := make([]resolvedTab, 0, len(targetTabs))
	for _, tab := range targetTabs {
		out = append(out, resolvedTab{sheetID: sheetID, gid: tab.GID})
	}
	return out, nil
}

// FindWeekVODsForDates resolves the weekly tabs covering all provided YYYY-MM-DD dates,
// deduplicates tabs by (sheetID, gid) so each tab is fetched at most once, and returns
// all parsed VODs. Used for rolling windows (e.g. 48h recent sync across weekly/monthly rollovers).
func (r *LWODResolver) FindWeekVODsForDates(ctx context.Context, isoDates []string) ([]ParsedVOD, error) {
	seen := make(map[resolvedTab]struct{})
	var uniqueTabs []resolvedTab
	var firstErr error

	for _, isoDate := range isoDates {
		t, err := time.Parse("2006-01-02", strings.TrimSpace(isoDate))
		if err != nil {
			if firstErr == nil {
				firstErr = fmt.Errorf("invalid vod date %q: %w", isoDate, err)
			}
			continue
		}
		tabs, err := r.resolveTabsForDate(ctx, t)
		if err != nil {
			if firstErr == nil {
				firstErr = err
			}
			continue
		}
		for _, tab := range tabs {
			if _, ok := seen[tab]; ok {
				continue
			}
			seen[tab] = struct{}{}
			uniqueTabs = append(uniqueTabs, tab)
		}
	}

	var parsedAll []ParsedVOD
	for _, tab := range uniqueTabs {
		parsed, err := FetchSheetCSV(ctx, r.client, tab.sheetID, tab.gid)
		if err != nil {
			if firstErr == nil {
				firstErr = err
			}
			continue
		}
		parsedAll = append(parsedAll, parsed...)
	}
	shareLinkedVideoIDs(parsedAll)
	if len(parsedAll) == 0 && firstErr != nil {
		return nil, firstErr
	}
	return parsedAll, firstErr
}

// FindWeekVODsForDate navigates Root Folder -> YYYY -> MM Month YYYY -> matching weekly tab(s)
// and returns all parsed VODs from the weekly tab(s) covering isoDate (YYYY-MM-DD).
// On an active negative cache hit, returns ErrNegativeCached without extending the expiry.
func (r *LWODResolver) FindWeekVODsForDate(ctx context.Context, cacheKey string, isoDate string) ([]ParsedVOD, error) {
	t, err := time.Parse("2006-01-02", strings.TrimSpace(isoDate))
	if err != nil {
		return nil, fmt.Errorf("invalid vod date %q: %w", isoDate, err)
	}

	if cacheKey != "" && r.isNegativeCached(cacheKey) {
		return nil, ErrNegativeCached
	}

	targetTabs, err := r.resolveTabsForDate(ctx, t)
	if err != nil {
		return nil, err
	}
	if len(targetTabs) == 0 {
		r.markNegative(cacheKey)
		return nil, nil
	}

	var parsedAll []ParsedVOD
	var firstFetchErr error
	for _, tab := range targetTabs {
		parsed, err := FetchSheetCSV(ctx, r.client, tab.sheetID, tab.gid)
		if err != nil {
			if firstFetchErr == nil {
				firstFetchErr = err
			}
			continue
		}
		parsedAll = append(parsedAll, parsed...)
	}
	shareLinkedVideoIDs(parsedAll)

	// Preserve successfully fetched rows alongside any partial-fetch error so callers can
	// import what succeeded without negative-caching an inconclusive miss.
	if firstFetchErr != nil {
		return parsedAll, firstFetchErr
	}

	// Only cache a confirmed miss when all candidate tabs fetched cleanly.
	if len(parsedAll) == 0 {
		r.markNegative(cacheKey)
	}
	return parsedAll, nil
}

func (r *LWODResolver) MarkNotFound(cacheKey string) {
	r.markNegative(cacheKey)
}

func (r *LWODResolver) NegativeExpiry(cacheKey string) (time.Time, bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	exp, ok := r.negativeHit[cacheKey]
	return exp, ok
}

func (r *LWODResolver) isNegativeCached(key string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	exp, ok := r.negativeHit[key]
	return ok && time.Now().Before(exp)
}

func (r *LWODResolver) markNegative(key string) {
	if key == "" {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	r.negativeHit[key] = time.Now().Add(15 * time.Minute)
}

func (r *LWODResolver) listDriveFolder(ctx context.Context, folderID string) ([]DriveEntry, error) {
	r.mu.Lock()
	if c, ok := r.folderCache[folderID]; ok && time.Now().Before(c.expiry) {
		r.mu.Unlock()
		return c.entries, nil
	}
	r.mu.Unlock()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://drive.google.com/drive/folders/"+folderID, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")

	resp, err := r.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("fetch drive folder %s: %w", folderID, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("drive folder %s returned %d", folderID, resp.StatusCode)
	}
	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, err
	}

	s := strings.NewReplacer(`\x22`, `"`, `\x5b`, `[`, `\x5d`, `]`, `\/`, `/`).Replace(string(raw))
	pattern := fmt.Sprintf(`"([A-Za-z0-9_-]{25,45})",\["%s"\],"([^"]+)","([^"]+)"`, regexp.QuoteMeta(folderID))
	re := regexp.MustCompile(pattern)
	matches := re.FindAllStringSubmatch(s, -1)

	seen := make(map[string]struct{}, len(matches))
	entries := make([]DriveEntry, 0, len(matches))
	for _, m := range matches {
		if _, dup := seen[m[1]]; dup {
			continue
		}
		seen[m[1]] = struct{}{}
		entries = append(entries, DriveEntry{
			ID:       m[1],
			Name:     m[2],
			MimeType: m[3],
		})
	}

	r.mu.Lock()
	r.folderCache[folderID] = cachedFolder{entries: entries, expiry: time.Now().Add(6 * time.Hour)}
	r.mu.Unlock()
	return entries, nil
}

func (r *LWODResolver) listSheetTabs(ctx context.Context, sheetID string) ([]SheetTab, error) {
	r.mu.Lock()
	if c, ok := r.tabCache[sheetID]; ok && time.Now().Before(c.expiry) {
		r.mu.Unlock()
		return c.tabs, nil
	}
	r.mu.Unlock()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://docs.google.com/spreadsheets/d/"+sheetID+"/htmlview", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "omnivods/1.0")

	resp, err := r.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("fetch sheet htmlview %s: %w", sheetID, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("sheet htmlview %s returned %d", sheetID, resp.StatusCode)
	}
	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, err
	}

	matches := tabPushRe.FindAllStringSubmatch(string(raw), -1)
	tabs := make([]SheetTab, 0, len(matches))
	for _, m := range matches {
		tabs = append(tabs, SheetTab{
			Name: strings.ReplaceAll(m[1], `\/`, `/`),
			GID:  m[2],
		})
	}

	r.mu.Lock()
	r.tabCache[sheetID] = cachedTabs{tabs: tabs, expiry: time.Now().Add(30 * time.Minute)}
	r.mu.Unlock()
	return tabs, nil
}

func tabMatchesDate(tabName string, t time.Time) bool {
	m := weekRangeRe.FindStringSubmatch(tabName)
	if len(m) != 5 {
		return false
	}
	d1, _ := strconv.Atoi(m[1])
	m1, _ := strconv.Atoi(m[2])
	d2, _ := strconv.Atoi(m[3])
	m2, _ := strconv.Atoi(m[4])
	if m1 < 1 || m1 > 12 || m2 < 1 || m2 > 12 {
		return false
	}
	start := time.Date(t.Year(), time.Month(m1), d1, 0, 0, 0, 0, time.UTC)
	end := time.Date(t.Year(), time.Month(m2), d2, 23, 59, 59, 0, time.UTC)
	if end.Before(start) {
		// Handles week crossing Dec -> Jan (e.g. "29/12 - 4/1").
		if t.Month() == time.Month(m2) {
			start = start.AddDate(-1, 0, 0)
		} else {
			end = end.AddDate(1, 0, 0)
		}
	}
	target := time.Date(t.Year(), t.Month(), t.Day(), 12, 0, 0, 0, time.UTC)
	// Allow +-1 day buffer for timezone differences (Miami vs UTC)
	return !target.Before(start.AddDate(0, 0, -1)) && !target.After(end.AddDate(0, 0, 1))
}
