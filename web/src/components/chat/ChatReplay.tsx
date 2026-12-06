import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { AlertTriangle, ArrowDown, Check, Clock, Crosshair, Loader2, RotateCcw, Save, Search, Settings, X } from 'lucide-react';
import { api, type ChatMessage } from '../../api/client';
import { formatClock, formatClockUTC } from '../../lib/format';
import { loadDggAssets, resolveUserFlairs, type DggAssetMaps } from './dggAssets';

const CHUNK_MS = 5 * 60 * 1000; // Fetch 5-minute slices
const DEFAULT_MAX_LINES = 180;
const MIN_MAX_LINES = 20;
const MAX_MAX_LINES = 500;
const LINE_PRESETS = [50, 100, 180, 300, 500];

const LS_SHOW_TIMESTAMPS = 'omnivods:chat-show-timestamps';
const LS_MAX_LINES = 'omnivods:chat-max-lines';

// Polecat's DGG chat log archive begins on 2025-12-05 (and retains ~367 days of logs).
const POLECAT_EARLIEST_MS = Date.UTC(2025, 11, 5);
const POLECAT_RETENTION_MS = 367 * 24 * 60 * 60 * 1000;

function isOutsideChatRetention(vodDate?: string, effectiveStartMs?: number): boolean {
  const cutoffMs = Math.max(POLECAT_EARLIEST_MS, Date.now() - POLECAT_RETENTION_MS);
  if (effectiveStartMs !== undefined) {
    return effectiveStartMs < cutoffMs;
  }
  if (vodDate) {
    const parsed = Date.parse(`${vodDate}T23:59:59Z`);
    if (!Number.isNaN(parsed)) {
      return parsed < cutoffMs;
    }
  }
  return false;
}

const MENTION_TOKEN_RE = /^([@(]*)([A-Za-z0-9_]{2,24})([,.:;!?)]*)$/;

function messageMentionsHighlighted(
  text: string,
  highlightedLower: string[],
  emotes?: Map<string, unknown>
): boolean {
  if (highlightedLower.length === 0) return false;
  for (const tok of text.split(/\s+/)) {
    if (!tok || emotes?.has(tok)) continue;
    const m = MENTION_TOKEN_RE.exec(tok);
    if (m && highlightedLower.includes(m[2].toLowerCase())) {
      return true;
    }
  }
  return false;
}

function readStoredShowTimestamps(): boolean {
  try {
    const v = window.localStorage.getItem(LS_SHOW_TIMESTAMPS);
    return v === null ? true : v === 'true';
  } catch {
    return true;
  }
}

