import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { AlertTriangle, ArrowDown, Check, ChevronLeft, ChevronRight, Clock, Crosshair, Loader2, RotateCcw, Search, Settings, X } from 'lucide-react';
import { api, type ChatMessage } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { formatClock, formatClockUTC } from '../../lib/format';
import { loadDggAssets, resolveUserFlairs, type DggAssetMaps } from './dggAssets';

const CHUNK_MS = 5 * 60 * 1000; // Fetch 5-minute slices
const MIN_MAX_LINES = 20;
const MAX_MAX_LINES = 500;
const LINE_PRESETS = [50, 100, 180, 300, 500];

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

interface BufferedMessage extends ChatMessage {
  displayTs: number;
}

function buildBufferedSlice(raw: ChatMessage[]): BufferedMessage[] {
  const sorted = raw.slice().sort((a, b) => a.timestamp - b.timestamp || a.id - b.id);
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

function buildSortedBuffer(map: Map<number, ChatMessage>): BufferedMessage[] {
  return buildBufferedSlice(Array.from(map.values()));
}

function mergeSortedBuffers(existing: BufferedMessage[], incoming: BufferedMessage[]): BufferedMessage[] {
  if (existing.length === 0) return incoming;
  if (incoming.length === 0) return existing;
  const out: BufferedMessage[] = [];
  let i = 0;
  let j = 0;
  while (i < existing.length && j < incoming.length) {
    const a = existing[i];
    const b = incoming[j];
    const cmp = a.timestamp - b.timestamp || a.id - b.id;
    if (cmp < 0) {
      out.push(a);
      i++;
    } else if (cmp > 0) {
      out.push(b);
      j++;
    } else {
      out.push(b);
      i++;
      j++;
    }
  }
  while (i < existing.length) out.push(existing[i++]);
  while (j < incoming.length) out.push(incoming[j++]);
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
  hasPersonalSync?: boolean;
  currentTimeSec: number;
  isPlaying?: boolean;
  isAdmin?: boolean;
  settingsOpen?: boolean;
  onSettingsOpenChange?: (open: boolean) => void;
  externalSettingsBtnRef?: RefObject<HTMLButtonElement | null>;
  hideInternalSettingsButton?: boolean;
  hideSyncControls?: boolean;
  chatSide?: 'left' | 'right';
  onToggleChatSide?: () => void;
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
  hasPersonalSync = false,
  currentTimeSec,
  isPlaying = false,
  settingsOpen,
  onSettingsOpenChange,
  externalSettingsBtnRef,
  hideInternalSettingsButton = false,
  hideSyncControls = false,
  chatSide = 'right',
  onToggleChatSide,
  onSeekToTime,
  onSaveSync,
}: ChatReplayProps) {
  const [assets, setAssets] = useState<DggAssetMaps | null>(null);
  const [pendingOffset, setPendingOffset] = useState<number | null>(null); // pending target delay in seconds before debounced auto-save
  const [savingOffset, setSavingOffset] = useState(false);
  const [savedToast, setSavedToast] = useState(false);
  const onSaveSyncRef = useRef(onSaveSync);
  onSaveSyncRef.current = onSaveSync;
  const saveSeqRef = useRef(0);
  const savedToastTimerRef = useRef<number | null>(null);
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
  const [syncSearchHadNick, setSyncSearchHadNick] = useState(false);
  const [syncDelaySec, setSyncDelaySec] = useState(2);
  const [syncSearching, setSyncSearching] = useState(false);
  const [syncResults, setSyncResults] = useState<ChatMessage[] | null>(null);
  const [syncSearchError, setSyncSearchError] = useState<string | null>(null);

  const { user, preferences, defaults, updatePreferences } = useAuth();
  const defaultChatDelaySec = defaults.chatDelaySec;
  const defaultMaxLines = Math.min(MAX_MAX_LINES, Math.max(MIN_MAX_LINES, defaults.chatMaxLines));

  // Chat display preferences (strictly separated between guest localStorage and signed-in account)
  const [showTimestamps, setShowTimestamps] = useState<boolean>(
    () => preferences.showTimestamps ?? defaults.chatShowTimestamps
  );
  const [highlightDestiny, setHighlightDestiny] = useState<boolean>(
    () => preferences.highlightDestiny ?? defaults.chatHighlightDestiny
  );
  const [hideNsfw, setHideNsfw] = useState<boolean>(
    () => preferences.hideNsfw ?? defaults.chatHideNsfw
  );
  const [hideNsfl, setHideNsfl] = useState<boolean>(
    () => preferences.hideNsfl ?? defaults.chatHideNsfl
  );
  const [ignoredUsersInput, setIgnoredUsersInput] = useState<string>(() => preferences.ignoredUsers ?? '');
  const [ignoredKeywordsInput, setIgnoredKeywordsInput] = useState<string>(
    () => preferences.ignoredKeywords ?? ''
  );
  const [harshIgnore, setHarshIgnore] = useState<boolean>(() => preferences.harshIgnore ?? false);
  const [maxLines, setMaxLines] = useState<number>(() => {
    const ml = preferences.maxLines;
    return ml !== undefined && Number.isFinite(ml)
      ? Math.min(MAX_MAX_LINES, Math.max(MIN_MAX_LINES, ml))
      : defaultMaxLines;
  });
  const hydratedOwnerRef = useRef<string | null>(user?.id ?? 'guest');
  const [prefEditCount, setPrefEditCount] = useState(0);
  const prefsSaveTimerRef = useRef<number | null>(null);
  const updatePreferencesRef = useRef(updatePreferences);
  updatePreferencesRef.current = updatePreferences;
  const chatPrefsSnapshotRef = useRef({
    showTimestamps,
    highlightDestiny,
    hideNsfw,
    hideNsfl,
    ignoredUsers: ignoredUsersInput,
    ignoredKeywords: ignoredKeywordsInput,
    harshIgnore,
    maxLines,
  });
  chatPrefsSnapshotRef.current = {
    showTimestamps,
    highlightDestiny,
    hideNsfw,
    hideNsfl,
    ignoredUsers: ignoredUsersInput,
    ignoredKeywords: ignoredKeywordsInput,
    harshIgnore,
    maxLines,
  };

  // Re-hydrate chat preferences whenever auth owner or server defaults change (login, logout, account switch, /api/me load)
  useEffect(() => {
    const ownerKey = `${user?.id ?? 'guest'}:${defaults.chatShowTimestamps}:${defaults.chatHighlightDestiny}:${defaults.chatHideNsfw}:${defaults.chatHideNsfl}:${defaultMaxLines}`;
    if (hydratedOwnerRef.current === ownerKey) return;
    hydratedOwnerRef.current = ownerKey;
    if (prefsSaveTimerRef.current !== null) {
      window.clearTimeout(prefsSaveTimerRef.current);
      prefsSaveTimerRef.current = null;
    }
    setShowTimestamps(preferences.showTimestamps ?? defaults.chatShowTimestamps);
    setHighlightDestiny(preferences.highlightDestiny ?? defaults.chatHighlightDestiny);
    setHideNsfw(preferences.hideNsfw ?? defaults.chatHideNsfw);
    setHideNsfl(preferences.hideNsfl ?? defaults.chatHideNsfl);
    setIgnoredUsersInput(preferences.ignoredUsers ?? '');
    setIgnoredKeywordsInput(preferences.ignoredKeywords ?? '');
    setHarshIgnore(preferences.harshIgnore ?? false);
    const ml = preferences.maxLines;
    setMaxLines(
      ml !== undefined && Number.isFinite(ml)
        ? Math.min(MAX_MAX_LINES, Math.max(MIN_MAX_LINES, ml))
        : defaultMaxLines
    );
  }, [user?.id, preferences, defaults, defaultMaxLines]);

  // Keep display toggles synced when updated externally (e.g. from TV Chat Settings drawer)
  useEffect(() => {
    if (preferences.showTimestamps !== undefined) setShowTimestamps(preferences.showTimestamps);
    if (preferences.highlightDestiny !== undefined) setHighlightDestiny(preferences.highlightDestiny);
    if (preferences.hideNsfw !== undefined) setHideNsfw(preferences.hideNsfw);
    if (preferences.hideNsfl !== undefined) setHideNsfl(preferences.hideNsfl);
    if (preferences.maxLines !== undefined && Number.isFinite(preferences.maxLines)) {
      setMaxLines(Math.min(MAX_MAX_LINES, Math.max(MIN_MAX_LINES, preferences.maxLines)));
    }
  }, [
    preferences.showTimestamps,
    preferences.highlightDestiny,
    preferences.hideNsfw,
    preferences.hideNsfl,
    preferences.maxLines,
  ]);

  useEffect(() => {
    setSyncDelaySec(defaultChatDelaySec);
  }, [defaultChatDelaySec]);

  const { ignoredUsersList, ignoredUsersSet } = useMemo(() => {
    const list = ignoredUsersInput
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    return { ignoredUsersList: list, ignoredUsersSet: new Set(list) };
  }, [ignoredUsersInput]);

  const ignoredKeywordsList = useMemo(() => {
    return ignoredKeywordsInput
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
  }, [ignoredKeywordsInput]);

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
  const knownNicksRef = useRef<Map<string, string>>(new Map());
  const lastEndIdxRef = useRef(-1);

  // Reset local buffer when switching VODs
  useEffect(() => {
    loadedChunksRef.current.clear();
    inflightChunksRef.current = new Set();
    setLoading(false);
    failedUntilRef.current.clear();
    msgMapRef.current.clear();
    sortedMsgsRef.current = [];
    knownNicksRef.current = new Map();
    setPendingOffset(null);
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

  // Persist display preferences ONLY after explicit user edits (debounced 400ms).
  // Mounting, hydrating, and account switches never increment prefEditCount.
  useEffect(() => {
    if (prefEditCount === 0) return;
    if (prefsSaveTimerRef.current !== null) {
      window.clearTimeout(prefsSaveTimerRef.current);
    }
    prefsSaveTimerRef.current = window.setTimeout(() => {
      prefsSaveTimerRef.current = null;
      void updatePreferencesRef.current(chatPrefsSnapshotRef.current);
    }, 400);
    return () => {
      if (prefsSaveTimerRef.current !== null) {
        window.clearTimeout(prefsSaveTimerRef.current);
        prefsSaveTimerRef.current = null;
        void updatePreferencesRef.current(chatPrefsSnapshotRef.current);
      }
    };
  }, [prefEditCount]);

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

  const savedOffsetSec =
    hasPersonalSync || manualOffsetSec !== 0 || startTimeSource === 'manual'
      ? manualOffsetSec
      : defaultChatDelaySec;
  const totalOffset = pendingOffset ?? savedOffsetSec;
  const hasPendingOffset = pendingOffset !== null && pendingOffset !== savedOffsetSec;
  const [offsetInputText, setOffsetInputText] = useState(String(totalOffset));
  useEffect(() => {
    setOffsetInputText(String(totalOffset));
  }, [totalOffset]);
  // Positive delay shifts chat later (subtracts from effective chatStartMs).
  const effectiveStartMs =
    chatStartMs !== undefined ? chatStartMs - (totalOffset - manualOffsetSec) * 1000 : undefined;
  const playheadMs =
    effectiveStartMs !== undefined ? effectiveStartMs + Math.floor(currentTimeSec * 1000) : undefined;
  const olderThanChatRetention = useMemo(
    () => isOutsideChatRetention(vodDate, effectiveStartMs),
    [vodDate, effectiveStartMs]
  );

  // Sub-second smooth playhead interpolation so messages & combos arrive one-by-one between player ticks
  const [smoothState, setSmoothState] = useState<{ base: number; est: number } | null>(null);
  const basePlayheadRef = useRef<{ ms: number | undefined; at: number }>({
    ms: playheadMs,
    at: performance.now(),
  });

  useEffect(() => {
    basePlayheadRef.current = { ms: playheadMs, at: performance.now() };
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
        setSmoothState({ base: base.ms, est: estMs });
      }
    }, 50);
    return () => window.clearInterval(timer);
  }, [isPlaying, playheadMs !== undefined]);

  const activePlayheadMs =
    playheadMs !== undefined && smoothState?.base === playheadMs ? smoothState.est : playheadMs;

  const ensureChunkLoaded = useCallback(async (chunkStartMs: number) => {
    if (loadedChunksRef.current.has(chunkStartMs) || inflightChunksRef.current.has(chunkStartMs)) {
      return;
    }
    const retryAt = failedUntilRef.current.get(chunkStartMs);
    if (retryAt && Date.now() < retryAt) {
      return;
    }
    const inflight = inflightChunksRef.current;
    inflight.add(chunkStartMs);
    setLoading(true);
    setError(null);
    try {
      let cursor: string | undefined;
      const newlyAdded: ChatMessage[] = [];
      do {
        const res = await api.getChat(chunkStartMs, chunkStartMs + CHUNK_MS - 1, 5000, cursor);
        if (inflight !== inflightChunksRef.current) return;
        for (const m of res.messages) {
          if (!msgMapRef.current.has(m.id)) {
            newlyAdded.push(m);
          }
          msgMapRef.current.set(m.id, m);
        }
        cursor = res.nextCursor;
      } while (cursor);
      loadedChunksRef.current.add(chunkStartMs);
      failedUntilRef.current.delete(chunkStartMs);

      // Evict chunks far outside the active window (> 45 min away) to keep memory & sort cost bounded.
      const keepRadiusMs = 45 * 60_000;
      let evicted = false;
      for (const loadedStart of loadedChunksRef.current) {
        if (Math.abs(loadedStart - chunkStartMs) > keepRadiusMs) {
          loadedChunksRef.current.delete(loadedStart);
          evicted = true;
        }
      }
      if (evicted) {
        const minKeep = chunkStartMs - keepRadiusMs;
        const maxKeep = chunkStartMs + keepRadiusMs + CHUNK_MS;
        for (const [id, m] of msgMapRef.current) {
          if (m.timestamp < minKeep || m.timestamp > maxKeep) {
            msgMapRef.current.delete(id);
          }
        }
        sortedMsgsRef.current = buildSortedBuffer(msgMapRef.current);
        const rebuilt = new Map<string, string>();
        for (const m of sortedMsgsRef.current) {
          if (m.nick) rebuilt.set(m.nick.toLowerCase(), m.nick);
        }
        knownNicksRef.current = rebuilt;
      } else if (newlyAdded.length > 0) {
        sortedMsgsRef.current = mergeSortedBuffers(sortedMsgsRef.current, buildBufferedSlice(newlyAdded));
        const nickMap = knownNicksRef.current;
        for (const m of newlyAdded) {
          if (m.nick) nickMap.set(m.nick.toLowerCase(), m.nick);
        }
      }
      setBufferVersion((v) => v + 1);
    } catch (e) {
      if (inflight !== inflightChunksRef.current) return;
      failedUntilRef.current.set(chunkStartMs, Date.now() + 30_000);
      setError(e instanceof Error ? e.message : 'Failed to load chat logs');
    } finally {
      inflight.delete(chunkStartMs);
      if (inflight === inflightChunksRef.current && inflight.size === 0) {
        setLoading(false);
      }
    }
  }, []);

  const currentChunk = playheadMs === undefined ? undefined : Math.floor(playheadMs / CHUNK_MS) * CHUNK_MS;
  const prefetchNext = playheadMs !== undefined && currentChunk !== undefined && playheadMs - currentChunk >= CHUNK_MS / 2;

  // Immediate initial chunk load; 250ms debounce on subsequent scrub changes
  useEffect(() => {
    if (currentChunk === undefined) return;
    const load = () => {
      void ensureChunkLoaded(currentChunk);
      void ensureChunkLoaded(currentChunk - CHUNK_MS);
      if (prefetchNext) {
        void ensureChunkLoaded(currentChunk + CHUNK_MS);
      }
    };
    const isInitialLoad = loadedChunksRef.current.size === 0;
    let timer: number | undefined;
    if (isInitialLoad) {
      load();
    } else {
      timer = window.setTimeout(load, 250);
    }
    const retry = window.setInterval(load, 30_000);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      window.clearInterval(retry);
    };
  }, [currentChunk, prefetchNext, vodId, ensureChunkLoaded]);

  // Index of known chatters in the loaded buffer for detecting in-message username mentions
  const knownNicks = knownNicksRef.current;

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

  const handleSeekTimestamp = useCallback(
    (timestampMs: number) => {
      if (onSeekToTime && effectiveStartMs !== undefined) {
        const sec = Math.max(0, (timestampMs - effectiveStartMs) / 1000);
        onSeekToTime(sec);
      }
    },
    [onSeekToTime, effectiveStartMs]
  );

  // Binary search up to activePlayheadMs; only recompute visibleItems when endIdx or filters actually change
  const endIdx = useMemo(() => {
    if (activePlayheadMs === undefined) return -1;
    const all = sortedMsgsRef.current;
    if (all.length === 0) return -1;
    let lo = 0;
    let hi = all.length - 1;
    let idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (all[mid].displayTs <= activePlayheadMs) {
        idx = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return idx;
  }, [activePlayheadMs, bufferVersion]);

  lastEndIdxRef.current = endIdx;

  // Slice last maxLines rendered items, collapsing consecutive pure-emote combos like DGG chat
  const visibleItems = useMemo<RenderedItem[]>(() => {
    if (endIdx < 0) return [];
    const all = sortedMsgsRef.current;
    if (all.length === 0) return [];

    // Take a generous raw slice so combo collapsing still yields up to maxLines rendered items
    const rawWindow = Math.min(all.length, maxLines * 2 + 40);
    const startIdx = Math.max(0, endIdx - rawWindow + 1);
    const slice = all.slice(startIdx, endIdx + 1);

    // Collapse consecutive pure-emote combos like DGG chat
    const out: RenderedItem[] = [];
    const emotesMap = assets?.emotes;
    for (const msg of slice) {
      if (hideNsfl && /\bnsfl\b/i.test(msg.text)) continue;
      if (hideNsfw && /\bnsfw\b/i.test(msg.text)) continue;
      if (ignoredUsersSet.size > 0) {
        if (ignoredUsersSet.has(msg.nick.toLowerCase())) continue;
        if (harshIgnore && messageMentionsHighlighted(msg.text, ignoredUsersList, emotesMap)) {
          continue;
        }
      }
      if (ignoredKeywordsList.length > 0) {
        const lowerText = msg.text.toLowerCase();
        if (ignoredKeywordsList.some((kw) => lowerText.includes(kw))) continue;
      }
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
  }, [
    endIdx,
    bufferVersion,
    assets,
    maxLines,
    hideNsfw,
    hideNsfl,
    ignoredUsersSet,
    ignoredUsersList,
    ignoredKeywordsList,
    harshIgnore,
  ]);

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

  const showSavedToast = useCallback(() => {
    setSavedToast(true);
    if (savedToastTimerRef.current !== null) {
      window.clearTimeout(savedToastTimerRef.current);
    }
    savedToastTimerRef.current = window.setTimeout(() => {
      savedToastTimerRef.current = null;
      setSavedToast(false);
    }, 1500);
  }, []);

  useEffect(() => {
    return () => {
      if (savedToastTimerRef.current !== null) {
        window.clearTimeout(savedToastTimerRef.current);
      }
    };
  }, []);

  // Auto-save chat delay changes after a short debounce so rapid nudges coalesce into one request
  useEffect(() => {
    if (pendingOffset === null) return;
    if (pendingOffset === savedOffsetSec) {
      setPendingOffset(null);
      return;
    }
    const targetOffset = pendingOffset;
    const timer = window.setTimeout(async () => {
      const seq = ++saveSeqRef.current;
      setSavingOffset(true);
      try {
        await onSaveSyncRef.current({ manualOffsetSec: targetOffset, scope: 'user' });
        setPendingOffset((cur) => (cur === targetOffset ? null : cur));
        if (seq === saveSeqRef.current) {
          showSavedToast();
        }
      } catch {
        // Keep pendingOffset so the preview remains; user can adjust to retry.
      } finally {
        if (seq === saveSeqRef.current) {
          setSavingOffset(false);
        }
      }
    }, 400);
    return () => window.clearTimeout(timer);
  }, [pendingOffset, savedOffsetSec, showSavedToast]);

  const handleResetOffset = async () => {
    setPendingOffset(null);
    if (savedOffsetSec !== defaultChatDelaySec) {
      const seq = ++saveSeqRef.current;
      setSavingOffset(true);
      setSyncSearchError(null);
      try {
        await onSaveSyncRef.current({ manualOffsetSec: defaultChatDelaySec, scope: 'user' });
        if (seq === saveSeqRef.current) {
          showSavedToast();
        }
      } catch (err) {
        if (seq === saveSeqRef.current) {
          setSyncSearchError(err instanceof Error ? err.message : 'Failed to reset sync');
        }
      } finally {
        if (seq === saveSeqRef.current) {
          setSavingOffset(false);
        }
      }
    }
  };

  const handleApplyManualStart = async () => {
    const ms = Date.parse(manualIsoInput);
    if (Number.isNaN(ms)) return;
    const seq = ++saveSeqRef.current;
    setSavingOffset(true);
    setSyncSearchError(null);
    try {
      await onSaveSyncRef.current({ manualStartMs: ms, manualOffsetSec: 0, scope: 'user' });
      if (seq === saveSeqRef.current) {
        setPendingOffset(null);
        setShowManualInput(false);
        showSavedToast();
      }
    } catch (err) {
      if (seq === saveSeqRef.current) {
        setSyncSearchError(err instanceof Error ? err.message : 'Failed to save stream start time');
      }
    } finally {
      if (seq === saveSeqRef.current) {
        setSavingOffset(false);
      }
    }
  };

  const searchSeqRef = useRef(0);

  const handleSearchForSync = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = syncQuery.trim();
    if (q.length < 2) return;
    const nick = syncNick.trim();
    const seq = ++searchSeqRef.current;
    setSyncSearching(true);
    setSyncSearchError(null);
    setSyncSearchHadNick(Boolean(nick));
    try {
      const res = await api.searchChat({
        q,
        nick: nick || undefined,
        aroundMs: playheadMs,
        date: playheadMs === undefined ? vodDate : undefined,
      });
      if (seq !== searchSeqRef.current) return;
      setSyncResults(res.messages);
    } catch (err) {
      if (seq !== searchSeqRef.current) return;
      setSyncSearchError(err instanceof Error ? err.message : 'Search failed');
      setSyncResults(null);
    } finally {
      if (seq === searchSeqRef.current) {
        setSyncSearching(false);
      }
    }
  };

  const handleSyncToMessage = async (msg: ChatMessage) => {
    // Align the message with the selected video time, then apply the display delay.
    const newStartMs = msg.timestamp - Math.floor(currentTimeSec * 1000) - syncDelaySec * 1000;
    const seq = ++saveSeqRef.current;
    setSavingOffset(true);
    setSyncSearchError(null);
    try {
      await onSaveSyncRef.current({ manualStartMs: newStartMs, manualOffsetSec: 0, scope: 'user' });
      if (seq === saveSeqRef.current) {
        setPendingOffset(null);
        setSyncResults(null);
        setSyncQuery('');
        showSavedToast();
      }
    } catch (err) {
      if (seq === saveSeqRef.current) {
        setSyncSearchError(err instanceof Error ? err.message : 'Failed to save sync');
      }
    } finally {
      if (seq === saveSeqRef.current) {
        setSavingOffset(false);
      }
    }
  };

  const hasHighlight = highlightedLower.length > 0;
  const hasStatusBanner = hasHighlight || effectiveStartMs === undefined;
  const showTopBar = hasStatusBanner || !hideInternalSettingsButton;

  return (
    <div className="relative flex flex-col h-full bg-zinc-50 dark:bg-[#0e0f12] text-[13px] leading-[1.38] max-lg:landscape:text-[12px] max-lg:landscape:leading-[1.3]">
      {/* Slim Chat Status / Settings Bar (hidden when empty & cog lives in tab bar) */}
      {showTopBar && (
        <div
          className={`h-8 max-lg:landscape:h-6 px-2.5 max-lg:landscape:px-2 bg-white dark:bg-[#14161b] border-b border-zinc-200 dark:border-zinc-800/90 flex items-center justify-between gap-2 shrink-0 ${
            chatSide === 'left' ? 'max-lg:landscape:flex-row-reverse lg:flex-row-reverse' : ''
          }`}
        >
          <div className="flex items-center gap-1.5 min-w-0 overflow-hidden">
            {!hideInternalSettingsButton && onToggleChatSide && (
              <button
                type="button"
                onClick={onToggleChatSide}
                className="hidden max-lg:landscape:inline-flex lg:inline-flex p-1 rounded transition-colors cursor-pointer text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-800 shrink-0"
                title={chatSide === 'left' ? 'Move chat to right side' : 'Move chat to left side'}
                aria-label={chatSide === 'left' ? 'Move chat to right side' : 'Move chat to left side'}
              >
                {chatSide === 'left' ? (
                  <ChevronRight className="w-3.5 h-3.5" />
                ) : (
                  <ChevronLeft className="w-3.5 h-3.5" />
                )}
              </button>
            )}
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
              {hasPendingOffset && !showSettings && (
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
          className={`absolute ${
            chatSide === 'left'
              ? 'right-2 max-lg:landscape:right-auto max-lg:landscape:left-2 lg:right-auto lg:left-2'
              : 'right-2'
          } ${showTopBar ? 'top-9' : 'top-2'} z-30 w-[315px] max-w-[calc(100%-1rem)] max-h-[calc(100%-1.5rem)] overflow-y-auto dgg-scroll rounded-lg bg-white dark:bg-[#171a21] border border-zinc-200 dark:border-zinc-700/90 shadow-2xl p-3 space-y-3.5 text-xs`}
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
                onClick={() => {
                  setShowTimestamps((v) => !v);
                  setPrefEditCount((c) => c + 1);
                }}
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

            <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
              <span className="text-zinc-700 dark:text-zinc-200">Highlight Destiny</span>
              <button
                type="button"
                role="switch"
                aria-checked={highlightDestiny}
                onClick={() => {
                  setHighlightDestiny((v) => !v);
                  setPrefEditCount((c) => c + 1);
                }}
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                  highlightDestiny ? 'bg-sky-500' : 'bg-zinc-300 dark:bg-zinc-700'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                    highlightDestiny ? 'translate-x-4.5' : 'translate-x-1'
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
                onChange={(e) => {
                  setMaxLines(Number(e.target.value));
                  setPrefEditCount((c) => c + 1);
                }}
                className="w-full accent-sky-500 cursor-pointer"
              />
              <div className="flex items-center justify-between gap-1">
                {LINE_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setMaxLines(preset);
                      setPrefEditCount((c) => c + 1);
                    }}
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

          {/* Filters & Ignore List */}
          <div className="border-t border-zinc-200 dark:border-zinc-800 pt-3 space-y-2.5">
            <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
              <span className="text-zinc-700 dark:text-zinc-200">Hide NSFW messages</span>
              <button
                type="button"
                role="switch"
                aria-checked={hideNsfw}
                onClick={() => {
                  setHideNsfw((v) => !v);
                  setPrefEditCount((c) => c + 1);
                }}
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                  hideNsfw ? 'bg-red-500' : 'bg-zinc-300 dark:bg-zinc-700'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                    hideNsfw ? 'translate-x-4.5' : 'translate-x-1'
                  }`}
                />
              </button>
            </label>

            <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
              <span className="text-zinc-700 dark:text-zinc-200">Hide NSFL messages</span>
              <button
                type="button"
                role="switch"
                aria-checked={hideNsfl}
                onClick={() => {
                  setHideNsfl((v) => !v);
                  setPrefEditCount((c) => c + 1);
                }}
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                  hideNsfl ? 'bg-amber-500' : 'bg-zinc-300 dark:bg-zinc-700'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                    hideNsfl ? 'translate-x-4.5' : 'translate-x-1'
                  }`}
                />
              </button>
            </label>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label htmlFor="chat-ignore-users" className="text-zinc-700 dark:text-zinc-200">
                  Ignore users
                </label>
                {ignoredUsersList.length > 0 && (
                  <span className="text-[10px] font-mono text-zinc-500 dark:text-zinc-400">
                    {ignoredUsersList.length} ignored
                  </span>
                )}
              </div>
              <input
                id="chat-ignore-users"
                type="text"
                value={ignoredUsersInput}
                onChange={(e) => {
                  setIgnoredUsersInput(e.target.value);
                  setPrefEditCount((c) => c + 1);
                }}
                placeholder="user1, user2, ..."
                className="w-full bg-zinc-50 dark:bg-[#111318] border border-zinc-300 dark:border-zinc-700/80 rounded px-2 py-1 text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-sky-500"
              />
            </div>

            <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
              <div className="min-w-0">
                <span className="block text-zinc-700 dark:text-zinc-200">Harsh ignore</span>
                <span className="block text-[10px] text-zinc-500 dark:text-zinc-400">
                  Also hide messages mentioning ignored users
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={harshIgnore}
                onClick={() => {
                  setHarshIgnore((v) => !v);
                  setPrefEditCount((c) => c + 1);
                }}
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                  harshIgnore ? 'bg-sky-500' : 'bg-zinc-300 dark:bg-zinc-700'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                    harshIgnore ? 'translate-x-4.5' : 'translate-x-1'
                  }`}
                />
              </button>
            </label>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label htmlFor="chat-ignore-keywords" className="text-zinc-700 dark:text-zinc-200">
                  Ignore keywords
                </label>
                {ignoredKeywordsList.length > 0 && (
                  <span className="text-[10px] font-mono text-zinc-500 dark:text-zinc-400">
                    {ignoredKeywordsList.length} ignored
                  </span>
                )}
              </div>
              <input
                id="chat-ignore-keywords"
                type="text"
                value={ignoredKeywordsInput}
                onChange={(e) => {
                  setIgnoredKeywordsInput(e.target.value);
                  setPrefEditCount((c) => c + 1);
                }}
                placeholder="word1, phrase 2, ..."
                className="w-full bg-zinc-50 dark:bg-[#111318] border border-zinc-300 dark:border-zinc-700/80 rounded px-2 py-1 text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-sky-500"
              />
            </div>
          </div>

          {/* Delay / Offset Sync Controls */}
          {!hideSyncControls && (
            <>
          <div className="border-t border-zinc-200 dark:border-zinc-800 pt-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-zinc-800 dark:text-zinc-200">Chat Delay / Offset</span>
              <div className="inline-flex items-center gap-1">
                <input
                  type="number"
                  step={1}
                  value={offsetInputText}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setOffsetInputText(raw);
                    const parsed = Number.parseInt(raw, 10);
                    if (Number.isFinite(parsed)) {
                      setPendingOffset(parsed);
                    }
                  }}
                  onBlur={() => setOffsetInputText(String(totalOffset))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.currentTarget.blur();
                    }
                  }}
                  aria-label="Chat delay offset in seconds"
                  className="w-16 bg-zinc-50 dark:bg-[#111318] border border-zinc-300 dark:border-zinc-700/80 rounded px-1.5 py-0.5 text-right font-mono text-[11px] text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-sky-500"
                />
                <span className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">s</span>
              </div>
            </div>

            {effectiveStartMs !== undefined ? (
              <>
                <div className="grid grid-cols-6 gap-1">
                  {[-30, -5, -1, 1, 5, 30].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setPendingOffset((prev) => (prev ?? savedOffsetSec) + d)}
                      className="py-1 rounded bg-zinc-100 hover:bg-zinc-200 text-zinc-800 dark:bg-zinc-800 dark:hover:bg-zinc-700 dark:text-zinc-200 font-mono text-[11px] cursor-pointer"
                    >
                      {d > 0 ? `+${d}s` : `${d}s`}
                    </button>
                  ))}
                </div>

                {(totalOffset !== defaultChatDelaySec || savedToast) && (
                  <div className="flex items-center justify-end gap-1.5 pt-0.5">
                    {savedToast && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400">
                        <Check className="w-3.5 h-3.5" /> Saved
                      </span>
                    )}
                    {totalOffset !== defaultChatDelaySec && (
                      <button
                        type="button"
                        disabled={savingOffset}
                        onClick={() => void handleResetOffset()}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-zinc-200 hover:bg-zinc-300 text-zinc-700 dark:bg-zinc-800 dark:hover:bg-zinc-700 dark:text-zinc-300 text-[11px] cursor-pointer"
                        title={`Reset chat delay to default (${defaultChatDelaySec >= 0 ? `+${defaultChatDelaySec}` : defaultChatDelaySec}s)`}
                      >
                        <RotateCcw className="w-3 h-3" />
                        Reset
                      </button>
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
                  title="Positive delay shows the selected message later in the video"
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
                placeholder="Username (optional — searches full logs)"
                className="w-full bg-zinc-50 dark:bg-[#0b0c0e] border border-zinc-300 dark:border-zinc-700/80 rounded px-2 py-1 text-[11px] text-zinc-800 dark:text-zinc-200 placeholder:text-zinc-500"
              />
            </form>

            {syncSearchError && (
              <p className="text-[11px] text-red-600 dark:text-red-400">{syncSearchError}</p>
            )}

            {syncResults !== null && (
              <div className="max-h-40 overflow-y-auto dgg-scroll space-y-1 pr-0.5">
                {syncResults.length === 0 ? (
                  syncSearchHadNick ? (
                    <p className="text-[11px] font-medium text-amber-800 dark:text-amber-300 bg-amber-500/15 border border-amber-500/35 rounded px-2 py-1.5 leading-snug">
                      No matching message found for that user near this time. Try a shorter phrase or check the username.
                    </p>
                  ) : (
                    <div className="space-y-1.5 py-0.5 text-[11px]">
                      <p className="font-medium text-amber-800 dark:text-amber-300 bg-amber-500/15 border border-amber-500/35 rounded px-2 py-1.5 leading-snug">
                        No matching message found in cached chat near this time.
                      </p>
                      <p className="text-sky-700 dark:text-sky-300 bg-sky-500/10 border border-sky-500/20 rounded px-2 py-1 leading-snug">
                        Tip: Add the chatter&apos;s <span className="font-semibold">username</span> above to search Polecat logs directly (works even for uncached chats).
                      </p>
                    </div>
                  )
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
            </>
          )}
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
        className="relative flex-1 flex flex-col overflow-y-auto dgg-scroll px-2.5 py-2 break-words"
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
        ) : visibleItems.length === 0 && loading ? (
            <div className="absolute inset-0 overflow-hidden px-2.5 py-2" aria-busy="true" aria-label="Loading DGG chat logs">
              <div className="space-y-2.5">
                {Array.from({ length: 70 }).map((_, idx) => {
                  const nickWidths = ['w-14', 'w-12', 'w-16', 'w-10', 'w-14', 'w-12', 'w-16', 'w-11'];
                  const msgWidths = ['w-44', 'w-32', 'w-52', 'w-36', 'w-28', 'w-48', 'w-40', 'w-56', 'w-24', 'w-44'];
                  const nickW = nickWidths[idx % nickWidths.length];
                  const msgW = msgWidths[(idx * 3) % msgWidths.length];
                  return (
                    <div key={idx} className="flex items-center gap-1.5">
                      {showTimestamps && <div className="h-3 w-9 rounded skeleton-shimmer shrink-0" />}
                      <div className={`h-3.5 ${nickW} rounded skeleton-shimmer shrink-0`} />
                      <div className={`h-3.5 ${msgW} max-w-full rounded skeleton-shimmer`} />
                    </div>
                  );
                })}
              </div>
              <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/90 dark:bg-[#14161b]/90 border border-zinc-200 dark:border-zinc-700/80 shadow-sm backdrop-blur-sm text-[11px] text-zinc-600 dark:text-zinc-300">
                  <Loader2 className="w-3 h-3 animate-spin text-sky-500 dark:text-sky-400" />
                  <span>Loading DGG chat logs...</span>
                </div>
              </div>
            </div>
        ) : visibleItems.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center text-zinc-500 text-xs gap-2 p-4">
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
              <span>No chat messages at this timestamp yet.</span>
            )}
          </div>
        ) : (
          <div className="mt-auto space-y-1">
            {visibleItems.map((item) =>
              item.kind === 'combo' && item.comboEmote ? (
                <ChatComboRow
                  key={item.key}
                  comboEmote={item.comboEmote}
                  comboCount={item.comboCount ?? 2}
                  hasEmote={Boolean(assets?.emotes.has(item.comboEmote))}
                  hasHighlight={hasHighlight}
                />
              ) : (
                <ChatMessageRow
                  key={item.key}
                  msg={item.msg}
                  assets={assets}
                  knownNicks={knownNicks}
                  showTimestamps={showTimestamps}
                  highlightDestiny={highlightDestiny}
                  hasHighlight={hasHighlight}
                  highlightedLower={highlightedLower}
                  onSeekTimestamp={handleSeekTimestamp}
                  onAuthorClick={handleAuthorClick}
                  onMentionClick={handleMentionClick}
                />
              )
            )}
          </div>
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

function isGreentextMessage(text: string): boolean {
  // Match classic greentext (>implying, > text, >>quote) while excluding emoticons like >:(, >_<, >;/, ><
  return /^>(?![:_;/<\\3()\-])(?=\S|\s+\S)/.test(text);
}

const DGG_SHORTHAND_RE =
  /^([(\["']*)#(twitch|kick|youtube|rumble|twitter|x|reddit|facebook|odysee)\/([A-Za-z0-9_.\-/@?=&%]+)([)\]"'.,!?;:]*)$/i;

function resolveDggShorthand(platform: string, slug: string): { href: string; colorClass: string } {
  switch (platform.toLowerCase()) {
    case 'twitch':
      return { href: `https://www.twitch.tv/${slug}`, colorClass: 'text-purple-600 dark:text-purple-400' };
    case 'kick':
      return { href: `https://kick.com/${slug}`, colorClass: 'text-emerald-600 dark:text-[#53FC18]' };
    case 'youtube':
      return { href: `https://youtu.be/${slug}`, colorClass: 'text-red-600 dark:text-red-400' };
    case 'rumble':
      return { href: `https://rumble.com/${slug}`, colorClass: 'text-emerald-600 dark:text-emerald-400' };
    case 'twitter':
    case 'x':
      return { href: `https://x.com/${slug}`, colorClass: 'text-sky-600 dark:text-sky-400' };
    case 'reddit':
      return { href: `https://www.reddit.com/${slug}`, colorClass: 'text-orange-600 dark:text-orange-400' };
    case 'facebook':
      return { href: `https://www.facebook.com/${slug}`, colorClass: 'text-blue-600 dark:text-blue-400' };
    case 'odysee':
      return { href: `https://odysee.com/${slug}`, colorClass: 'text-pink-600 dark:text-pink-400' };
    default:
      return { href: `https://${platform}/${slug}`, colorClass: 'text-sky-600 dark:text-sky-400' };
  }
}

