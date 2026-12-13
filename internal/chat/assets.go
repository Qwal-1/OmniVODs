package chat

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"sync"
	"time"

	"golang.org/x/sync/singleflight"
)

const (
	dggEmotesURL = "https://r2cdn.destiny.gg/emotes/emotes.json"
	dggFlairsURL = "https://r2cdn.destiny.gg/flairs/flairs.json"
)

type cachedAssetResult struct {
	data []byte
	etag string
}

type AssetsCache struct {
	client *http.Client
	ttl    time.Duration
	sf     singleflight.Group

	mu           sync.RWMutex
	emotesRaw    []byte
	emotesETag   string
	emotesExpiry time.Time
	flairsRaw    []byte
	flairsETag   string
	flairsExpiry time.Time
}

func computeETag(data []byte) string {
	sum := sha256.Sum256(data)
	return `"` + hex.EncodeToString(sum[:16]) + `"`
}

func NewAssetsCache() *AssetsCache {
	return &AssetsCache{
		client: &http.Client{Timeout: 15 * time.Second},
		ttl:    12 * time.Hour,
	}
}

func (a *AssetsCache) Emotes(ctx context.Context) ([]byte, error) {
	data, _, err := a.EmotesWithETag(ctx)
	return data, err
}

func (a *AssetsCache) EmotesWithETag(ctx context.Context) ([]byte, string, error) {
	a.mu.RLock()
	if len(a.emotesRaw) > 0 && time.Now().Before(a.emotesExpiry) {
		data, etag := a.emotesRaw, a.emotesETag
		a.mu.RUnlock()
		return data, etag, nil
	}
	a.mu.RUnlock()

	ch := a.sf.DoChan("emotes", func() (any, error) {
		a.mu.RLock()
		if len(a.emotesRaw) > 0 && time.Now().Before(a.emotesExpiry) {
			res := cachedAssetResult{data: a.emotesRaw, etag: a.emotesETag}
			a.mu.RUnlock()
			return res, nil
		}
		a.mu.RUnlock()

		fetchCtx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		data, err := a.fetch(fetchCtx, dggEmotesURL)
		if err != nil {
			return nil, err
		}
		etag := computeETag(data)
		a.mu.Lock()
		a.emotesRaw = data
		a.emotesETag = etag
		a.emotesExpiry = time.Now().Add(a.ttl)
		a.mu.Unlock()
		return cachedAssetResult{data: data, etag: etag}, nil
	})
	select {
	case <-ctx.Done():
		return nil, "", ctx.Err()
	case res := <-ch:
		if res.Err != nil {
			return nil, "", res.Err
		}
		out := res.Val.(cachedAssetResult)
		return out.data, out.etag, nil
	}
}

func (a *AssetsCache) Flairs(ctx context.Context) ([]byte, error) {
	data, _, err := a.FlairsWithETag(ctx)
	return data, err
}

func (a *AssetsCache) FlairsWithETag(ctx context.Context) ([]byte, string, error) {
	a.mu.RLock()
	if len(a.flairsRaw) > 0 && time.Now().Before(a.flairsExpiry) {
		data, etag := a.flairsRaw, a.flairsETag
		a.mu.RUnlock()
		return data, etag, nil
	}
	a.mu.RUnlock()

	ch := a.sf.DoChan("flairs", func() (any, error) {
		a.mu.RLock()
		if len(a.flairsRaw) > 0 && time.Now().Before(a.flairsExpiry) {
			res := cachedAssetResult{data: a.flairsRaw, etag: a.flairsETag}
			a.mu.RUnlock()
			return res, nil
		}
		a.mu.RUnlock()

		fetchCtx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		data, err := a.fetch(fetchCtx, dggFlairsURL)
		if err != nil {
			return nil, err
		}
		etag := computeETag(data)
		a.mu.Lock()
		a.flairsRaw = data
		a.flairsETag = etag
		a.flairsExpiry = time.Now().Add(a.ttl)
		a.mu.Unlock()
		return cachedAssetResult{data: data, etag: etag}, nil
	})
	select {
	case <-ctx.Done():
		return nil, "", ctx.Err()
	case res := <-ch:
		if res.Err != nil {
			return nil, "", res.Err
		}
		out := res.Val.(cachedAssetResult)
		return out.data, out.etag, nil
	}
}

func (a *AssetsCache) Refresh(ctx context.Context) error {
	emotes, err1 := a.fetch(ctx, dggEmotesURL)
	flairs, err2 := a.fetch(ctx, dggFlairsURL)
	a.mu.Lock()
	if err1 == nil {
		a.emotesRaw = emotes
		a.emotesETag = computeETag(emotes)
		a.emotesExpiry = time.Now().Add(a.ttl)
	}
	if err2 == nil {
		a.flairsRaw = flairs
		a.flairsETag = computeETag(flairs)
		a.flairsExpiry = time.Now().Add(a.ttl)
	}
	a.mu.Unlock()
	if err1 != nil {
		return err1
	}
	return err2
}

func (a *AssetsCache) fetch(ctx context.Context, url string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "omnivods/1.0")
	resp, err := a.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("fetch %s: %w", url, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("fetch %s returned %d", url, resp.StatusCode)
	}
	return io.ReadAll(io.LimitReader(resp.Body, 10<<20))
}
