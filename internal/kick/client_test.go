package kick

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
)

type fixedResponses map[string]*http.Response

func (responses fixedResponses) RoundTrip(req *http.Request) (*http.Response, error) {
	return responses[req.URL.Host], nil
}

func respondWith(status int, body string) *http.Response {
	return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(body)), Header: http.Header{}}
}

func TestFetchMasterManifestTellsRemovedRecordingsApart(t *testing.T) {
	const found = `{"playback_url":{"vod":"https://files.test/master.m3u8"}}`
	for name, test := range map[string]struct {
		api, file *http.Response
		gone      bool
	}{
		"unknown recording": {respondWith(404, `{"data":{"details":"Requested resource not found"}}`), nil, true},
		"deleted file":      {respondWith(200, found), respondWith(403, "<Error/>"), true},
		"blocked request":   {respondWith(403, `{}`), nil, false},
		"broken server":     {respondWith(200, found), respondWith(500, ""), false},
	} {
		t.Run(name, func(t *testing.T) {
			client := &http.Client{Transport: fixedResponses{"web.kick.com": test.api, "files.test": test.file}}
			_, err := FetchMasterManifest(context.Background(), client, "id")
			if err == nil || errors.Is(err, ErrGone) != test.gone {
				t.Fatalf("got %v, want gone = %v", err, test.gone)
			}
		})
	}
}
