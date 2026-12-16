package db

import "time"

const (
	DurationEstimate = iota
	DurationYouTubeListing
	DurationYouTubePlayer
)

type VOD struct {
	ID          string `json:"id"`
	Source      string `json:"source"` // "youtube" | "kick"
	ExternalID  string `json:"externalId"`
	Title       string `json:"title"`
	Date        string `json:"date"` // YYYY-MM-DD
	DurationSec int    `json:"durationSec"`
	// DurationSource ranks exact-video runtimes above estimates during writes.
	DurationSource  int        `json:"-"`
	ThumbnailURL    string     `json:"thumbnailUrl"`
	PlaybackURL     string     `json:"playbackUrl,omitempty"`
	SheetStartMs    *int64     `json:"sheetStartMs,omitempty"`
	KickStartMs     *int64     `json:"kickStartMs,omitempty"`
	KickVODID       string     `json:"kickVodId,omitempty"`
	KickVODIDs      []string   `json:"kickVodIds,omitempty"`
	ManualStartMs   *int64     `json:"manualStartMs,omitempty"`
	ManualOffsetSec int        `json:"manualOffsetSec"`
	WatchedSec      int        `json:"watchedSec"`
	Completed       bool       `json:"completed,omitempty"`
	LastWatchedAt   *time.Time `json:"lastWatchedAt,omitempty"`
	SheetID         string     `json:"sheetId,omitempty"`
	SheetGID        string     `json:"sheetGid,omitempty"`
	SheetRow        int        `json:"sheetRow,omitempty"`
	SheetURL        string     `json:"sheetUrl,omitempty"`
	FromYouTubeRSS  bool       `json:"fromYoutubeRss,omitempty"`
	ChapterCount    int        `json:"chapterCount"`
	CreatedAt       time.Time  `json:"createdAt"`
	UpdatedAt       time.Time  `json:"updatedAt"`
}

// BuildSheetURL returns a direct Google Sheets URL pointing to the VOD's tab and row if known.
func (v VOD) BuildSheetURL() string {
	if v.SheetID == "" {
		return ""
	}
	base := "https://docs.google.com/spreadsheets/d/" + v.SheetID + "/edit"
	if v.SheetGID != "" {
		base += "?gid=" + v.SheetGID + "#gid=" + v.SheetGID
		if v.SheetRow > 0 {
			base += "&range=B" + itoa(v.SheetRow)
		}
	} else if v.SheetRow > 0 {
		base += "#range=B" + itoa(v.SheetRow)
	}
	return base
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	var buf [20]byte
	i := len(buf)
	for n > 0 {
		i--
		buf[i] = byte('0' + n%10)
		n /= 10
	}
	return string(buf[i:])
}

// ResolvedChatStart returns the effective UTC epoch ms for t=0 of the VOD,
// along with which source provided it ("manual" | "kick" | "sheet" | "none").
func (v VOD) ResolvedChatStart() (*int64, string) {
	var base *int64
	source := "none"
	switch {
	case v.ManualStartMs != nil:
		base = v.ManualStartMs
		source = "manual"
	case v.KickStartMs != nil:
		base = v.KickStartMs
		source = "kick"
	case v.SheetStartMs != nil:
		base = v.SheetStartMs
		source = "sheet"
	}
	if base == nil {
		return nil, source
	}
	// Positive ManualOffsetSec delays chat (messages appear later in the VOD),
	// so the effective chat timestamp at t=0 is shifted earlier by ManualOffsetSec.
	val := *base - int64(v.ManualOffsetSec)*1000
	return &val, source
}

type Chapter struct {
	ID          int64  `json:"id"`
	VODID       string `json:"vodId"`
	StartSec    int    `json:"startSec"`
	LengthLabel string `json:"lengthLabel"`
	Subject     string `json:"subject"`
	Topic       string `json:"topic"`
	Position    int    `json:"position"`
}

type KickPart struct {
	UUID        string `json:"uuid"`
	StartMs     int64  `json:"startMs"`
	DurationSec int    `json:"durationSec"`
	IsLive      bool   `json:"isLive,omitempty"`
}

