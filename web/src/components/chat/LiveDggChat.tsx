import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Wifi, WifiOff } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { loadDggAssets, resolveUserFlairs, type DggAssetMaps } from './dggAssets';

interface RawLiveMsg {
  nick?: string;
  features?: string[];
  timestamp?: number;
  data?: string;
}

interface LiveMsgItem {
  id: number;
  nick: string;
  flairs: string;
  timestamp: number;
  data: string;
}

const MAX_LIVE_MESSAGES = 180;
const NSFW_RE = /\bnsfw\b/i;
const NSFL_RE = /\bnsfl\b/i;

function formatClock(tsMs: number): string {
  const d = new Date(tsMs);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function renderMessageTokens(text: string, assets: DggAssetMaps | null) {
  if (!assets || assets.emotes.size === 0) return text;
  const tokens = text.split(/(\s+)/);
  return tokens.map((tok, idx) => {
    if (!tok || /^\s+$/.test(tok)) return tok;
    const emote = assets.emotes.get(tok);
    if (!emote) return tok;
    return (
      <span
        key={idx}
        title={emote.prefix}
        className={`emote ${emote.prefix} inline-block align-middle mx-0.5`}
      />
    );
  });
}

const LiveChatRow = memo(function LiveChatRow({
  msg,
  assets,
  showTimestamps,
  highlightDestiny,
}: {
  msg: LiveMsgItem;
  assets: DggAssetMaps | null;
  showTimestamps: boolean;
  highlightDestiny: boolean;
}) {
  const flairs = assets ? resolveUserFlairs(msg.flairs, assets.flairs) : { icons: [], nickColor: '' };
  const isDestiny = msg.nick.toLowerCase() === 'destiny';
  const mentionsDestiny = !isDestiny && /\bdestiny\b/i.test(msg.data);
  const isAction = msg.data.startsWith('/me ');
  const bodyText = isAction ? msg.data.slice(4) : msg.data;
  const isGreentext = !isAction && bodyText.startsWith('>') && !bodyText.startsWith('>>');

  return (
    <div
      className={`px-2.5 py-0.5 break-words leading-snug text-[13px] ${
        highlightDestiny && isDestiny
          ? 'bg-sky-500/20 border-l-2 border-sky-400'
          : highlightDestiny && mentionsDestiny
            ? 'bg-amber-500/15 border-l-2 border-amber-400/70'
            : ''
      }`}
    >
      {showTimestamps && (
        <span className="font-mono text-[11px] text-zinc-500 mr-1.5 select-none">
          {formatClock(msg.timestamp)}
        </span>
      )}
      {flairs.icons.map((f) => {
        const img = f.image?.[0];
        if (!img?.url) return null;
        return (
          <img
            key={f.name}
            src={img.url}
            alt=""
            className="inline-block align-middle mr-1"
            style={{ width: img.width || 14, height: img.height || 14 }}
          />
        );
      })}
      <span
        className="font-semibold mr-1"
        style={{ color: flairs.nickColor || (isDestiny ? '#38bdf8' : '#e4e6eb') }}
      >
        {msg.nick}
        {isAction ? '' : ':'}
      </span>
      <span
        className={
          isAction
            ? 'italic text-zinc-200'
            : isGreentext
              ? 'text-[#6ca528]'
              : 'text-zinc-100'
        }
      >
        {renderMessageTokens(bodyText, assets)}
      </span>
    </div>
  );
});

export function LiveDggChat({ overlayMode = false }: { overlayMode?: boolean }) {
  const { preferences, defaults } = useAuth();
  const [assets, setAssets] = useState<DggAssetMaps | null>(null);
  const [messages, setMessages] = useState<LiveMsgItem[]>([]);
  const [connected, setConnected] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const seqRef = useRef(1);
  const seenKeysRef = useRef<Set<string>>(new Set());

  const showTimestamps = preferences.showTimestamps ?? defaults.chatShowTimestamps;
  const highlightDestiny = preferences.highlightDestiny ?? defaults.chatHighlightDestiny;
  const hideNsfw = preferences.hideNsfw ?? defaults.chatHideNsfw;
  const hideNsfl = preferences.hideNsfl ?? defaults.chatHideNsfl;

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
    let lastActivityAt = Date.now();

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
          const item: LiveMsgItem = {
            id: seqRef.current++,
            nick: parsed.nick,
            flairs: Array.isArray(parsed.features) ? parsed.features.join(',') : '',
            timestamp: ts,
            data: parsed.data,
          };
          setMessages((prev) => {
            const next = [...prev, item];
            return next.length > MAX_LIVE_MESSAGES ? next.slice(next.length - MAX_LIVE_MESSAGES) : next;
          });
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
      es?.close();
    };
  }, []);

  const visibleMessages = useMemo(() => {
    return messages.filter((m) => {
      if (hideNsfw && NSFW_RE.test(m.data)) return false;
      if (hideNsfl && NSFL_RE.test(m.data)) return false;
      return true;
    });
  }, [messages, hideNsfw, hideNsfl]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [visibleMessages]);

  return (
    <div className={`h-full w-full flex flex-col min-h-0 ${overlayMode ? 'bg-transparent' : 'bg-[#0e0f12]'}`}>
      {!overlayMode && (
        <div className="px-3 py-2 border-b border-zinc-800/90 bg-[#12151b] flex items-center justify-between text-xs shrink-0">
          <span className="font-semibold text-zinc-200">Live DGG Chat</span>
          <span className={`inline-flex items-center gap-1 ${connected ? 'text-emerald-400' : 'text-zinc-400'}`}>
            {connected ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            {connected ? 'Connected' : 'Connecting…'}
          </span>
        </div>
      )}

      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto py-1.5 space-y-0.5">
        {visibleMessages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center gap-2 text-xs text-zinc-400 px-4 text-center">
            <Loader2 className="w-5 h-5 animate-spin text-sky-400" />
            <span>{connected ? 'Connected — waiting for messages…' : 'Connecting to live DGG chat…'}</span>
          </div>
        ) : (
          visibleMessages.map((msg) => (
            <LiveChatRow
              key={msg.id}
              msg={msg}
              assets={assets}
              showTimestamps={showTimestamps}
              highlightDestiny={highlightDestiny}
            />
          ))
        )}
      </div>
    </div>
  );
}
