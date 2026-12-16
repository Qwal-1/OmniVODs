package api

import (
	"encoding/json"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/Qwal-1/omnivods/internal/db"
)

type rawDggPollPayload struct {
	Nick       string          `json:"nick"`
	Weighted   bool            `json:"weighted"`
	Start      json.RawMessage `json:"start"`
	Now        json.RawMessage `json:"now"`
	Time       int             `json:"time"`
	Question   string          `json:"question"`
	Options    []string        `json:"options"`
	Totals     []int           `json:"totals"`
	TotalVotes int             `json:"totalvotes"`
}

func parseFlexibleTimeMs(raw json.RawMessage) (int64, bool) {
	s := strings.TrimSpace(string(raw))
	if s == "" || s == "null" {
		return 0, false
	}
	if strings.HasPrefix(s, "\"") {
		var str string
		if err := json.Unmarshal(raw, &str); err != nil {
			return 0, false
		}
		str = strings.TrimSpace(str)
		if str == "" {
			return 0, false
		}
		for _, layout := range []string{time.RFC3339Nano, time.RFC3339} {
			if t, err := time.Parse(layout, str); err == nil {
				return t.UnixMilli(), true
			}
		}
		return 0, false
	}
	var num int64
	if err := json.Unmarshal(raw, &num); err != nil || num <= 0 {
		return 0, false
	}
	if num < 10_000_000_000 {
		return num * 1000, true
	}
	return num, true
}

// parseDggPollFrame parses a DGG chat WebSocket POLLSTART or POLLSTOP text frame.
func parseDggPollFrame(frame string, receivedAt time.Time) (*db.DggPoll, bool) {
	var completed bool
	var raw string
	switch {
	case strings.HasPrefix(frame, "POLLSTART "):
		completed = false
		raw = strings.TrimSpace(frame[len("POLLSTART "):])
	case strings.HasPrefix(frame, "POLLSTOP "):
		completed = true
		raw = strings.TrimSpace(frame[len("POLLSTOP "):])
	default:
		return nil, false
	}

	var p rawDggPollPayload
	if err := json.Unmarshal([]byte(raw), &p); err != nil {
		return nil, false
	}
	question := strings.TrimSpace(p.Question)
	if question == "" || len(p.Options) == 0 {
		return nil, false
	}

	durationMs := p.Time
	if durationMs > 0 && durationMs < 1000 {
		durationMs *= 1000
	}

	startMs, ok := parseFlexibleTimeMs(p.Start)
	if !ok {
		if nowMs, okNow := parseFlexibleTimeMs(p.Now); okNow {
			if completed && durationMs > 0 {
				startMs = nowMs - int64(durationMs)
			} else {
				startMs = nowMs
			}
		} else {
			if completed && durationMs > 0 {
				startMs = receivedAt.UnixMilli() - int64(durationMs)
			} else {
				startMs = receivedAt.UnixMilli()
			}
		}
	}

	endMs := startMs + int64(durationMs)
	if completed {
		if nowMs, okNow := parseFlexibleTimeMs(p.Now); okNow && nowMs >= startMs {
			endMs = nowMs
		} else if recvMs := receivedAt.UnixMilli(); recvMs >= startMs {
			endMs = recvMs
		}
		if durationMs <= 0 && endMs > startMs {
			durationMs = int(endMs - startMs)
		}
	} else if endMs <= startMs {
		endMs = startMs + 30_000
	}

	votes := make([]int, len(p.Options))
	sumVotes := 0
	for i := 0; i < len(votes) && i < len(p.Totals); i++ {
		if p.Totals[i] > 0 {
			votes[i] = p.Totals[i]
			sumVotes += p.Totals[i]
		}
	}
	totalVotes := p.TotalVotes
	if sumVotes > totalVotes {
		totalVotes = sumVotes
	}

	return &db.DggPoll{
		ID:         strconv.FormatInt(startMs, 10),
		Question:   question,
		Options:    p.Options,
		Votes:      votes,
		TotalVotes: totalVotes,
		Weighted:   p.Weighted,
		StartedBy:  strings.TrimSpace(p.Nick),
		DurationMs: durationMs,
		StartMs:    startMs,
		EndMs:      endMs,
		Completed:  completed,
	}, true
}

func (s *Server) handleGetDggPolls(w http.ResponseWriter, r *http.Request) {
	startMs, err1 := strconv.ParseInt(strings.TrimSpace(r.URL.Query().Get("startMs")), 10, 64)
	endMs, err2 := strconv.ParseInt(strings.TrimSpace(r.URL.Query().Get("endMs")), 10, 64)
	if err1 != nil || err2 != nil || startMs <= 0 || endMs <= startMs {
		writeErr(w, http.StatusBadRequest, "valid startMs and endMs are required")
		return
	}
	const maxSpanMs = 24 * 60 * 60 * 1000
	if endMs-startMs > maxSpanMs {
		endMs = startMs + maxSpanMs
	}

	polls, err := s.store.GetDggPolls(r.Context(), startMs, endMs)
	if err != nil {
		slog.Warn("get dgg polls failed", "err", err)
		writeServerErr(w, http.StatusInternalServerError, "failed to load polls", err)
		return
	}
	if polls == nil {
		polls = []db.DggPoll{}
	}
	if endMs > time.Now().UnixMilli()-5*60*1000 {
		w.Header().Set("Cache-Control", "no-store")
	} else {
		w.Header().Set("Cache-Control", "public, max-age=120")
	}
	writeJSON(w, http.StatusOK, map[string]any{"polls": polls})
}