type KickVOD struct {
	UUID         string     `json:"uuid"`
	Slug         string     `json:"slug"`
	Title        string     `json:"title"`
	StartMs      int64      `json:"startMs"`
	DurationSec  int        `json:"durationSec"`
	ThumbnailURL string     `json:"thumbnailUrl"`
	SourceURL    string     `json:"sourceUrl,omitempty"`
	IsLive       bool       `json:"isLive,omitempty"`
	Parts        []KickPart `json:"parts,omitempty"`
	UpdatedAt    time.Time  `json:"updatedAt"`
}

type ChatCursor struct {
	TimestampMs int64
	ID          int64
}

type ChatMessage struct {
	ID          int64  `json:"id"`
	TimestampMs int64  `json:"timestamp"`
	Nick        string `json:"nick"`
	Flairs      string `json:"flairs"`
	Text        string `json:"text"`
	Provider    string `json:"-"`
}

type DggPoll struct {
	ID         string   `json:"id"`
	Question   string   `json:"question"`
	Options    []string `json:"options"`
	Votes      []int    `json:"votes"`
	TotalVotes int      `json:"totalVotes"`
	Weighted   bool     `json:"weighted"`
	StartedBy  string   `json:"startedBy"`
	DurationMs int      `json:"durationMs"`
	StartMs    int64    `json:"startMs"`
	EndMs      int64    `json:"endMs"`
	Completed  bool     `json:"completed"`
}

type VODListItem struct {
	VOD
	ChatStartMs     *int64    `json:"chatStartMs,omitempty"`
	StartTimeSource string    `json:"startTimeSource"`
	MatchedChapters []Chapter `json:"matchedChapters,omitempty"`
	LastChapter     *Chapter  `json:"lastChapter,omitempty"`
	LinkedKick      *KickVOD  `json:"linkedKick,omitempty"`
	IsLive          bool      `json:"isLive,omitempty"`
	ViewCount       *int64    `json:"viewCount,omitempty"`
}

type VODDetail struct {
	VOD
	ChatStartMs     *int64    `json:"chatStartMs,omitempty"`
	StartTimeSource string    `json:"startTimeSource"`
	HasPersonalSync bool      `json:"hasPersonalSync,omitempty"`
	Chapters        []Chapter `json:"chapters"`
	LinkedKick      *KickVOD  `json:"linkedKick,omitempty"`
	IsLive          bool      `json:"isLive,omitempty"`
}

type GuestProgressItem struct {
	VODID      string `json:"vodId"`
	WatchedSec int    `json:"watchedSec"`
	Completed  bool   `json:"completed,omitempty"`
}

type ListVODsParams struct {
	Query         string
	Source        string
	UserID        string
	IncludeStats  bool
	DateFrom      string
	DateTo        string
	Categories    []string
	HasChapters   bool
	HasChat       bool
	WatchStatus   string // "" | "unwatched" | "in_progress" | "watched"
	GuestProgress []GuestProgressItem
	Sort          string // "newest" (default) | "oldest" | "longest"
	Limit         int
	Offset        int
}

type SyncOverride struct {
	ManualOffsetSec *int
	ManualStartMs   *int64
	ClearManual     bool
}

type User struct {
	ID          string         `json:"id"`
	DisplayName string         `json:"displayName"`
	AvatarURL   string         `json:"avatarUrl,omitempty"`
	Preferences map[string]any `json:"preferences,omitempty"`
	CreatedAt   time.Time      `json:"createdAt"`
	UpdatedAt   time.Time      `json:"updatedAt"`
}

type SessionUser struct {
	User
	Provider       string    `json:"provider"`
	ProviderUserID string    `json:"providerUserId"`
	ExpiresAt      time.Time `json:"expiresAt"`
}

type ProgressMergeItem struct {
	VODID       string `json:"vodId"`
	WatchedSec  int    `json:"watchedSec"`
	Completed   bool   `json:"completed,omitempty"`
	UpdatedAtMs int64  `json:"updatedAtMs"`
}
