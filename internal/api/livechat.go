package api

import (
	"bufio"
	"context"
	"crypto/rand"
	"crypto/tls"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/Qwal-1/omnivods/internal/db"
)

const (
	dggChatWSHost     = "chat.destiny.gg"
	dggChatWSAddr     = "chat.destiny.gg:443"
	dggChatWSPath     = "/ws"
	dggChatRingSize   = 60
	dggChatIdleStop   = 5 * time.Minute
	dggChatMaxClients = 512
)

type liveChatHub struct {
	mu             sync.Mutex
	clients        map[chan string]struct{}
	ring           []string
	running        bool
	archiving      bool
	connected      bool
	onPoll         func(db.DggPoll)
	onMsg          func(string)
	onConnected    func()
	onDisconnected func()
	stopCh         chan struct{}
	idleStop       *time.Timer
}

var globalLiveChatHub = &liveChatHub{
	clients: make(map[chan string]struct{}),
}

func (h *liveChatHub) subscribe() (chan string, []string, bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if len(h.clients) >= dggChatMaxClients {
		return nil, nil, false
	}
	if h.idleStop != nil {
		h.idleStop.Stop()
		h.idleStop = nil
	}
	ch := make(chan string, 64)
	h.clients[ch] = struct{}{}
	history := make([]string, len(h.ring))
	copy(history, h.ring)

	if !h.running {
		h.running = true
		h.stopCh = make(chan struct{})
		go h.runUpstream(h.stopCh)
	}
	return ch, history, true
}

// StartArchiver keeps the shared DGG chat WebSocket open for the lifetime of ctx
// and invokes callbacks for POLLSTART/POLLSTOP frames, MSG frames, and connection transitions.
func (h *liveChatHub) StartArchiver(
	ctx context.Context,
	onPoll func(db.DggPoll),
	onMsg func(string),
	onConnected func(),
	onDisconnected func(),
) {
	if ctx == nil {
		return
	}
	h.mu.Lock()
	h.onPoll = onPoll
	h.onMsg = onMsg
	h.onConnected = onConnected
	h.onDisconnected = onDisconnected
	h.archiving = true
	alreadyConnected := h.connected
	if h.idleStop != nil {
		h.idleStop.Stop()
		h.idleStop = nil
	}
	if !h.running {
		h.running = true
		h.stopCh = make(chan struct{})
		go h.runUpstream(h.stopCh)
	}
	h.mu.Unlock()

	if alreadyConnected && onConnected != nil {
		onConnected()
	}

	slog.Info("started dgg live chat & poll archiver")

	go func() {
		<-ctx.Done()
		h.mu.Lock()
		h.archiving = false
		h.onPoll = nil
		h.onMsg = nil
		h.onConnected = nil
		h.onDisconnected = nil
		if h.idleStop != nil {
			h.idleStop.Stop()
			h.idleStop = nil
		}
		if h.running && len(h.clients) == 0 {
			close(h.stopCh)
			h.running = false
		}
		h.mu.Unlock()
	}()
}

func (h *liveChatHub) unsubscribe(ch chan string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if _, ok := h.clients[ch]; ok {
		delete(h.clients, ch)
		close(ch)
	}
	if len(h.clients) == 0 && !h.archiving && h.running && h.idleStop == nil {
		h.idleStop = time.AfterFunc(dggChatIdleStop, func() {
			h.mu.Lock()
			defer h.mu.Unlock()
			if len(h.clients) == 0 && !h.archiving && h.running {
				close(h.stopCh)
				h.running = false
				h.idleStop = nil
			}
		})
	}
}

func (h *liveChatHub) broadcast(rawJSON string) {
	h.mu.Lock()
	if len(h.ring) >= dggChatRingSize {
		copy(h.ring, h.ring[1:])
		h.ring[len(h.ring)-1] = rawJSON
	} else {
		h.ring = append(h.ring, rawJSON)
	}
	for ch := range h.clients {
		select {
		case ch <- rawJSON:
		default:
			// Drop oldest burst if a slow client lags behind
		}
	}
	h.mu.Unlock()
}