function readStoredMaxLines(): number {
  try {
    const raw = window.localStorage.getItem(LS_MAX_LINES);
    const parsed = raw ? Number.parseInt(raw, 10) : NaN;
    if (Number.isFinite(parsed)) {
      return Math.min(MAX_MAX_LINES, Math.max(MIN_MAX_LINES, parsed));
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_MAX_LINES;
}

interface BufferedMessage extends ChatMessage {
  displayTs: number;
}

function buildSortedBuffer(map: Map<number, ChatMessage>): BufferedMessage[] {
  const sorted = Array.from(map.values()).sort((a, b) => a.timestamp - b.timestamp || a.id - b.id);
  const out: BufferedMessage[] = new Array(sorted.length);
  let i = 0;
  while (i < sorted.length) {
    const ts = sorted[i].timestamp;
    let j = i + 1;
    while (j < sorted.length && sorted[j].timestamp === ts) {
      j++;
    }
    const count = j - i;
    const distribute = count > 1 && ts % 1000 === 0;
    for (let k = 0; k < count; k++) {
      out[i + k] = {
        ...sorted[i + k],
        displayTs: distribute ? ts + Math.floor((k * 1000) / count) : ts,
      };
    }
    i = j;
  }
  return out;
}

function comboCountClass(count: number): string {
  if (count >= 50) return 'text-xl font-black text-fuchsia-500 dark:text-fuchsia-400';
  if (count >= 30) return 'text-lg font-extrabold text-red-500 dark:text-red-400';
  if (count >= 20) return 'text-base font-extrabold text-orange-500 dark:text-orange-400';
  if (count >= 10) return 'text-sm font-bold text-amber-500 dark:text-amber-300';
  if (count >= 5) return 'text-[13px] font-bold text-amber-600 dark:text-amber-300';
  return 'text-xs font-bold text-zinc-700 dark:text-zinc-200';
}

interface ChatReplayProps {
  vodId: string;
  vodDate?: string;
  chatStartMs?: number;
  startTimeSource: 'manual' | 'kick' | 'sheet' | 'none';
  manualOffsetSec: number;
  currentTimeSec: number;
  isPlaying?: boolean;
  isAdmin?: boolean;
  settingsOpen?: boolean;
  onSettingsOpenChange?: (open: boolean) => void;
  externalSettingsBtnRef?: RefObject<HTMLButtonElement | null>;
  hideInternalSettingsButton?: boolean;
  onSeekToTime?: (vodSec: number) => void;
  onSaveSync: (payload: {
    manualOffsetSec?: number;
    manualStartMs?: number;
    clearManual?: boolean;
    scope?: 'user' | 'global';
  }) => Promise<void>;
}

interface RenderedItem {
  kind: 'msg' | 'combo';
  key: string;
  msg: ChatMessage;
  comboEmote?: string;
  comboCount?: number;
}

export function ChatReplay({
  vodId,
  vodDate,
  chatStartMs,
  startTimeSource,
  manualOffsetSec,
  currentTimeSec,
  isPlaying = false,
  isAdmin = false,
  settingsOpen,
  onSettingsOpenChange,
  externalSettingsBtnRef,
  hideInternalSettingsButton = false,
  onSeekToTime,
  onSaveSync,
}: ChatReplayProps) {
  const [assets, setAssets] = useState<DggAssetMaps | null>(null);
  const [offsetDelta, setOffsetDelta] = useState(0); // unsaved live nudge in seconds
  const [savingOffset, setSavingOffset] = useState(false);
  const [savedToast, setSavedToast] = useState(false);
  const [saveGlobally, setSaveGlobally] = useState(false);
  const [internalShowSettings, setInternalShowSettings] = useState(false);
  const showSettings = settingsOpen !== undefined ? settingsOpen : internalShowSettings;
  const setShowSettings = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      const resolved = typeof next === 'function' ? next(showSettings) : next;
      if (onSettingsOpenChange) {
        onSettingsOpenChange(resolved);
      } else {
        setInternalShowSettings(resolved);
      }
    },
    [showSettings, onSettingsOpenChange]
  );
  const [showManualInput, setShowManualInput] = useState(false);
  const [manualIsoInput, setManualIsoInput] = useState('');

  // Sync-by-message state
  const [syncQuery, setSyncQuery] = useState('');
  const [syncNick, setSyncNick] = useState('');
  const [syncDelaySec, setSyncDelaySec] = useState(2);
  const [syncSearching, setSyncSearching] = useState(false);
  const [syncResults, setSyncResults] = useState<ChatMessage[] | null>(null);
  const [syncSearchError, setSyncSearchError] = useState<string | null>(null);

  // Chat display preferences (persisted in localStorage)
  const [showTimestamps, setShowTimestamps] = useState<boolean>(readStoredShowTimestamps);
  const [maxLines, setMaxLines] = useState<number>(readStoredMaxLines);

  // Highlighted usernames (ordered list of display names, matched case-insensitively)
  const [highlightedUsers, setHighlightedUsers] = useState<string[]>([]);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  const [bufferVersion, setBufferVersion] = useState(0);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lastScrollTopRef = useRef(0);
  const programmaticScrollRef = useRef(false);
  const prevTimeSecRef = useRef(currentTimeSec);
  const settingsMenuRef = useRef<HTMLDivElement | null>(null);
  const settingsBtnRef = useRef<HTMLButtonElement | null>(null);
  const loadedChunksRef = useRef<Set<number>>(new Set());
  const inflightChunksRef = useRef<Set<number>>(new Set());
  const failedUntilRef = useRef<Map<number, number>>(new Map());
  const msgMapRef = useRef<Map<number, ChatMessage>>(new Map());
  const sortedMsgsRef = useRef<BufferedMessage[]>([]);
  const lastEndIdxRef = useRef(-1);

  // Reset local buffer when switching VODs
  useEffect(() => {
    loadedChunksRef.current.clear();
    inflightChunksRef.current.clear();
    failedUntilRef.current.clear();
    msgMapRef.current.clear();
    sortedMsgsRef.current = [];
    setOffsetDelta(0);
    setAutoScroll(true);
    setHighlightedUsers([]);
    setSyncQuery('');
    setSyncNick('');
    setSyncResults(null);
    setSyncSearchError(null);
    setError(null);
    setBufferVersion((v) => v + 1);
  }, [vodId]);

  useEffect(() => {
    loadDggAssets().then(setAssets);
  }, []);

  // Persist display preferences
  useEffect(() => {
    try {
      window.localStorage.setItem(LS_SHOW_TIMESTAMPS, String(showTimestamps));
    } catch {
      // ignore
    }
  }, [showTimestamps]);

  useEffect(() => {
    try {
      window.localStorage.setItem(LS_MAX_LINES, String(maxLines));
    } catch {
      // ignore
    }
  }, [maxLines]);

  // Close settings menu on outside click, and handle Escape for menu / highlight clear
  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (!showSettings) return;
      const target = e.target as Node;
      const inMenu = settingsMenuRef.current?.contains(target) ?? false;
      const inInternalBtn = settingsBtnRef.current?.contains(target) ?? false;
      const inExternalBtn = externalSettingsBtnRef?.current?.contains(target) ?? false;
      if (!inMenu && !inInternalBtn && !inExternalBtn) {
        setShowSettings(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (showSettings) {
        setShowSettings(false);
      } else if (highlightedUsers.length > 0) {
        setHighlightedUsers([]);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [showSettings, highlightedUsers.length]);

  const effectiveStartMs = chatStartMs !== undefined ? chatStartMs + offsetDelta * 1000 : undefined;
  const playheadMs =
    effectiveStartMs !== undefined ? effectiveStartMs + Math.floor(currentTimeSec * 1000) : undefined;
  const olderThanChatRetention = useMemo(
    () => isOutsideChatRetention(vodDate, effectiveStartMs),
    [vodDate, effectiveStartMs]
  );

  // Sub-second smooth playhead interpolation so messages & combos arrive one-by-one between player ticks
  const [smoothPlayheadMs, setSmoothPlayheadMs] = useState<number | undefined>(playheadMs);
  const basePlayheadRef = useRef<{ ms: number | undefined; at: number }>({
    ms: playheadMs,
    at: performance.now(),
  });

  useEffect(() => {
    basePlayheadRef.current = { ms: playheadMs, at: performance.now() };
    setSmoothPlayheadMs(playheadMs);
  }, [playheadMs]);

  useEffect(() => {
    if (!isPlaying || playheadMs === undefined) return;
    const timer = window.setInterval(() => {
      const base = basePlayheadRef.current;
      if (base.ms === undefined) return;
      const elapsed = Math.min(350, Math.floor(performance.now() - base.at));
      const estMs = base.ms + elapsed;
      const nextMsg = sortedMsgsRef.current[lastEndIdxRef.current + 1];
      if (nextMsg && nextMsg.displayTs <= estMs) {
        setSmoothPlayheadMs(estMs);
      }
    }, 50);
    return () => window.clearInterval(timer);
  }, [isPlaying, playheadMs !== undefined]);

  const activePlayheadMs = smoothPlayheadMs ?? playheadMs;

  const ensureChunkLoaded = useCallback(async (chunkStartMs: number) => {
    if (loadedChunksRef.current.has(chunkStartMs) || inflightChunksRef.current.has(chunkStartMs)) {
      return;
    }
    const retryAt = failedUntilRef.current.get(chunkStartMs);
    if (retryAt && Date.now() < retryAt) {
      return;
    }
    inflightChunksRef.current.add(chunkStartMs);
    setLoading(true);
    setError(null);
    try {
      const res = await api.getChat(chunkStartMs, chunkStartMs + CHUNK_MS - 1);
      for (const m of res.messages) {
        msgMapRef.current.set(m.id, m);
      }
      sortedMsgsRef.current = buildSortedBuffer(msgMapRef.current);
      loadedChunksRef.current.add(chunkStartMs);
      failedUntilRef.current.delete(chunkStartMs);
      setBufferVersion((v) => v + 1);
    } catch (e) {
      failedUntilRef.current.set(chunkStartMs, Date.now() + 30_000);
      setError(e instanceof Error ? e.message : 'Failed to load chat logs');
    } finally {
      inflightChunksRef.current.delete(chunkStartMs);
      if (inflightChunksRef.current.size === 0) {
        setLoading(false);
      }
    }
  }, []);

  // Debounced prefetch of current chunk + previous chunk (for immediate context on scrub) + next chunk
  useEffect(() => {
    if (playheadMs === undefined) return;
    const currentChunk = Math.floor(playheadMs / CHUNK_MS) * CHUNK_MS;
    const timer = window.setTimeout(() => {
      void ensureChunkLoaded(currentChunk);
      void ensureChunkLoaded(currentChunk - CHUNK_MS);
      if (playheadMs - currentChunk > CHUNK_MS * 0.5) {
        void ensureChunkLoaded(currentChunk + CHUNK_MS);
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [playheadMs, ensureChunkLoaded]);

  // Index of known chatters in the loaded buffer for detecting in-message username mentions
  const knownNicks = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of sortedMsgsRef.current) {
      if (m.nick) {
        map.set(m.nick.toLowerCase(), m.nick);
      }
    }
    return map;
  }, [bufferVersion]);

  const highlightedLower = useMemo(
    () => highlightedUsers.map((u) => u.toLowerCase()),
    [highlightedUsers]
  );

  // Clicking an author's name highlights all their messages (or toggles off if already the sole highlight)
  const handleAuthorClick = useCallback((nick: string) => {
    const lower = nick.toLowerCase();
    setHighlightedUsers((prev) => {
      if (prev.length === 1 && prev[0].toLowerCase() === lower) {
        return [];
      }
      return [nick];
    });
  }, []);

  // Clicking a mentioned name inside a message highlights both the message author and the clicked name
  const handleMentionClick = useCallback((authorNick: string, mentionedNick: string) => {
    const aLower = authorNick.toLowerCase();
    const mLower = mentionedNick.toLowerCase();
    const next = aLower === mLower ? [authorNick] : [authorNick, mentionedNick];
    const nextLowerSet = new Set(next.map((n) => n.toLowerCase()));
    setHighlightedUsers((prev) => {
      if (prev.length === nextLowerSet.size && prev.every((u) => nextLowerSet.has(u.toLowerCase()))) {
        return [];
      }
      return next;
    });
  }, []);

  // Binary search up to activePlayheadMs and slice last maxLines rendered items, collapsing emote combos
  const visibleItems = useMemo<RenderedItem[]>(() => {
    if (activePlayheadMs === undefined) {
      lastEndIdxRef.current = -1;
      return [];
    }
    const all = sortedMsgsRef.current;
    if (all.length === 0) {
      lastEndIdxRef.current = -1;
      return [];
    }

    // Find upper bound (last index with displayTs <= activePlayheadMs)
    let lo = 0;
    let hi = all.length - 1;
    let endIdx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (all[mid].displayTs <= activePlayheadMs) {
        endIdx = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    lastEndIdxRef.current = endIdx;
    if (endIdx < 0) return [];

    // Take a generous raw slice so combo collapsing still yields up to maxLines rendered items
    const rawWindow = Math.min(all.length, maxLines * 2 + 40);
    const startIdx = Math.max(0, endIdx - rawWindow + 1);
    const slice = all.slice(startIdx, endIdx + 1);

    // Collapse consecutive pure-emote combos like DGG chat
    const out: RenderedItem[] = [];
    const emotesMap = assets?.emotes;
    for (const msg of slice) {
      const trimmed = msg.text.trim();
      const isSingleEmote = emotesMap ? emotesMap.has(trimmed) : false;
      if (isSingleEmote && out.length > 0) {
        const prev = out[out.length - 1];
        if (prev.kind === 'combo' && prev.comboEmote === trimmed) {
          prev.comboCount = (prev.comboCount ?? 2) + 1;
          prev.msg = msg;
          continue;
        }
        if (prev.kind === 'msg' && prev.msg.text.trim() === trimmed) {
          out[out.length - 1] = {
            kind: 'combo',
            key: `combo-${prev.msg.id}`,
            msg,
            comboEmote: trimmed,
            comboCount: 2,
          };
          continue;
        }
      }
      out.push({ kind: 'msg', key: String(msg.id), msg });
    }
    return out.length > maxLines ? out.slice(out.length - maxLines) : out;
  }, [activePlayheadMs, bufferVersion, assets, maxLines]);

  // Re-enable auto-scroll whenever the player jumps to a different timestamp (seekbar drag, chapter jump, etc.)
  useEffect(() => {
    const delta = Math.abs(currentTimeSec - prevTimeSecRef.current);
    prevTimeSecRef.current = currentTimeSec;
    if (delta > 2.5) {
      setAutoScroll(true);
    }
  }, [currentTimeSec]);

  // Keep scrolled to bottom before paint when autoScroll is enabled
  useLayoutEffect(() => {
    if (!autoScroll || !scrollRef.current) return;
    const el = scrollRef.current;
    programmaticScrollRef.current = true;
    el.scrollTop = el.scrollHeight;
    lastScrollTopRef.current = el.scrollTop;
    const raf = window.requestAnimationFrame(() => {
      programmaticScrollRef.current = false;
    });
    return () => window.cancelAnimationFrame(raf);
  }, [visibleItems, autoScroll]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    if (nearBottom) {
      setAutoScroll(true);
    } else if (!programmaticScrollRef.current && el.scrollTop < lastScrollTopRef.current - 4) {
      // Only pause auto-scroll when the user actively scrolls upward
      setAutoScroll(false);
    }
    lastScrollTopRef.current = el.scrollTop;
  };

  const syncScope: 'user' | 'global' = isAdmin && saveGlobally ? 'global' : 'user';

  const handleSaveOffset = async () => {
    setSavingOffset(true);
    try {
      await onSaveSync({ manualOffsetSec: manualOffsetSec + offsetDelta, scope: syncScope });
      setOffsetDelta(0);
      setSavedToast(true);
      window.setTimeout(() => setSavedToast(false), 1800);
    } finally {
      setSavingOffset(false);
    }
  };

  const handleApplyManualStart = async () => {
    const ms = Date.parse(manualIsoInput);
    if (Number.isNaN(ms)) return;
    setSavingOffset(true);
    try {
      await onSaveSync({ manualStartMs: ms, manualOffsetSec: 0, scope: syncScope });
      setOffsetDelta(0);
      setShowManualInput(false);
    } finally {
      setSavingOffset(false);
    }
  };

  const handleSearchForSync = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = syncQuery.trim();
    if (q.length < 2) return;
    setSyncSearching(true);
    setSyncSearchError(null);
    try {
      const res = await api.searchChat({
        q,
        nick: syncNick.trim() || undefined,
        aroundMs: playheadMs,
        date: playheadMs === undefined ? vodDate : undefined,
      });
      setSyncResults(res.messages);
    } catch (err) {
      setSyncSearchError(err instanceof Error ? err.message : 'Search failed');
      setSyncResults(null);
    } finally {
      setSyncSearching(false);
    }
  };

  const handleSyncToMessage = async (msg: ChatMessage) => {
    // At currentTimeSec, real chat time should be msg.timestamp + syncDelaySec (so the message just appeared on screen).
    const newStartMs = msg.timestamp - Math.floor(currentTimeSec * 1000) + syncDelaySec * 1000;
    setSavingOffset(true);
    try {
      await onSaveSync({ manualStartMs: newStartMs, manualOffsetSec: 0, scope: syncScope });
      setOffsetDelta(0);
      setSyncResults(null);
      setSyncQuery('');
      setSavedToast(true);
      window.setTimeout(() => setSavedToast(false), 1800);
    } finally {
      setSavingOffset(false);
    }
  };

  const totalOffset = manualOffsetSec + offsetDelta;
  const hasHighlight = highlightedLower.length > 0;
  const hasStatusBanner = hasHighlight || effectiveStartMs === undefined || totalOffset !== 0;
  const showTopBar = hasStatusBanner || !hideInternalSettingsButton;

  return (
    <div className="relative flex flex-col h-full bg-zinc-50 dark:bg-[#0e0f12] text-[13px] leading-[1.38] max-lg:landscape:text-[12px] max-lg:landscape:leading-[1.3]">
      {/* Slim Chat Status / Settings Bar (hidden when empty & cog lives in tab bar) */}
      {showTopBar && (
        <div className="h-8 max-lg:landscape:h-6 px-2.5 max-lg:landscape:px-2 bg-white dark:bg-[#14161b] border-b border-zinc-200 dark:border-zinc-800/90 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5 min-w-0 overflow-hidden">
            {hasHighlight ? (
              <>
                <span className="text-[11px] text-zinc-500 dark:text-zinc-400 shrink-0">Highlight:</span>
                {highlightedUsers.map((u, idx) => (
                  <span
                    key={u.toLowerCase()}
                    className={`px-1.5 py-0.5 rounded text-[11px] font-medium truncate max-w-[110px] ${
                      idx === 0
                        ? 'bg-sky-500/15 dark:bg-sky-500/20 text-sky-700 dark:text-sky-300 border border-sky-500/30'
                        : 'bg-amber-500/15 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/30'
                    }`}
                  >
                    {u}
                  </span>
                ))}
                <button
                  type="button"
                  onClick={() => setHighlightedUsers([])}
                  className="p-0.5 rounded text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-zinc-800 cursor-pointer shrink-0"
                  title="Clear highlight (Esc)"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </>
            ) : effectiveStartMs === undefined ? (
              <button
                type="button"
                onClick={() => {
                  setShowSettings(true);
                  setShowManualInput(true);
                }}
                className="inline-flex items-center gap-1 text-[11px] text-amber-600 hover:text-amber-700 dark:text-amber-300 dark:hover:text-amber-200 cursor-pointer"
              >
                <Clock className="w-3 h-3" />
                No start time — click to configure
              </button>
            ) : totalOffset !== 0 ? (
              <button
                type="button"
                onClick={() => setShowSettings((s) => !s)}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800/80 dark:hover:bg-zinc-700/80 text-[11px] font-mono text-zinc-700 dark:text-zinc-300 cursor-pointer"
                title="Chat delay offset active — click to adjust"
              >
                Delay {totalOffset > 0 ? `+${totalOffset}s` : `${totalOffset}s`}
                {offsetDelta !== 0 && <span className="w-1.5 h-1.5 rounded-full bg-sky-500 dark:bg-sky-400" />}
              </button>
            ) : null}
          </div>

          {!hideInternalSettingsButton && (
            <button
              ref={settingsBtnRef}
              type="button"
              onClick={() => setShowSettings((s) => !s)}
              className={`relative p-1 rounded transition-colors cursor-pointer shrink-0 ${
                showSettings
                  ? 'bg-zinc-200 text-zinc-900 dark:bg-zinc-700 dark:text-white'
                  : 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-800'
              }`}
              title="Chat settings"
              aria-label="Chat settings"
            >
              <Settings className="w-3.5 h-3.5" />
              {offsetDelta !== 0 && !showSettings && (
                <span className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-sky-500 dark:bg-sky-400" />
              )}
            </button>
          )}
        </div>
      )}

      {/* Chat Settings Popover Menu */}
      {showSettings && (
        <div
          ref={settingsMenuRef}
          className={`absolute right-2 ${showTopBar ? 'top-9' : 'top-2'} z-30 w-[315px] max-w-[calc(100%-1rem)] max-h-[calc(100%-1.5rem)] overflow-y-auto dgg-scroll rounded-lg bg-white dark:bg-[#171a21] border border-zinc-200 dark:border-zinc-700/90 shadow-2xl p-3 space-y-3.5 text-xs`}
        >
          <div className="flex items-center justify-between border-b border-zinc-200 dark:border-zinc-800 pb-2">
            <span className="font-semibold text-zinc-900 dark:text-zinc-100">Chat Settings</span>
            <button
              type="button"
              onClick={() => setShowSettings(false)}
              className="p-0.5 rounded text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-zinc-800 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Display Preferences */}
          <div className="space-y-3">
            <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
              <span className="text-zinc-700 dark:text-zinc-200">Show timestamps</span>
              <button
                type="button"
                role="switch"
                aria-checked={showTimestamps}
                onClick={() => setShowTimestamps((v) => !v)}
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                  showTimestamps ? 'bg-sky-500' : 'bg-zinc-300 dark:bg-zinc-700'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                    showTimestamps ? 'translate-x-4.5' : 'translate-x-1'
                  }`}
                />
              </button>
            </label>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-zinc-700 dark:text-zinc-200">Visible chat lines</span>
                <span className="font-mono text-[11px] text-sky-600 dark:text-sky-300">{maxLines}</span>
              </div>
              <input
                type="range"
                min={MIN_MAX_LINES}
                max={MAX_MAX_LINES}
                step={10}
                value={maxLines}
                onChange={(e) => setMaxLines(Number(e.target.value))}
                className="w-full accent-sky-500 cursor-pointer"
              />
              <div className="flex items-center justify-between gap-1">
                {LINE_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setMaxLines(preset)}
                    className={`flex-1 py-0.5 rounded text-[11px] font-mono cursor-pointer transition-colors ${
                      maxLines === preset
                        ? 'bg-sky-600 text-white'
                        : 'bg-zinc-100 hover:bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:hover:bg-zinc-700 dark:text-zinc-300'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Delay / Offset Sync Controls */}
          <div className="border-t border-zinc-200 dark:border-zinc-800 pt-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-medium text-zinc-800 dark:text-zinc-200">Chat Delay / Offset</span>
              <span className="font-mono text-[11px] text-zinc-600 dark:text-zinc-300">
                {totalOffset >= 0 ? `+${totalOffset}s` : `${totalOffset}s`}
              </span>
            </div>

            {isAdmin && (
              <label className="flex items-center justify-between gap-2 px-2 py-1.5 rounded bg-amber-500/10 border border-amber-500/30 cursor-pointer select-none">
                <span className="text-[11px] text-amber-700 dark:text-amber-200">Save globally for all users (Admin)</span>
                <input
                  type="checkbox"
                  checked={saveGlobally}
                  onChange={(e) => setSaveGlobally(e.target.checked)}
                  className="accent-amber-500 dark:accent-amber-400 cursor-pointer"
                />
              </label>
            )}

            {effectiveStartMs !== undefined ? (
              <>
                <div className="grid grid-cols-6 gap-1">
                  {[-30, -5, -1, 1, 5, 30].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setOffsetDelta((prev) => prev + d)}
                      className="py-1 rounded bg-zinc-100 hover:bg-zinc-200 text-zinc-800 dark:bg-zinc-800 dark:hover:bg-zinc-700 dark:text-zinc-200 font-mono text-[11px] cursor-pointer"
                    >
                      {d > 0 ? `+${d}s` : `${d}s`}
                    </button>
                  ))}
                </div>

                {(offsetDelta !== 0 || savedToast) && (
                  <div className="flex items-center justify-end gap-1.5 pt-0.5">
                    {offsetDelta !== 0 && (
                      <>
                        <button
                          type="button"
                          onClick={() => setOffsetDelta(0)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-zinc-200 hover:bg-zinc-300 text-zinc-700 dark:bg-zinc-800 dark:hover:bg-zinc-700 dark:text-zinc-300 text-[11px] cursor-pointer"
                          title="Reset unsaved nudge"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Reset
                        </button>
                        <button
                          type="button"
                          disabled={savingOffset}
                          onClick={handleSaveOffset}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white text-[11px] cursor-pointer"
                          title="Save offset for this VOD"
                        >
                          <Save className="w-3 h-3" />
                          Save
                        </button>
                      </>
                    )}
                    {savedToast && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400">
                        <Check className="w-3.5 h-3.5" /> Saved
                      </span>
                    )}
                  </div>
                )}
              </>
            ) : (
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Set a stream start timestamp below to enable chat sync.
              </p>
            )}
          </div>

          {/* Sync by Chat Message */}
          <div className="border-t border-zinc-200 dark:border-zinc-800 pt-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-medium text-zinc-800 dark:text-zinc-200 inline-flex items-center gap-1">
                <Crosshair className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                Sync by message
              </span>
              <label className="inline-flex items-center gap-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                <span>Delay</span>
                <input
                  type="number"
                  min={-10}
                  max={15}
                  value={syncDelaySec}
                  onChange={(e) => setSyncDelaySec(Number(e.target.value) || 0)}
                  className="w-11 bg-zinc-50 dark:bg-[#0b0c0e] border border-zinc-300 dark:border-zinc-700 rounded px-1 py-0.5 text-[11px] font-mono text-zinc-900 dark:text-zinc-100 text-center"
                  title="Extra seconds added to account for stream/reaction delay"
                />
                <span>s</span>
              </label>
            </div>

            <form onSubmit={handleSearchForSync} className="space-y-1.5">
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={syncQuery}
                  onChange={(e) => setSyncQuery(e.target.value)}
                  placeholder="Message seen on screen..."
                  className="flex-1 min-w-0 bg-zinc-50 dark:bg-[#0b0c0e] border border-zinc-300 dark:border-zinc-700 rounded px-2 py-1 text-[11px] text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-500"
                />
                <button
                  type="submit"
                  disabled={syncSearching || syncQuery.trim().length < 2}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-[11px] cursor-pointer shrink-0"
                >
                  {syncSearching ? <Loader2 className="w-3 h-3 animate-spin" /> : <Search className="w-3 h-3" />}
                  Find
                </button>
              </div>
              <input
                type="text"
                value={syncNick}
                onChange={(e) => setSyncNick(e.target.value)}
                placeholder="Username (optional)"
                className="w-full bg-zinc-50 dark:bg-[#0b0c0e] border border-zinc-300 dark:border-zinc-700/80 rounded px-2 py-1 text-[11px] text-zinc-800 dark:text-zinc-200 placeholder:text-zinc-500"
              />
            </form>

            {syncSearchError && (
              <p className="text-[11px] text-red-600 dark:text-red-400">{syncSearchError}</p>
            )}

            {syncResults !== null && (
              <div className="max-h-40 overflow-y-auto dgg-scroll space-y-1 pr-0.5">
                {syncResults.length === 0 ? (
                  <p className="text-[11px] text-zinc-500 py-1">
                    No matching message found near this time.
                  </p>
                ) : (
                  syncResults.map((m) => {
                    const diffSec =
                      playheadMs !== undefined ? Math.round((m.timestamp - playheadMs) / 1000) : null;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        disabled={savingOffset}
                        onClick={() => handleSyncToMessage(m)}
                        className="w-full text-left p-1.5 rounded bg-zinc-50 dark:bg-[#0e1015] hover:bg-sky-500/15 border border-zinc-200 dark:border-zinc-800 hover:border-sky-500/40 transition-colors cursor-pointer"
                        title={`Click to sync chat to this message (+${syncDelaySec}s)`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[10px] mb-0.5">
                          <span className="font-semibold text-sky-700 dark:text-sky-300 truncate">{m.nick}</span>
                          <span className="font-mono text-zinc-500 dark:text-zinc-400 shrink-0">
                            {formatClock(m.timestamp)}
                            {diffSec !== null && (
                              <span className="ml-1 text-zinc-400 dark:text-zinc-500">
                                ({diffSec >= 0 ? `+${diffSec}s` : `${diffSec}s`})
                              </span>
                            )}
                          </span>
                        </div>
                        <div className="text-[11px] text-zinc-700 dark:text-zinc-300 line-clamp-2 break-words">
                          {m.text}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>

          {/* Stream Start Timestamp Source & Manual Override */}
          <div className="border-t border-zinc-200 dark:border-zinc-800 pt-3 space-y-2 text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-zinc-500 dark:text-zinc-400">Sync source</span>
              <span
                className={`px-1.5 py-0.5 rounded font-medium ${
                  startTimeSource === 'kick'
                    ? 'bg-emerald-500/15 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                    : startTimeSource === 'sheet'
                      ? 'bg-sky-500/15 dark:bg-sky-500/20 text-sky-700 dark:text-sky-300'
                      : startTimeSource === 'manual'
                        ? 'bg-purple-500/15 dark:bg-purple-500/20 text-purple-700 dark:text-purple-300'
                        : 'bg-zinc-200 dark:bg-zinc-700/50 text-zinc-600 dark:text-zinc-400'
                }`}
              >
                {startTimeSource === 'kick'
                  ? 'Kick VOD metadata'
                  : startTimeSource === 'sheet'
                    ? 'Google Sheet'
                    : startTimeSource === 'manual'
                      ? 'Manual override'
                      : 'Not set'}
              </span>
            </div>

            {playheadMs !== undefined && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-zinc-500 dark:text-zinc-400">Chat replay clock (UTC)</span>
                <span className="font-mono text-zinc-700 dark:text-zinc-300">{formatClockUTC(playheadMs)}</span>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => {
                  if (!showManualInput && effectiveStartMs) {
                    setManualIsoInput(new Date(effectiveStartMs).toISOString().slice(0, 19) + 'Z');
                  }
                  setShowManualInput((s) => !s);
                }}
                className="inline-flex items-center gap-1 text-sky-600 hover:text-sky-500 dark:text-sky-400 dark:hover:text-sky-300 cursor-pointer"
              >
                <Clock className="w-3 h-3" />
                {showManualInput ? 'Hide manual start' : 'Set custom UTC start'}
              </button>
            </div>

            {showManualInput && (
              <div className="flex items-center gap-1.5 pt-1">
                <input
                  type="text"
                  value={manualIsoInput}
                  onChange={(e) => setManualIsoInput(e.target.value)}
                  placeholder="2026-12-01T17:50:00Z"
                  className="flex-1 bg-zinc-50 dark:bg-[#0b0c0e] border border-zinc-300 dark:border-zinc-700 rounded px-2 py-1 text-[11px] font-mono text-zinc-900 dark:text-zinc-100"
                />
                <button
                  type="button"
                  onClick={handleApplyManualStart}
                  disabled={savingOffset}
                  className="px-2 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white text-[11px] cursor-pointer"
                >
                  Apply
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Chat Messages Area */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        onClick={(e) => {
          if (!hasHighlight) return;
          if ((e.target as HTMLElement).closest('button, a')) return;
          if (window.getSelection()?.toString()) return;
          setHighlightedUsers([]);
        }}
        className="relative flex-1 overflow-y-auto dgg-scroll px-2.5 py-2 space-y-1 break-words"
      >
        {effectiveStartMs === undefined ? (
          <div className="h-full flex flex-col items-center justify-center text-center text-zinc-500 p-4 gap-3">
            {olderThanChatRetention ? (
              <div className="max-w-xs rounded-lg bg-amber-500/10 border border-amber-500/30 p-3 text-amber-800 dark:text-amber-300 text-xs space-y-1.5">
                <div className="inline-flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  Chat replay unavailable
                </div>
                <p className="text-[11px] leading-relaxed text-amber-700/90 dark:text-amber-200/80">
                  DGG chat logs from Polecat are only retained for ~1 year (367 days), so chat replay isn&apos;t available for older VODs.
                </p>
              </div>
            ) : (
              <p>No stream start time is known for this VOD yet.</p>
            )}
            <button
              type="button"
              onClick={() => {
                setShowSettings(true);
                setShowManualInput(true);
              }}
              className="px-3 py-1.5 rounded bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium cursor-pointer"
            >
              Set UTC start time
            </button>
          </div>
        ) : error ? (
          <div className="p-3 rounded bg-red-500/10 border border-red-500/30 text-red-700 dark:text-red-300 text-xs">
            Chat load error: {error}
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center text-zinc-500 text-xs gap-2 p-4">
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin text-sky-500 dark:text-sky-400" />
                <span>Loading DGG chat logs...</span>
              </>
            ) : olderThanChatRetention ? (
              <div className="max-w-xs rounded-lg bg-amber-500/10 border border-amber-500/30 p-3 text-amber-800 dark:text-amber-300 text-xs space-y-1.5">
                <div className="inline-flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  Chat replay unavailable
                </div>
                <p className="text-[11px] leading-relaxed text-amber-700/90 dark:text-amber-200/80">
                  DGG chat logs from Polecat are only retained for ~1 year (367 days), so chat replay isn&apos;t available for older VODs.
                </p>
              </div>
            ) : (
              <span>No chat messages at this timestamp yet.</span>
            )}
          </div>
        ) : (
          visibleItems.map((item) => {
            if (item.kind === 'combo' && item.comboEmote) {
              const hasEmote = assets?.emotes.has(item.comboEmote);
              return (
                <div
                  key={item.key}
                  className={`msg-chat msg-emote flex items-center gap-1.5 py-1 text-zinc-700 dark:text-zinc-300 transition-opacity ${
                    hasHighlight ? 'opacity-35' : ''
                  }`}
                >
                  {hasEmote ? (
                    <span
                      className={`emote ${item.comboEmote}`}
                      title={item.comboEmote}
                      style={{ marginTop: 0, top: 0 }}
                    >
                      {item.comboEmote}
                    </span>
                  ) : (
                    <span>{item.comboEmote}</span>
                  )}
                  <span
                    key={item.comboCount}
                    className={`dgg-combo-pop inline-block leading-none ${comboCountClass(item.comboCount ?? 2)}`}
                  >
                    {item.comboCount}x
                  </span>
                  <span className="text-[11px] text-zinc-500 uppercase tracking-wide">Combo</span>
                </div>
              );
            }

            const { msg } = item;
            const { icons, nickColor } = assets
              ? resolveUserFlairs(msg.flairs, assets.flairs)
              : { icons: [], nickColor: '' };
            const isGreentext = msg.text.startsWith('>');

            const highlightIdx = hasHighlight
              ? highlightedLower.indexOf(msg.nick.toLowerCase())
              : -1;
            const isHighlighted = highlightIdx >= 0;
            const mentionsHighlighted =
              hasHighlight && !isHighlighted
                ? messageMentionsHighlighted(msg.text, highlightedLower, assets?.emotes)
                : false;

            const rowHighlightClass = isHighlighted
              ? highlightIdx === 0
                ? 'bg-sky-500/15 border-l-2 border-sky-500 dark:border-sky-400 pl-1.5 -ml-1.5 pr-1 -mr-1'
                : 'bg-amber-500/15 border-l-2 border-amber-500 dark:border-amber-400 pl-1.5 -ml-1.5 pr-1 -mr-1'
              : hasHighlight && !mentionsHighlighted
                ? 'opacity-35 hover:opacity-85 px-1 -mx-1 hover:bg-black/[0.04] dark:hover:bg-white/[0.03]'
                : 'px-1 -mx-1 hover:bg-black/[0.04] dark:hover:bg-white/[0.03]';

            return (
              <div
                key={item.key}
                className={`msg-chat py-0.5 rounded transition-opacity ${rowHighlightClass}`}
              >
                {showTimestamps && (
                  <button
                    type="button"
                    onClick={() => {
                      if (onSeekToTime && effectiveStartMs !== undefined) {
                        const sec = Math.max(0, (msg.timestamp - effectiveStartMs) / 1000);
                        onSeekToTime(sec);
                      }
                    }}
                    className="text-[10px] font-mono text-zinc-400 dark:text-zinc-600 hover:text-sky-600 dark:hover:text-sky-400 mr-1.5 cursor-pointer"
                    title="Jump video to this message"
                  >
                    {formatClock(msg.timestamp)}
                  </button>
                )}
                {icons.map((f) => (
                  <img
                    key={f.name}
                    src={f.image![0].url}
                    alt={f.label}
                    title={f.label}
                    className="dgg-flair"
                    loading="lazy"
                  />
                ))}
                <button
                  type="button"
                  onClick={() => handleAuthorClick(msg.nick)}
                  className="font-semibold mr-1 hover:underline cursor-pointer text-left text-zinc-800 dark:text-[#d4d6dc]"
                  style={nickColor ? { color: nickColor } : undefined}
                  title={`Highlight messages from ${msg.nick}`}
                >
                  {msg.nick}:
                </button>
                <span className={isGreentext ? 'text-emerald-700 dark:text-[#789922]' : 'text-zinc-800 dark:text-[#e2e4e9]'}>
                  <MessageText
                    text={msg.text}
                    authorNick={msg.nick}
                    assets={assets}
                    knownNicks={knownNicks}
                    highlightedLower={highlightedLower}
                    onMentionClick={handleMentionClick}
                  />
                </span>
              </div>
            );
          })
        )}

        {loading && visibleItems.length > 0 && (
          <div className="sticky bottom-1 flex justify-end pointer-events-none">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/95 dark:bg-zinc-900/90 border border-zinc-300 dark:border-zinc-700 text-[10px] text-zinc-700 dark:text-zinc-300">
              <Loader2 className="w-3 h-3 animate-spin" /> Buffering
            </span>
          </div>
        )}
      </div>

      {!autoScroll && (
        <button
          type="button"
          onClick={() => {
            setAutoScroll(true);
            if (scrollRef.current) {
              scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
            }
          }}
          className="mx-3 mb-2 py-1 rounded bg-sky-600/90 hover:bg-sky-500 text-white text-xs font-medium inline-flex items-center justify-center gap-1 cursor-pointer"
        >
          <ArrowDown className="w-3.5 h-3.5" />
          More messages below
        </button>
      )}
    </div>
  );
}

interface MessageTextProps {
  text: string;
  authorNick: string;
  assets: DggAssetMaps | null;
  knownNicks: Map<string, string>;
  highlightedLower: string[];
  onMentionClick: (authorNick: string, mentionedNick: string) => void;
}

function MessageText({
  text,
  authorNick,
  assets,
  knownNicks,
  highlightedLower,
  onMentionClick,
}: MessageTextProps) {
  const tokens = text.split(/(\s+)/);
  return (
    <>
      {tokens.map((tok, i) => {
        if (!tok || /^\s+$/.test(tok)) return <Fragment key={i}>{tok}</Fragment>;

        const emote = assets?.emotes.get(tok);
        if (emote) {
          return (
            <span key={i} className={`emote ${tok}`} title={tok}>
              {tok}
            </span>
          );
        }

        if (/^https?:\/\/\S+$/i.test(tok)) {
          return (
            <a
              key={i}
              href={tok}
              target="_blank"
              rel="noreferrer"
              className="text-sky-600 dark:text-sky-400 hover:underline break-all"
            >
              {tok}
            </a>
          );
        }

        const mentionMatch = MENTION_TOKEN_RE.exec(tok);
        if (mentionMatch) {
          const [, prefix, name, suffix] = mentionMatch;
          const lower = name.toLowerCase();
          const hasAt = prefix.includes('@');
          const canonical = knownNicks.get(lower);

          const hlIdx = highlightedLower.indexOf(lower);
          if (hasAt || hlIdx >= 0 || (name.length >= 3 && canonical !== undefined)) {
            const targetNick = canonical ?? name;
            const mentionClass =
              hlIdx === 0
                ? 'text-sky-700 dark:text-sky-300 font-semibold underline decoration-sky-500/70 dark:decoration-sky-400/70'
                : hlIdx > 0
                  ? 'text-amber-700 dark:text-amber-300 font-semibold underline decoration-amber-500/70 dark:decoration-amber-400/70'
                  : 'hover:underline hover:text-sky-600 dark:hover:text-sky-300';
            return (
              <Fragment key={i}>
                {prefix}
                <button
                  type="button"
                  onClick={() => onMentionClick(authorNick, targetNick)}
                  className={`inline p-0 m-0 bg-transparent border-0 font-inherit cursor-pointer ${mentionClass}`}
                  title={`Highlight conversation between ${authorNick} and ${targetNick}`}
                >
                  {name}
                </button>
                {suffix}
              </Fragment>
            );
          }
        }

        return <Fragment key={i}>{tok}</Fragment>;
      })}
    </>
  );
}
