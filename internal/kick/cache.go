package kick

import (
	"context"
	"fmt"
	"hash/fnv"
	"io"
	"net/http"
	"sync"
	"time"

	"golang.org/x/sync/singleflight"
)

const (
	defaultPlaybackTTL         = 2 * time.Minute
	defaultManifestTTL         = 60 * time.Second
	defaultVariantTTL          = 5 * time.Minute
	defaultStoryboardTTL       = 30 * time.Minute
	defaultStoryboardMissTTL   = 2 * time.Minute
	maxStoryboardCacheEntries  = 2000
	kickLockStripes            = 64
)

type playbackCacheEntry struct {
	info      *PlaybackInfo
	expiresAt time.Time
}

type manifestCacheEntry struct {
	data      []byte
	expiresAt time.Time
}

type storyboardCacheEntry struct {
	sb        *Storyboard
	expiresAt time.Time
}

// Cache deduplicates and caches Kick playback info and master HLS manifests
// in memory for short TTLs so concurrent public viewers don't hammer web.kick.com.
type Cache struct {
	client      *http.Client
	playbackTTL time.Duration
	manifestTTL time.Duration

	fetchPlayback func(ctx context.Context, uuid string) (*PlaybackInfo, error)
	fetchManifest func(ctx context.Context, uuid string) ([]byte, error)

	mu          sync.RWMutex
	playbacks   map[string]playbackCacheEntry
	manifests   map[string]manifestCacheEntry
	variants    map[string]manifestCacheEntry
	storyboards map[string]storyboardCacheEntry

	storyboardSF singleflight.Group
	locks        [kickLockStripes]sync.Mutex
}

func NewCache(client *http.Client) *Cache {
	if client == nil {
		client = &http.Client{Timeout: 15 * time.Second}
	}
	c := &Cache{
		client:      client,
		playbackTTL: defaultPlaybackTTL,
		manifestTTL: defaultManifestTTL,
		playbacks:   map[string]playbackCacheEntry{},
		manifests:   map[string]manifestCacheEntry{},
		variants:    map[string]manifestCacheEntry{},
		storyboards: map[string]storyboardCacheEntry{},
	}
	c.fetchPlayback = func(ctx context.Context, uuid string) (*PlaybackInfo, error) {
		return FetchPlaybackInfo(ctx, c.client, uuid)
	}
	c.fetchManifest = func(ctx context.Context, uuid string) ([]byte, error) {
		return FetchMasterManifest(ctx, c.client, uuid)
	}
	return c
}

func (c *Cache) GetPlaybackInfo(ctx context.Context, uuid string) (*PlaybackInfo, error) {
	now := time.Now()
	c.mu.RLock()
	if ent, ok := c.playbacks[uuid]; ok && now.Before(ent.expiresAt) {
		cp := *ent.info
		c.mu.RUnlock()
		return &cp, nil
	}
	c.mu.RUnlock()

	mu := c.keyLock("pb:" + uuid)
	mu.Lock()
	defer mu.Unlock()

	now = time.Now()
	c.mu.RLock()
	if ent, ok := c.playbacks[uuid]; ok && now.Before(ent.expiresAt) {
		cp := *ent.info
		c.mu.RUnlock()
		return &cp, nil
	}
	c.mu.RUnlock()

	info, err := c.fetchPlayback(ctx, uuid)
	if err != nil {
		return nil, err
	}

	cp := *info
	c.mu.Lock()
	c.playbacks[uuid] = playbackCacheEntry{info: &cp, expiresAt: time.Now().Add(c.playbackTTL)}
	c.pruneLocked(time.Now())
	c.mu.Unlock()

	res := cp
	return &res, nil
}

func (c *Cache) GetMasterManifest(ctx context.Context, uuid string) ([]byte, error) {
	now := time.Now()
	c.mu.RLock()
	if ent, ok := c.manifests[uuid]; ok && now.Before(ent.expiresAt) {
		out := append([]byte(nil), ent.data...)
		c.mu.RUnlock()
		return out, nil
	}
	c.mu.RUnlock()

	mu := c.keyLock("m3u8:" + uuid)
	mu.Lock()
	defer mu.Unlock()

	now = time.Now()
	c.mu.RLock()
	if ent, ok := c.manifests[uuid]; ok && now.Before(ent.expiresAt) {
		out := append([]byte(nil), ent.data...)
		c.mu.RUnlock()
		return out, nil
	}
	c.mu.RUnlock()

	data, err := c.fetchManifest(ctx, uuid)
	if err != nil {
		return nil, err
	}

	c.mu.Lock()
	c.manifests[uuid] = manifestCacheEntry{
		data:      append([]byte(nil), data...),
		expiresAt: time.Now().Add(c.manifestTTL),
	}
	c.pruneLocked(time.Now())
	c.mu.Unlock()

	return data, nil
}