func (h *liveChatHub) runUpstream(stopCh chan struct{}) {
	backoff := time.Second
	for {
		select {
		case <-stopCh:
			return
		default:
		}

		startedAt := time.Now()
		connected, err := h.streamOnce(stopCh)
		if connected {
			backoff = time.Second
		}
		select {
		case <-stopCh:
			return
		default:
		}
		if err != nil {
			// A dropped connection leaves a gap in the archive, so make it visible.
			if connected {
				slog.Warn("dgg live chat disconnected", "after", time.Since(startedAt).Round(time.Second), "err", err)
			} else {
				slog.Debug("dgg live chat connection failed", "err", err)
			}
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

func (h *liveChatHub) streamOnce(stopCh chan struct{}) (bool, error) {
	dialer := &net.Dialer{Timeout: 10 * time.Second}
	conn, err := tls.DialWithDialer(dialer, "tcp", dggChatWSAddr, &tls.Config{
		ServerName: dggChatWSHost,
		MinVersion: tls.VersionTLS12,
	})
	if err != nil {
		return false, err
	}
	defer conn.Close()

	// Close conn immediately if hub stops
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
		return false, err
	}
	wsKey := base64.StdEncoding.EncodeToString(keyBytes)

	req := fmt.Sprintf(
		"GET %s HTTP/1.1\r\nHost: %s\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: %s\r\nSec-WebSocket-Version: 13\r\nOrigin: https://www.destiny.gg\r\nUser-Agent: OmniVODs/1.0\r\n\r\n",
		dggChatWSPath, dggChatWSHost, wsKey,
	)
	if _, err := io.WriteString(conn, req); err != nil {
		return false, err
	}

	br := bufio.NewReaderSize(conn, 16*1024)
	statusLine, err := br.ReadString('\n')
	if err != nil {
		return false, err
	}
	if !strings.Contains(statusLine, "101") {
		return false, fmt.Errorf("unexpected ws status: %s", strings.TrimSpace(statusLine))
	}
	for {
		line, err := br.ReadString('\n')
		if err != nil {
			return false, err
		}
		if line == "\r\n" || line == "\n" {
			break
		}
	}

	h.mu.Lock()
	h.connected = true
	onConn := h.onConnected
	h.mu.Unlock()
	if onConn != nil {
		onConn()
	}
	defer func() {
		h.mu.Lock()
		h.connected = false
		onDisc := h.onDisconnected
		h.mu.Unlock()
		if onDisc != nil {
			onDisc()
		}
	}()

	for {
		_ = conn.SetReadDeadline(time.Now().Add(90 * time.Second))
		opcode, payload, err := readWSFrame(br)
		if err != nil {
			return true, err
		}
		switch opcode {
		case 0x8: // close
			return true, io.EOF
		case 0x9: // ping -> reply pong (masked client frame)
			_ = writeMaskedWSFrame(conn, 0xA, payload)
		case 0x1: // text
			txt := string(payload)
			if strings.HasPrefix(txt, "MSG ") {
				raw := strings.TrimSpace(txt[4:])
				if json.Valid([]byte(raw)) {
					h.broadcast(raw)
					h.mu.Lock()
					msgCb := h.onMsg
					h.mu.Unlock()
					if msgCb != nil {
						msgCb(raw)
					}
				}
			} else if strings.HasPrefix(txt, "POLLSTART ") || strings.HasPrefix(txt, "POLLSTOP ") {
				if poll, ok := parseDggPollFrame(txt, time.Now().UTC()); ok {
					h.mu.Lock()
					cb := h.onPoll
					h.mu.Unlock()
					if cb != nil {
						go cb(*poll)
					}
				}
			} else if strings.HasPrefix(txt, "PING ") {
				_ = writeMaskedWSFrame(conn, 0x1, []byte("PONG "+txt[5:]))
			}
		}
	}
}

func readWSFrame(r *bufio.Reader) (byte, []byte, error) {
	var hdr [2]byte
	if _, err := io.ReadFull(r, hdr[:]); err != nil {
		return 0, nil, err
	}
	opcode := hdr[0] & 0x0F
	masked := (hdr[1] & 0x80) != 0
	length := uint64(hdr[1] & 0x7F)
	switch length {
	case 126:
		var ext [2]byte
		if _, err := io.ReadFull(r, ext[:]); err != nil {
			return 0, nil, err
		}
		length = uint64(binary.BigEndian.Uint16(ext[:]))
	case 127:
		var ext [8]byte
		if _, err := io.ReadFull(r, ext[:]); err != nil {
			return 0, nil, err
		}
		length = binary.BigEndian.Uint64(ext[:])
	}
	if length > 8<<20 {
		return 0, nil, errors.New("ws frame too large")
	}
	var maskKey [4]byte
	if masked {
		if _, err := io.ReadFull(r, maskKey[:]); err != nil {
			return 0, nil, err
		}
	}
	payload := make([]byte, length)
	if _, err := io.ReadFull(r, payload); err != nil {
		return 0, nil, err
	}
	if masked {
		for i := range payload {
			payload[i] ^= maskKey[i%4]
		}
	}
	return opcode, payload, nil
}

func writeMaskedWSFrame(w io.Writer, opcode byte, payload []byte) error {
	if len(payload) > 125 {
		payload = payload[:125]
	}
	var maskKey [4]byte
	_, _ = rand.Read(maskKey[:])
	frame := make([]byte, 2+4+len(payload))
	frame[0] = 0x80 | (opcode & 0x0F)
	frame[1] = 0x80 | byte(len(payload))
	copy(frame[2:6], maskKey[:])
	for i, b := range payload {
		frame[6+i] = b ^ maskKey[i%4]
	}
	_, err := w.Write(frame)
	return err
}

func (s *Server) handleDggLiveChatStream(w http.ResponseWriter, r *http.Request) {
	rc := http.NewResponseController(w)
	// Disable http.Server's 30s WriteTimeout for this long-lived SSE stream.
	_ = rc.SetWriteDeadline(time.Time{})

	ch, history, ok := globalLiveChatHub.subscribe()
	if !ok {
		writeErr(w, http.StatusServiceUnavailable, "live chat viewer limit reached")
		return
	}
	defer globalLiveChatHub.unsubscribe(ch)

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache, no-transform")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)

	// Flush an initial SSE comment immediately so EventSource.onopen fires at once.
	_, _ = io.WriteString(w, ": connected\n\n")
	for _, raw := range history {
		_, _ = fmt.Fprintf(w, "data: %s\n\n", raw)
	}
	_ = rc.Flush()

	heartbeat := time.NewTicker(15 * time.Second)
	defer heartbeat.Stop()

	ctx := r.Context()
	var shutdownDone <-chan struct{}
	if s.shutdownCtx != nil {
		shutdownDone = s.shutdownCtx.Done()
	}
	for {
		select {
		case <-ctx.Done():
			return
		case <-shutdownDone:
			return
		case <-heartbeat.C:
			_, _ = io.WriteString(w, "event: ping\ndata: 1\n\n")
			_ = rc.Flush()
		case msg, open := <-ch:
			if !open {
				return
			}
			_, _ = fmt.Fprintf(w, "data: %s\n\n", msg)
			_ = rc.Flush()
		}
	}
}

// Keep context import used cleanly for future cancellation hooks.
var _ = context.Background
