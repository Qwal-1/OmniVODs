package api

import (
	"context"
	"net/http"
	"net/url"
	"time"

	"github.com/Qwal-1/omnivods/internal/youtube"
	"github.com/go-chi/chi/v5"
)

var transcriptLookups = make(chan struct{}, 2)

func (s *Server) handleTranscript(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	ctx, cancel := context.WithTimeout(r.Context(), 12*time.Second)
	defer cancel()
	// The library resolves linked Kick IDs to their canonical YouTube VOD.
	id, err := url.PathUnescape(chi.URLParam(r, "id"))
	if err != nil {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	v, err := s.store.GetVODDetail(ctx, id, "")
	if err != nil || v.Source != "youtube" || v.IsLive || !youtube.IsValidVideoID(v.ExternalID) {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	select {
	case transcriptLookups <- struct{}{}:
		defer func() { <-transcriptLookups }()
	case <-ctx.Done():
		w.WriteHeader(http.StatusServiceUnavailable)
		return
	}
	track, err := youtube.TranscriptURL(ctx, v.ExternalID, s.publicBaseURL)
	if err != nil || track == "" {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"url": track})
}
