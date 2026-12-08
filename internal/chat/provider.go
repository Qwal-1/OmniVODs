package chat

import (
	"context"
	"fmt"

	"github.com/Qwal-1/omnivods/internal/db"
)

// Provider is the plug-and-play interface for sourcing historical DGG chat logs.
// To add a new source (e.g., a self-hosted DGG WebSocket logger or alternate API),
// implement this interface and register it in NewProvider.
type Provider interface {
	Name() string
	// FetchRange returns all chat messages in [startMs, endMs] ordered by timestamp ASC.
	FetchRange(ctx context.Context, startMs, endMs int64) ([]db.ChatMessage, error)
}

// SearchProvider is an optional interface a chat Provider may implement to search
// a specific user's messages directly via upstream API when local cache has no hits.
type SearchProvider interface {
	SearchUserMessages(ctx context.Context, nick, query string, startMs, endMs, aroundMs int64, limit int) ([]db.ChatMessage, error)
}

func NewProvider(name, polecatBaseURL string) (Provider, error) {
	switch name {
	case "", "polecat":
		return NewPolecatProvider(polecatBaseURL, nil), nil
	default:
		return nil, fmt.Errorf("unknown chat provider %q", name)
	}
}
