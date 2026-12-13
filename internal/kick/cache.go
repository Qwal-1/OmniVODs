package kick

import (
	"context"
	"hash/fnv"
	"net/http"
	"sync"
	"time"

	"golang.org/x/sync/singleflight"
)

const (
	defaultPlaybackTTL         = 2 * time.Minute
	defaultManifestTTL         = 60 * time.Second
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
}
