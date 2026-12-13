package api

import (
	"bufio"
	"crypto/rand"
	"crypto/tls"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

const (
	dggLiveWSHost   = "live.destiny.gg"
	dggLiveWSAddr   = "live.destiny.gg:443"
	dggLiveWSPath   = "/"
	dggLiveIdleStop = 2 * time.Minute
)

type DggLiveResponse struct {
	Streams   json.RawMessage `json:"streams"`
	Hosting   json.RawMessage `json:"hosting"`
	Embeds    json.RawMessage `json:"embeds"`
	Connected bool            `json:"connected"`
	UpdatedAt time.Time       `json:"updatedAt"`
}

type dggLiveHub struct {
	mu         sync.Mutex
	streams    json.RawMessage
	hosting    json.RawMessage
	embeds     json.RawMessage
	connected  bool
	updatedAt  time.Time
	gotStreams bool
	gotEmbeds  bool
	hasData    bool
	readyCh    chan struct{}

	running  bool
	stopCh   chan struct{}
	idleStop *time.Timer
}

var globalDggLiveHub = &dggLiveHub{
	streams: json.RawMessage(`{}`),
	hosting: json.RawMessage(`null`),
	embeds:  json.RawMessage(`[]`),
	readyCh: make(chan struct{}),
}

func (h *dggLiveHub) ensureRunning() chan struct{} {
	h.mu.Lock()
	defer h.mu.Unlock()

	if h.idleStop != nil {
		h.idleStop.Reset(dggLiveIdleStop)
	} else {
		h.idleStop = time.AfterFunc(dggLiveIdleStop, h.stopIfIdle)
	}

	if !h.running {
		h.running = true
		h.stopCh = make(chan struct{})
		if !h.hasData {
			h.readyCh = make(chan struct{})
		}
		go h.runUpstream(h.stopCh)
	}
	return h.readyCh
}

func (h *dggLiveHub) stopIfIdle() {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.running {
		close(h.stopCh)
		h.running = false
		h.connected = false
		h.idleStop = nil
	}
}

func (h *dggLiveHub) snapshot() DggLiveResponse {
	h.mu.Lock()
	defer h.mu.Unlock()
	return DggLiveResponse{
		Streams:   h.streams,
		Hosting:   h.hosting,
		Embeds:    h.embeds,
		Connected: h.connected,
		UpdatedAt: h.updatedAt,
	}
}

func (h *dggLiveHub) markReadyLocked() {
	if !h.hasData {
		h.hasData = true
		close(h.readyCh)
	}
}

func (h *dggLiveHub) runUpstream(stopCh chan struct{}) {
	backoff := time.Second
	for {
		select {
		case <-stopCh:
			return
		default:
		}

		err := h.streamOnce(stopCh)

		h.mu.Lock()
		h.connected = false
		h.mu.Unlock()

		select {
		case <-stopCh:
			return
		default:
		}
		if err != nil {
			slog.Debug("dgg live feed upstream disconnected", "err", err)
		}
		select {
		case <-stopCh:
			return
		case <-time.After(backoff):
		}
		if backoff < 15*time.Second {
			backoff *= 2
		}
	}
}

func (h *dggLiveHub) streamOnce(stopCh chan struct{}) error {
	dialer := &net.Dialer{Timeout: 10 * time.Second}
	conn, err := tls.DialWithDialer(dialer, "tcp", dggLiveWSAddr, &tls.Config{
		ServerName: dggLiveWSHost,
		MinVersion: tls.VersionTLS12,
	})
	if err != nil {
		return err
	}
	defer conn.Close()

	done := make(chan struct{})
	defer close(done)
	go func() {
		select {
		case <-stopCh:
			_ = conn.Close()
		case <-done:
		}
	}()

	keyBytes := make([]byte, 16)
	if _, err := rand.Read(keyBytes); err != nil {
		return err
	}
	wsKey := base64.StdEncoding.EncodeToString(keyBytes)

	req := fmt.Sprintf(
		"GET %s HTTP/1.1\r\nHost: %s\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: %s\r\nSec-WebSocket-Version: 13\r\nOrigin: https://www.destiny.gg\r\nUser-Agent: OmniVODs/1.0\r\n\r\n",
		dggLiveWSPath, dggLiveWSHost, wsKey,
	)
	if _, err := io.WriteString(conn, req); err != nil {
		return err
	}

	br := bufio.NewReaderSize(conn, 32*1024)
	statusLine, err := br.ReadString('\n')
	if err != nil {
		return err
	}
	if !strings.Contains(statusLine, "101") {
		return fmt.Errorf("unexpected live ws status: %s", strings.TrimSpace(statusLine))
	}
	for {
		line, err := br.ReadString('\n')
		if err != nil {
			return err
		}
		if line == "\r\n" || line == "\n" {
			break
		}
	}

	h.mu.Lock()
	h.connected = true
	h.mu.Unlock()

	for {
		_ = conn.SetReadDeadline(time.Now().Add(90 * time.Second))
		opcode, payload, err := readWSFrame(br)
		if err != nil {
			return err
		}
		switch opcode {
		case 0x8: // close
			return io.EOF
		case 0x9: // ping -> pong
			_ = writeMaskedWSFrame(conn, 0xA, payload)
		case 0x1: // text JSON
			var frame struct {
				Type string          `json:"type"`
				Data json.RawMessage `json:"data"`
			}
			if err := json.Unmarshal(payload, &frame); err != nil {
				continue
			}
			switch frame.Type {
			case "dggApi:streamInfo":
				var si struct {
					Streams json.RawMessage `json:"streams"`
				}
				if err := json.Unmarshal(frame.Data, &si); err == nil && len(si.Streams) > 0 {
					h.mu.Lock()
					h.streams = si.Streams
					h.updatedAt = time.Now().UTC()
					h.gotStreams = true
					if h.gotStreams && h.gotEmbeds {
						h.markReadyLocked()
					}
					h.mu.Unlock()
				}
			case "dggApi:hosting":
				raw := frame.Data
				if len(raw) == 0 {
					raw = json.RawMessage(`null`)
				}
				h.mu.Lock()
				h.hosting = raw
				h.updatedAt = time.Now().UTC()
				h.mu.Unlock()
			case "dggApi:embeds":
				if len(frame.Data) > 0 && frame.Data[0] == '[' {
					h.mu.Lock()
					h.embeds = frame.Data
					h.updatedAt = time.Now().UTC()
					h.gotEmbeds = true
					if h.gotStreams && h.gotEmbeds {
						h.markReadyLocked()
					}
					h.mu.Unlock()
				}
			}
		}
	}
}

func (s *Server) handleDggLive(w http.ResponseWriter, r *http.Request) {
	readyCh := globalDggLiveHub.ensureRunning()

	// On cold start, wait briefly for the initial dggApi:embeds snapshot from wss://live.destiny.gg
	select {
	case <-readyCh:
	case <-r.Context().Done():
		return
	case <-time.After(3 * time.Second):
	}

	snap := globalDggLiveHub.snapshot()
	if snap.UpdatedAt.IsZero() {
		snap.UpdatedAt = time.Now().UTC()
	}

	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, snap)
}