func (c *Cache) getMediaPlaylist(ctx context.Context, playlistURL string, bypassCache bool) ([]byte, error) {
	if !bypassCache {
		now := time.Now()
		c.mu.RLock()
		if ent, ok := c.variants[playlistURL]; ok && now.Before(ent.expiresAt) {
			out := append([]byte(nil), ent.data...)
			c.mu.RUnlock()
			return out, nil
		}
		c.mu.RUnlock()
	}

	mu := c.keyLock("var:" + playlistURL)
	mu.Lock()
	defer mu.Unlock()

	if !bypassCache {
		now := time.Now()
		c.mu.RLock()
		if ent, ok := c.variants[playlistURL]; ok && now.Before(ent.expiresAt) {
			out := append([]byte(nil), ent.data...)
			c.mu.RUnlock()
			return out, nil
		}
		c.mu.RUnlock()
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, playlistURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0")
	resp, err := c.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("kick variant playlist returned status %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil {
		return nil, err
	}

	if !bypassCache {
		c.mu.Lock()
		c.variants[playlistURL] = manifestCacheEntry{
			data:      append([]byte(nil), data...),
			expiresAt: time.Now().Add(defaultVariantTTL),
		}
		c.pruneLocked(time.Now())
		c.mu.Unlock()
	}
	return data, nil
}

func (c *Cache) GetStitchedMasterManifest(ctx context.Context, uuids []string, variantBaseURL string) ([]byte, error) {
	parts := make([][]byte, len(uuids))
	errs := make([]error, len(uuids))
	var wg sync.WaitGroup
	for i, u := range uuids {
		wg.Add(1)
		go func(idx int, uuid string) {
			defer wg.Done()
			parts[idx], errs[idx] = c.GetMasterManifest(ctx, uuid)
		}(i, u)
	}
	wg.Wait()
	for i, err := range errs {
		if err != nil {
			return nil, fmt.Errorf("fetch master manifest part %d (%s): %w", i, uuids[i], err)
		}
	}
	return BuildStitchedMasterManifest(parts, uuids, variantBaseURL)
}

func (c *Cache) GetStitchedVariantPlaylist(ctx context.Context, uuids []string, resHeight int, subLang string, lastIsLive bool) ([]byte, error) {
	masters := make([][]byte, len(uuids))
	errs := make([]error, len(uuids))
	var wg sync.WaitGroup
	for i, u := range uuids {
		wg.Add(1)
		go func(idx int, uuid string) {
			defer wg.Done()
			masters[idx], errs[idx] = c.GetMasterManifest(ctx, uuid)
		}(i, u)
	}
	wg.Wait()
	for i, err := range errs {
		if err != nil {
			return nil, fmt.Errorf("fetch master manifest part %d (%s): %w", i, uuids[i], err)
		}
	}

	uris := make([]string, len(uuids))
	for i, m := range masters {
		var err error
		if subLang != "" {
			uris[i], err = ResolveSubtitleURI(m, subLang)
		} else {
			uris[i], err = ResolveVariantURI(m, resHeight)
		}
		if err != nil {
			return nil, fmt.Errorf("resolve variant part %d (%s): %w", i, uuids[i], err)
		}
	}

	playlists := make([][]byte, len(uuids))
	errs = make([]error, len(uuids))
	for i, uri := range uris {
		wg.Add(1)
		bypass := lastIsLive && i == len(uuids)-1
		go func(idx int, u string, noCache bool) {
			defer wg.Done()
			playlists[idx], errs[idx] = c.getMediaPlaylist(ctx, u, noCache)
		}(i, uri, bypass)
	}
	wg.Wait()
	for i, err := range errs {
		if err != nil {
			return nil, fmt.Errorf("fetch media playlist part %d: %w", i, err)
		}
	}

	return BuildStitchedMediaPlaylist(playlists, uris, lastIsLive)
}

func (c *Cache) keyLock(key string) *sync.Mutex {
	h := fnv.New32a()
	_, _ = h.Write([]byte(key))
	return &c.locks[h.Sum32()%kickLockStripes]
}

func (c *Cache) pruneLocked(now time.Time) {
	if len(c.playbacks) > 256 {
		for k, v := range c.playbacks {
			if now.After(v.expiresAt) {
				delete(c.playbacks, k)
			}
		}
	}
	if len(c.manifests) > 256 {
		for k, v := range c.manifests {
			if now.After(v.expiresAt) {
				delete(c.manifests, k)
			}
		}
	}
	if len(c.variants) > 256 {
		for k, v := range c.variants {
			if now.After(v.expiresAt) {
				delete(c.variants, k)
			}
		}
	}
}
