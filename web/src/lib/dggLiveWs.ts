import { useEffect, useState } from 'react';

export interface DggLiveStreamInfo {
  live: boolean;
  platform: string;
  id?: string | null;
  status_text?: string | null;
  preview?: string | null;
  viewers?: number | null;
}

export interface DggHostingInfo {
  id: string;
  platform: string;
  displayName?: string;
  title?: string;
  preview?: string;
  embedUrl?: string;
  live?: boolean;
  viewers?: number;
}

export interface DggRecommendedEmbed {
  platform: string;
  id: string;
  count: number;
  mediaItem?: {
    identifier?: {
      platform?: string;
      mediaId?: string;
    };
    metadata?: {
      previewUrl?: string;
      displayName?: string;
      title?: string;
      live?: boolean;
      viewers?: number;
    };
  };
}

export interface DggLiveState {
  streams: Record<string, DggLiveStreamInfo | null>;
  hosting: DggHostingInfo | null;
  embeds: DggRecommendedEmbed[];
  connected: boolean;
  loading: boolean;
}

/**
 * Fetches real-time DGG stream info, hosted stream, and Top Recommended Embeds
 * via the OmniVODs backend (`/api/dgg/live`, which proxies `wss://live.destiny.gg`
 * with the required Origin header).
 */
export function useDggLiveFeed(): DggLiveState {
  const [state, setState] = useState<DggLiveState>({
    streams: {},
    hosting: null,
    embeds: [],
    connected: false,
    loading: true,
  });

  useEffect(() => {
    let cancelled = false;
    let timer: number | null = null;
    let controller: AbortController | null = null;

    const poll = async () => {
      controller?.abort();
      controller = new AbortController();
      try {
        const res = await fetch('/api/dgg/live', {
          signal: controller.signal,
          cache: 'no-store',
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as {
          streams?: Record<string, DggLiveStreamInfo | null>;
          hosting?: DggHostingInfo | null;
          embeds?: DggRecommendedEmbed[];
          connected?: boolean;
        };
        if (cancelled) return;
        setState({
          streams: data.streams && typeof data.streams === 'object' ? data.streams : {},
          hosting: data.hosting ?? null,
          embeds: Array.isArray(data.embeds) ? data.embeds : [],
          connected: Boolean(data.connected),
          loading: false,
        });
      } catch {
        if (!cancelled) {
          setState((prev) => ({ ...prev, loading: false }));
        }
      } finally {
        if (!cancelled) {
          timer = window.setTimeout(poll, 20_000);
        }
      }
    };

    void poll();
    return () => {
      cancelled = true;
      controller?.abort();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, []);

  return state;
}
