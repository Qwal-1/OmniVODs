import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Wifi, WifiOff } from 'lucide-react';
import type { ChatMessage } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { parseChatHighlights } from '../../lib/chatHighlights';
import { ChatComboRow, ChatMessageRow, collapseChatItems } from './ChatMessageRenderer';
import { loadDggAssets, type DggAssetMaps } from './dggAssets';

interface RawLiveMsg {
  nick?: string;
  features?: string[];
  timestamp?: number;
  data?: string;
}

// TV chat isn't mouse-scrollable and only ~15–30 lines fit on screen; capping rendered
// lines avoids animating dozens of offscreen spritesheet emotes on CrRendererMain.
const MAX_LIVE_MESSAGES = 45;
const RAW_BUFFER_LIMIT = 120;
const FLUSH_INTERVAL_MS = 150;

export function LiveDggChat({ overlayMode = false }: { overlayMode?: boolean }) {
  const { preferences, defaults } = useAuth();
  const [assets, setAssets] = useState<DggAssetMaps | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [connected, setConnected] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const seqRef = useRef(1);
  const seenKeysRef = useRef<Set<string>>(new Set());
  const knownNicksRef = useRef<Map<string, string>>(new Map());
  const [knownNicks, setKnownNicks] = useState<Map<string, string>>(() => new Map());

  const showTimestamps = preferences.showTimestamps ?? defaults.chatShowTimestamps;
  const highlightDestiny = preferences.highlightDestiny ?? defaults.chatHighlightDestiny;
  const highlights = useMemo(() => parseChatHighlights(preferences.chatHighlights ?? ''), [preferences.chatHighlights]);
  const hideNsfw = preferences.hideNsfw ?? defaults.chatHideNsfw;
  const hideNsfl = preferences.hideNsfl ?? defaults.chatHideNsfl;
  const hideSpoilers = preferences.hideSpoilers ?? false;

  useEffect(() => {
    let active = true;
    void loadDggAssets().then((maps) => {
      if (active) setAssets(maps);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let closed = false;
    let es: EventSource | null = null;
    let reconnectTimer: number | null = null;
    let flushTimer: number | null = null;
    let pending: ChatMessage[] = [];
    let lastActivityAt = Date.now();

    const flushPending = () => {
      flushTimer = null;
      if (closed || pending.length === 0) return;
      const batch = pending;
      pending = [];

      let nicksChanged = false;
      for (const item of batch) {
        const lower = item.nick.toLowerCase();
        if (knownNicksRef.current.get(lower) !== item.nick) {
          knownNicksRef.current.set(lower, item.nick);
          nicksChanged = true;
        }
      }
      if (knownNicksRef.current.size > 600) {
        const excess = knownNicksRef.current.size - 500;
        let removed = 0;
        for (const k of knownNicksRef.current.keys()) {
          knownNicksRef.current.delete(k);
          if (++removed >= excess) break;
        }
      }
      if (nicksChanged) {
        setKnownNicks(new Map(knownNicksRef.current));
      }

      setMessages((prev) => {
        const next = prev.concat(batch);
        return next.length > RAW_BUFFER_LIMIT ? next.slice(next.length - RAW_BUFFER_LIMIT) : next;
      });
    };

    const connect = () => {
      if (closed) return;
      es?.close();
      lastActivityAt = Date.now();
      const source = new EventSource('/api/dgg/chat/stream');
      es = source;

      source.onopen = () => {
        lastActivityAt = Date.now();
        if (!closed) setConnected(true);
      };

      source.addEventListener('ping', () => {
        lastActivityAt = Date.now();
      });

      source.onerror = () => {
        if (closed) return;
        setConnected(false);
        if (source.readyState === EventSource.CLOSED) {
          source.close();
          if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
          reconnectTimer = window.setTimeout(connect, 2500);
        }
      };

      source.onmessage = (ev) => {
        lastActivityAt = Date.now();
        try {
          const parsed = JSON.parse(ev.data) as RawLiveMsg;
          if (!parsed.nick || typeof parsed.data !== 'string') return;
          const ts = typeof parsed.timestamp === 'number' ? parsed.timestamp : Date.now();
          const dedupKey = `${ts}|${parsed.nick}|${parsed.data}`;
          if (seenKeysRef.current.has(dedupKey)) return;
          seenKeysRef.current.add(dedupKey);
          if (seenKeysRef.current.size > 400) {
            const first = seenKeysRef.current.values().next().value;
            if (first !== undefined) seenKeysRef.current.delete(first);
          }
          const item: ChatMessage = {
            id: seqRef.current++,
            nick: parsed.nick,
            flairs: Array.isArray(parsed.features) ? parsed.features.join(',') : '',
            timestamp: ts,
            text: parsed.data,
          };
          pending.push(item);
          if (flushTimer === null) {
            flushTimer = window.setTimeout(flushPending, FLUSH_INTERVAL_MS);
          }
        } catch {
          // ignore malformed frame
        }
      };
    };

    connect();

    // Watchdog: if no message or ping arrives for 45s, force-reconnect the SSE stream
    const watchdog = window.setInterval(() => {
      if (closed) return;
      if (Date.now() - lastActivityAt > 45_000) {
        setConnected(false);
        connect();
      }
    }, 15_000);

    return () => {
      closed = true;
      window.clearInterval(watchdog);
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (flushTimer !== null) window.clearTimeout(flushTimer);
      es?.close();
    };
  }, []);

  const visibleItems = useMemo(
    () =>
      collapseChatItems(messages, {
        emotes: assets?.emotes,
        maxLines: MAX_LIVE_MESSAGES,
        hideNsfw,
        hideNsfl,
        hideSpoilers,
      }),
    [messages, assets, hideNsfw, hideNsfl, hideSpoilers]
  );

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [visibleItems]);

  return (
    <div className={`dark h-full w-full flex flex-col min-h-0 ${overlayMode ? 'bg-transparent' : 'bg-pane'}`}>
      {!overlayMode && (
        <div className="px-3 py-2 border-b border-zinc-800/90 bg-bar flex items-center justify-between text-xs shrink-0">
          <span className="font-semibold text-zinc-200">Live DGG Chat</span>
          <span className={`inline-flex items-center gap-1 ${connected ? 'text-emerald-400' : 'text-zinc-400'}`}>
            {connected ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            {connected ? 'Connected' : 'Connecting…'}
          </span>
        </div>
      )}

      <div
        ref={scrollRef}
        className="flex-1 min-h-0 flex flex-col overflow-y-auto overflow-x-hidden px-3 py-1.5 text-[13px] break-words"
      >
        {visibleItems.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center gap-2 text-xs text-zinc-400 px-4 text-center">
            <Loader2 className="w-5 h-5 animate-spin text-sky-400" />
            <span>{connected ? 'Connected — waiting for messages…' : 'Connecting to live DGG chat…'}</span>
          </div>
        ) : (
          <div className={overlayMode ? 'mt-auto space-y-0.5' : 'mt-auto space-y-1'}>
            {visibleItems.map((item) =>
              item.kind === 'combo' && item.comboEmote ? (
                <ChatComboRow
                  key={item.key}
                  comboEmote={item.comboEmote}
                  comboCount={item.comboCount ?? 2}
                  hasEmote={Boolean(assets?.emotes.has(item.comboEmote))}
                  marked={highlights.hasText(item.comboEmote)}
                />
              ) : (
                <ChatMessageRow
                  key={item.key}
                  msg={item.msg}
                  assets={assets}
                  knownNicks={knownNicks}
                  showTimestamps={showTimestamps}
                  hideDggBadges={preferences.hideDggBadges}
                  highlightDestiny={highlightDestiny}
                  highlights={highlights}
                  interactive={false}
                />
              )
            )}
          </div>
        )}
      </div>
    </div>
  );
}