function splitUrlToken(tok: string): { prefix: string; url: string; suffix: string } | null {
  const m = /^([(\[<>"'`]*)(https?:\/\/\S+)$/i.exec(tok);
  if (!m) return null;
  const prefix = m[1];
  let url = m[2];
  let suffix = '';

  // Strip trailing sentence punctuation and unbalanced closing brackets
  while (url.length > 0) {
    const last = url[url.length - 1];
    if (/[.,!?;:"'>]/.test(last)) {
      suffix = last + suffix;
      url = url.slice(0, -1);
      continue;
    }
    if (last === ')') {
      const opens = (url.match(/\(/g) || []).length;
      const closes = (url.match(/\)/g) || []).length;
      if (closes > opens) {
        suffix = last + suffix;
        url = url.slice(0, -1);
        continue;
      }
    }
    if (last === ']') {
      const opens = (url.match(/\[/g) || []).length;
      const closes = (url.match(/\]/g) || []).length;
      if (closes > opens) {
        suffix = last + suffix;
        url = url.slice(0, -1);
        continue;
      }
    }
    break;
  }

  if (!/^https?:\/\/\S+$/i.test(url)) return null;
  return { prefix, url, suffix };
}

type LinkFlag = 'nsfl' | 'nsfw' | 'spoiler' | null;

function renderFlaggedLink(
  key: number,
  href: string,
  label: string,
  linkFlag: LinkFlag,
  defaultColorClass = 'text-sky-600 dark:text-sky-400'
) {
  const linkClass =
    linkFlag === 'nsfl'
      ? 'px-1 py-px rounded bg-amber-500/20 border border-amber-500/60 text-amber-700 dark:text-amber-300 underline decoration-amber-500 dark:decoration-amber-400 decoration-2 underline-offset-2 break-all'
      : linkFlag === 'nsfw'
        ? 'px-1 py-px rounded bg-red-500/15 border border-red-500/50 text-red-700 dark:text-red-300 underline decoration-red-500 dark:decoration-red-400 decoration-dashed underline-offset-2 break-all'
        : linkFlag === 'spoiler'
          ? 'px-1 py-px rounded bg-violet-500/15 border border-violet-500/50 text-violet-700 dark:text-violet-300 underline decoration-violet-500 dark:decoration-violet-400 decoration-dotted underline-offset-2 break-all'
          : `${defaultColorClass} visited:text-purple-700 dark:visited:text-purple-400 hover:underline break-all`;
  return (
    <a
      key={key}
      href={href}
      target="_blank"
      rel="noreferrer"
      title={
        linkFlag === 'nsfl'
          ? 'NSFL link — viewer discretion strongly advised'
          : linkFlag === 'nsfw'
            ? 'NSFW link'
            : linkFlag === 'spoiler'
              ? 'Spoiler link'
              : href !== label
                ? href
                : undefined
      }
      className={linkClass}
    >
      {linkFlag === 'nsfl' && (
        <span className="mr-1 px-1 py-px rounded bg-amber-500 text-zinc-950 text-[9px] font-bold uppercase tracking-wide align-middle no-underline inline-block">
          NSFL
        </span>
      )}
      {linkFlag === 'nsfw' && (
        <span className="mr-1 px-1 py-px rounded bg-red-600 text-white text-[9px] font-bold uppercase tracking-wide align-middle no-underline inline-block">
          NSFW
        </span>
      )}
      {linkFlag === 'spoiler' && (
        <span className="mr-1 px-1 py-px rounded bg-violet-600 text-white text-[9px] font-bold uppercase tracking-wide align-middle no-underline inline-block">
          SPOILER
        </span>
      )}
      {label}
    </a>
  );
}

interface SpoilerSegmentProps {
  children: React.ReactNode;
}

function SpoilerSegment({ children }: SpoilerSegmentProps) {
  const [revealed, setRevealed] = useState(false);
  if (revealed) {
    return (
      <span className="rounded px-1 py-px bg-zinc-200/75 dark:bg-zinc-800/90">
        {children}
      </span>
    );
  }
  return (
    <span
      role="button"
      tabIndex={0}
      onClick={() => setRevealed(true)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          setRevealed(true);
        }
      }}
      title="Click to reveal spoiler"
      className="rounded px-1 py-px bg-zinc-800 dark:bg-zinc-700 hover:bg-zinc-700 dark:hover:bg-zinc-600 text-transparent select-none cursor-pointer transition-colors"
    >
      <span className="pointer-events-none opacity-0">{children}</span>
    </span>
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

function renderMessageTokens(
  text: string,
  linkFlag: LinkFlag,
  authorNick: string,
  assets: DggAssetMaps | null,
  knownNicks: Map<string, string>,
  highlightedLower: string[],
  onMentionClick: (authorNick: string, mentionedNick: string) => void
) {
  const tokens = text.split(/(\s+)/);
  return tokens.map((tok, i) => {
    if (!tok || /^\s+$/.test(tok)) return <Fragment key={i}>{tok}</Fragment>;

    const emote = assets?.emotes.get(tok);
    if (emote) {
      return (
        <span key={i} className={`emote ${tok}`} title={tok}>
          {tok}
        </span>
      );
    }

    const urlParts = splitUrlToken(tok);
    if (urlParts) {
      return (
        <Fragment key={i}>
          {urlParts.prefix}
          {renderFlaggedLink(i, urlParts.url, urlParts.url, linkFlag)}
          {urlParts.suffix}
        </Fragment>
      );
    }

    const shorthand = DGG_SHORTHAND_RE.exec(tok);
    if (shorthand) {
      const [, prefix, platform, slug, suffix] = shorthand;
      const { href, colorClass } = resolveDggShorthand(platform, slug);
      return (
        <Fragment key={i}>
          {prefix}
          {renderFlaggedLink(i, href, `#${platform}/${slug}`, linkFlag, `${colorClass} font-medium`)}
          {suffix}
        </Fragment>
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
  });
}

const ChatComboRow = memo(function ChatComboRow({
  comboEmote,
  comboCount,
  hasEmote,
  hasHighlight,
}: {
  comboEmote: string;
  comboCount: number;
  hasEmote: boolean;
  hasHighlight: boolean;
}) {
  return (
    <div
      className={`msg-chat msg-emote flex items-center gap-1.5 py-1 text-zinc-700 dark:text-zinc-300 transition-opacity ${
        hasHighlight ? 'opacity-35' : ''
      }`}
    >
      {hasEmote ? (
        <span
          className={`emote ${comboEmote}`}
          title={comboEmote}
          style={{ marginTop: 0, top: 0 }}
        >
          {comboEmote}
        </span>
      ) : (
        <span>{comboEmote}</span>
      )}
      <span
        key={comboCount}
        className={`dgg-combo-pop inline-block leading-none ${comboCountClass(comboCount)}`}
      >
        {comboCount}x
      </span>
      <span className="text-[11px] text-zinc-500 uppercase tracking-wide">Combo</span>
    </div>
  );
});

const ChatMessageRow = memo(function ChatMessageRow({
  msg,
  assets,
  knownNicks,
  showTimestamps,
  highlightDestiny,
  hasHighlight,
  highlightedLower,
  onSeekTimestamp,
  onAuthorClick,
  onMentionClick,
}: {
  msg: ChatMessage;
  assets: DggAssetMaps | null;
  knownNicks: Map<string, string>;
  showTimestamps: boolean;
  highlightDestiny: boolean;
  hasHighlight: boolean;
  highlightedLower: string[];
  onSeekTimestamp: (timestampMs: number) => void;
  onAuthorClick: (nick: string) => void;
  onMentionClick: (authorNick: string, mentionedNick: string) => void;
}) {
  const { icons, nickColor } = assets
    ? resolveUserFlairs(msg.flairs, assets.flairs)
    : { icons: [], nickColor: '' };
  const isMeAction = /^\/me(?:\s+|$)/i.test(msg.text);
  const displayText = isMeAction ? msg.text.replace(/^\/me\s*/i, '') : msg.text;
  const isGreentext = !isMeAction && isGreentextMessage(displayText);
  const isDestinyMsg = highlightDestiny && msg.nick.toLowerCase() === 'destiny';

  const highlightIdx = hasHighlight
    ? highlightedLower.indexOf(msg.nick.toLowerCase())
    : -1;
  const isHighlighted = highlightIdx >= 0;
  const mentionsHighlighted =
    hasHighlight && !isHighlighted
      ? messageMentionsHighlighted(displayText, highlightedLower, assets?.emotes)
      : false;

  const rowHighlightClass = isHighlighted
    ? highlightIdx === 0
      ? 'bg-sky-500/15 border-l-2 border-sky-500 dark:border-sky-400 pl-1.5 -ml-1.5 pr-1 -mr-1'
      : 'bg-amber-500/15 border-l-2 border-amber-500 dark:border-amber-400 pl-1.5 -ml-1.5 pr-1 -mr-1'
    : hasHighlight && !mentionsHighlighted
      ? 'opacity-35 hover:opacity-85 px-1 -mx-1 hover:bg-black/[0.04] dark:hover:bg-white/[0.03]'
      : isDestinyMsg
        ? 'bg-sky-500/12 dark:bg-sky-500/15 border-l-2 border-sky-500/80 dark:border-sky-400/80 pl-1.5 -ml-1.5 pr-1 -mr-1'
        : 'px-1 -mx-1 hover:bg-black/[0.04] dark:hover:bg-white/[0.03]';

  return (
    <div className={`msg-chat py-0.5 rounded transition-opacity ${rowHighlightClass}`}>
      {showTimestamps && (
        <button
          type="button"
          onClick={() => onSeekTimestamp(msg.timestamp)}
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
        onClick={() => onAuthorClick(msg.nick)}
        className={`font-semibold mr-1 hover:underline cursor-pointer text-left text-zinc-800 dark:text-[#d4d6dc] ${
          isMeAction ? 'italic' : ''
        }`}
        style={nickColor ? { color: nickColor } : undefined}
        title={`Highlight messages from ${msg.nick}`}
      >
        {isMeAction ? msg.nick : `${msg.nick}:`}
      </button>
      <span
        className={
          isMeAction
            ? 'italic text-zinc-700 dark:text-[#d4d6dc]'
            : isGreentext
              ? 'text-emerald-700 dark:text-[#789922]'
              : 'text-zinc-800 dark:text-[#e2e4e9]'
        }
      >
        <MessageText
          text={displayText}
          authorNick={msg.nick}
          assets={assets}
          knownNicks={knownNicks}
          highlightedLower={highlightedLower}
          onMentionClick={onMentionClick}
        />
      </span>
    </div>
  );
});

const MessageText = memo(function MessageText({
  text,
  authorNick,
  assets,
  knownNicks,
  highlightedLower,
  onMentionClick,
}: MessageTextProps) {
  const linkFlag: LinkFlag = /\bnsfl\b/i.test(text)
    ? 'nsfl'
    : /\bnsfw\b/i.test(text)
      ? 'nsfw'
      : /\bspoilers?\b/i.test(text)
        ? 'spoiler'
        : null;

  if (!text.includes('||')) {
    return (
      <>
        {renderMessageTokens(
          text,
          linkFlag,
          authorNick,
          assets,
          knownNicks,
          highlightedLower,
          onMentionClick
        )}
      </>
    );
  }

  const parts = text.split(/(\|\|.+?\|\|)/g);
  return (
    <>
      {parts.map((part, idx) => {
        if (part.length > 4 && part.startsWith('||') && part.endsWith('||')) {
          const inner = part.slice(2, -2);
          return (
            <SpoilerSegment key={idx}>
              {renderMessageTokens(
                inner,
                linkFlag,
                authorNick,
                assets,
                knownNicks,
                highlightedLower,
                onMentionClick
              )}
            </SpoilerSegment>
          );
        }
        return (
          <Fragment key={idx}>
            {renderMessageTokens(
              part,
              linkFlag,
              authorNick,
              assets,
              knownNicks,
              highlightedLower,
              onMentionClick
            )}
          </Fragment>
        );
      })}
    </>
  );
});
