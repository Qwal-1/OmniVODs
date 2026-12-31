import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from 'react';
import { AlertTriangle, ArrowDown, Check, ChevronLeft, ChevronRight, Clock, Crosshair, FastForward, Loader2, RotateCcw, Search, Settings, X } from 'lucide-react';
import { api, type ChatMessage, type DggPoll } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useTvMode } from '../../context/TvModeContext';
import { formatClock, formatClockUTC } from '../../lib/format';
import {
  ChatComboRow,
  ChatMessageRow,
  MessageText,
  collapseChatItems,
  isGreentextMessage,
  type RenderedChatItem,
} from './ChatMessageRenderer';
import { ChatPollWidget } from './ChatPollWidget';
import { loadDggAssets, resolveUserFlairs, type DggAssetMaps } from './dggAssets';
import './chat-settings.css';

const CHUNK_MS = 5 * 60 * 1000; // Fetch 5-minute slices
// While a slice is still being written, check for new messages this often, but only once
// the viewer gets close to the newest message already loaded.
const TAIL_POLL_MS = 5000;
const TAIL_AHEAD_MS = 15_000;
const TAIL_OVERLAP_MS = 10_000;
// Messages the server missed arrive up to a minute or so late, so look further back now and then.
const TAIL_BACKFILL_MS = 2 * 60_000;
const TAIL_BACKFILL_EVERY_MS = 30_000;
const POLLS_REFRESH_MS = 30_000;
// The server gives up after 25 seconds. Without a limit here, one lost answer blocks its slice for good.
const CHAT_TIMEOUT_MS = 30_000;
// Extra messages added below while scrolled up before chat waits for the viewer to return.
const PAUSED_EXTRA_MESSAGES = 500;
const MIN_MAX_LINES = 20;
const MAX_MAX_LINES = 500;
const LINE_PRESETS = [50, 100, 180, 300, 500];
const USER_POPUP_LIMIT = 8;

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

export interface ChatTimeGap {
  atVideoSec: number;
  extraMs: number;
  gapDurationSec: number;
  partIndex: number;
  totalParts: number;
}

function formatSkipDuration(sec: number): string {
  const s = Math.max(1, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  if (m > 0) return rem > 0 ? `${m}m ${rem}s` : `${m}m`;
  return `${rem}s`;
}

interface ChatReplayProps {
  vodId: string;
  vodDate?: string;
  chatStartMs?: number;
  onReplayOrigin?: (origin?: number) => void;
  startTimeSource: 'manual' | 'kick' | 'sheet' | 'none';
  manualOffsetSec: number;
  hasPersonalSync?: boolean;
  currentTimeSec: number;
  timeGaps?: ChatTimeGap[];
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

export function ChatReplay({
  vodId,
  vodDate,
  chatStartMs,
  onReplayOrigin,
  startTimeSource,
  manualOffsetSec,
  hasPersonalSync = false,
  currentTimeSec,
  timeGaps,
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
  const { isTvMode } = useTvMode();
  const defaultChatDelaySec = defaults.chatDelaySec;
  const defaultMaxLines = Math.min(MAX_MAX_LINES, Math.max(MIN_MAX_LINES, defaults.chatMaxLines));

  // Chat display preferences (strictly separated between guest localStorage and signed-in account)
  const [hideDggBadges, setHideDggBadges] = useState(preferences.hideDggBadges ?? true);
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
    hideDggBadges,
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
    hideDggBadges,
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
    setHideDggBadges(preferences.hideDggBadges ?? true);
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
    if (preferences.hideDggBadges !== undefined) setHideDggBadges(preferences.hideDggBadges);
    if (preferences.showTimestamps !== undefined) setShowTimestamps(preferences.showTimestamps);
    if (preferences.highlightDestiny !== undefined) setHighlightDestiny(preferences.highlightDestiny);
    if (preferences.hideNsfw !== undefined) setHideNsfw(preferences.hideNsfw);
    if (preferences.hideNsfl !== undefined) setHideNsfl(preferences.hideNsfl);
    if (preferences.maxLines !== undefined && Number.isFinite(preferences.maxLines)) {
      setMaxLines(Math.min(MAX_MAX_LINES, Math.max(MIN_MAX_LINES, preferences.maxLines)));
    }
  }, [
    preferences.showTimestamps,
    preferences.hideDggBadges,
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
  const [polls, setPolls] = useState<DggPoll[]>([]);
  const [dismissedPollId, setDismissedPollId] = useState<string | null>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  const [bufferVersion, setBufferVersion] = useState(0);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lastScrollTopRef = useRef(0);
  const prevTimeSecRef = useRef(currentTimeSec);
  const settingsMenuRef = useRef<HTMLDivElement | null>(null);
  const settingsBtnRef = useRef<HTMLButtonElement | null>(null);
  const loadedChunksRef = useRef<Set<number>>(new Set());
  // Slices being requested, and whether that is a background refresh.
  const inflightChunksRef = useRef<Map<number, boolean>>(new Map());
  const failedUntilRef = useRef<Map<number, number>>(new Map());
  // Slices whose end was still in the future, with the newest message loaded so far.
  const openChunksRef = useRef<Map<number, number>>(new Map());
  const backfilledAtRef = useRef<Map<number, number>>(new Map());
  const msgMapRef = useRef<Map<number, ChatMessage>>(new Map());
  const sortedMsgsRef = useRef<BufferedMessage[]>([]);
  const knownNicksRef = useRef<Map<string, string>>(new Map());
  const lastEndIdxRef = useRef(-1);
  const firstVisibleMsgIdRef = useRef<number | null>(null);

  // Reset local buffer when switching VODs
  useEffect(() => {
    loadedChunksRef.current.clear();
    inflightChunksRef.current = new Map();
    setLoading(false);
    failedUntilRef.current.clear();
    openChunksRef.current.clear();
    backfilledAtRef.current.clear();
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
  useEffect(() => onReplayOrigin?.(effectiveStartMs), [effectiveStartMs, onReplayOrigin]);
  let gapShiftMs = 0;
  if (timeGaps && timeGaps.length > 0) {
    for (let i = 0; i < timeGaps.length; i++) {
      if (currentTimeSec >= timeGaps[i].atVideoSec) {
        gapShiftMs = timeGaps[i].extraMs;
      } else {
        break;
      }
    }
  }
  const playheadMs =
    effectiveStartMs !== undefined
      ? effectiveStartMs + Math.floor(currentTimeSec * 1000) + gapShiftMs
      : undefined;
  const playheadMsRef = useRef(playheadMs);
  playheadMsRef.current = playheadMs;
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
    const newestLoaded = openChunksRef.current.get(chunkStartMs);
    const isRefresh = newestLoaded !== undefined;
    inflight.set(chunkStartMs, isRefresh);
    const startedAt = Date.now();
    const backfill = startedAt - (backfilledAtRef.current.get(chunkStartMs) ?? 0) >= TAIL_BACKFILL_EVERY_MS;
    const overlapMs = backfill ? TAIL_BACKFILL_MS : TAIL_OVERLAP_MS;
    // Aligned so viewers at the same point share a cached response.
    const fromMs = isRefresh
      ? Math.max(chunkStartMs, Math.floor((newestLoaded - overlapMs) / 10_000) * 10_000)
      : chunkStartMs;
    if (!isRefresh) {
      setLoading(true);
      setError(null);
    }
    try {
      let cursor: string | undefined;
      let complete = true;
      const received = new Set<number>();
      const newlyAdded: ChatMessage[] = [];
      do {
        const res = await api.getChat(fromMs, chunkStartMs + CHUNK_MS - 1, 5000, cursor, AbortSignal.timeout(CHAT_TIMEOUT_MS));
        if (inflight !== inflightChunksRef.current) return;
        if (res.complete === false) complete = false;
        for (const m of res.messages) {
          received.add(m.id);
          if (!msgMapRef.current.has(m.id)) {
            newlyAdded.push(m);
          }
          msgMapRef.current.set(m.id, m);
        }
        cursor = res.nextCursor;
      } while (cursor);
      failedUntilRef.current.delete(chunkStartMs);
      // The server can replace recent messages with a cleaner copy under new ids.
      let replaced = false;
      if (isRefresh) {
        for (const [id, m] of msgMapRef.current) {
          if (m.timestamp >= fromMs && m.timestamp < chunkStartMs + CHUNK_MS && !received.has(id)) {
            msgMapRef.current.delete(id);
            replaced = true;
          }
        }
      }
      if (backfill) backfilledAtRef.current.set(chunkStartMs, startedAt);
      // Only a request that looked back far enough can close a slice.
      if (!complete || (isRefresh && !backfill)) {
        const newest = newlyAdded.reduce((ts, m) => Math.max(ts, m.timestamp), newestLoaded ?? chunkStartMs);
        openChunksRef.current.set(chunkStartMs, newest);
      } else {
        openChunksRef.current.delete(chunkStartMs);
        backfilledAtRef.current.delete(chunkStartMs);
        loadedChunksRef.current.add(chunkStartMs);
      }
      if (isRefresh && newlyAdded.length === 0 && !replaced) return;

      // Evict chunks far outside the active window (> 45 min away) to keep memory & sort cost bounded.
      const keepRadiusMs = 45 * 60_000;
      let evicted = replaced;
      for (const loadedStart of loadedChunksRef.current) {
        if (Math.abs(loadedStart - chunkStartMs) > keepRadiusMs) {
          loadedChunksRef.current.delete(loadedStart);
          evicted = true;
        }
      }
      for (const openStart of openChunksRef.current.keys()) {
        if (Math.abs(openStart - chunkStartMs) > keepRadiusMs) {
          openChunksRef.current.delete(openStart);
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
      const timedOut = e instanceof DOMException && e.name === 'TimeoutError';
      failedUntilRef.current.set(chunkStartMs, Date.now() + (timedOut ? 0 : isRefresh ? 10_000 : 30_000));
      if (!isRefresh) setError(!timedOut && e instanceof Error ? e.message : 'Failed to load chat logs');
    } finally {
      inflight.delete(chunkStartMs);
      if (inflight === inflightChunksRef.current && ![...inflight.values()].includes(false)) {
        setLoading(false);
      }
    }
  }, []);

  // Load archived DGG polls overlapping this VOD's time window once per VOD/start time
  useEffect(() => {
    setPolls([]);
    setDismissedPollId(null);
    if (effectiveStartMs === undefined) return;
    const controller = new AbortController();
    const startMs = effectiveStartMs - 5 * 60 * 1000;
    const endMs = effectiveStartMs + 16 * 60 * 60 * 1000;
    const loadPolls = () => {
      api
        .getPolls(startMs, endMs, controller.signal)
        .then((res) => {
          if (!controller.signal.aborted) {
            setPolls(res.polls ?? []);
          }
        })
        .catch(() => {
          // Polls are optional; silently ignore network errors
        });
    };
    loadPolls();
    const timer = window.setInterval(() => {
      const playhead = playheadMsRef.current;
      if (playhead === undefined || document.visibilityState !== 'visible') return;
      if (openChunksRef.current.has(Math.floor(playhead / CHUNK_MS) * CHUNK_MS)) loadPolls();
    }, POLLS_REFRESH_MS);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [vodId, effectiveStartMs]);

  const activePoll = useMemo(() => {
    if (activePlayheadMs === undefined || polls.length === 0) return null;
    const RESULT_HOLD_MS = 20_000;
    let match: DggPoll | null = null;
    for (let i = 0; i < polls.length; i++) {
      const p = polls[i];
      if (activePlayheadMs >= p.startMs && activePlayheadMs <= p.endMs + RESULT_HOLD_MS) {
        match = p;
      } else if (p.startMs > activePlayheadMs) {
        break;
      }
    }
    if (match && match.id === dismissedPollId) return null;
    return match;
  }, [polls, activePlayheadMs, dismissedPollId]);

  const currentChunk = playheadMs === undefined ? undefined : Math.floor(playheadMs / CHUNK_MS) * CHUNK_MS;
  const prefetchNext = playheadMs !== undefined && currentChunk !== undefined && playheadMs - currentChunk >= CHUNK_MS / 2;

  // Immediate initial chunk load; 250ms debounce on subsequent scrub changes
  useEffect(() => {
    if (currentChunk === undefined) return;
    const load = () => {
      void ensureChunkLoaded(currentChunk);
      void ensureChunkLoaded(currentChunk - CHUNK_MS);
      if (prefetchNext && !openChunksRef.current.has(currentChunk + CHUNK_MS)) {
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
    // Near live the current slice is still filling up.
    const tail = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      const playhead = playheadMsRef.current;
      if (playhead === undefined) return;
      for (const [chunkStart, retryAt] of failedUntilRef.current) {
        if (Math.abs(chunkStart - currentChunk) <= CHUNK_MS && Date.now() >= retryAt) void ensureChunkLoaded(chunkStart);
      }
      const wanted = playhead + TAIL_AHEAD_MS;
      for (const [chunkStart, newest] of openChunksRef.current) {
        if (chunkStart <= wanted && chunkStart >= currentChunk - CHUNK_MS && newest < wanted) {
          void ensureChunkLoaded(chunkStart);
        }
      }
    }, TAIL_POLL_MS);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      window.clearInterval(tail);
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

  const [userPopup, setUserPopup] = useState<{
    nick: string;
    anchorX: number;
    anchorY: number;
    messages: ChatMessage[];
    loading: boolean;
  } | null>(null);
  const [userPopupPos, setUserPopupPos] = useState<{ left: number; top: number } | null>(null);
  const userPopupRef = useRef<HTMLDivElement | null>(null);
  const userPopupAbortRef = useRef<AbortController | null>(null);

  const handleUserContextMenu = useCallback(
    (nick: string, e: ReactMouseEvent) => {
      if (e.shiftKey) return;
      if (typeof window !== 'undefined' && !window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();

      userPopupAbortRef.current?.abort();
      userPopupAbortRef.current = null;

      const lower = nick.toLowerCase();
      const all = sortedMsgsRef.current;
      const maxIdx = Math.min(lastEndIdxRef.current, all.length - 1);
      const localMatches: ChatMessage[] = [];
      for (let i = maxIdx; i >= 0 && localMatches.length < USER_POPUP_LIMIT; i--) {
        if (all[i].nick.toLowerCase() === lower) {
          localMatches.push(all[i]);
        }
      }
      localMatches.reverse();

      const canonicalNick =
        localMatches.length > 0
          ? localMatches[localMatches.length - 1].nick
          : nick;

      const shouldFetchMore =
        localMatches.length < USER_POPUP_LIMIT && playheadMs !== undefined;

      setUserPopup({
        nick: canonicalNick,
        anchorX: e.clientX,
        anchorY: e.clientY,
        messages: localMatches,
        loading: shouldFetchMore,
      });

      if (shouldFetchMore && playheadMs !== undefined) {
        const controller = new AbortController();
        userPopupAbortRef.current = controller;
        api
          .getRecentUserChat(canonicalNick, playheadMs, USER_POPUP_LIMIT, controller.signal)
          .then((res) => {
            if (controller.signal.aborted) return;
            setUserPopup((prev) => {
              if (!prev || prev.nick.toLowerCase() !== lower) return prev;
              const byId = new Map<number, ChatMessage>();
              for (const m of res.messages) byId.set(m.id, m);
              for (const m of prev.messages) byId.set(m.id, m);
              const merged = Array.from(byId.values()).sort(
                (a, b) => a.timestamp - b.timestamp || a.id - b.id
              );
              const sliced =
                merged.length > USER_POPUP_LIMIT
                  ? merged.slice(merged.length - USER_POPUP_LIMIT)
                  : merged;
              return {
                ...prev,
                nick: sliced.length > 0 ? sliced[sliced.length - 1].nick : prev.nick,
                messages: sliced,
                loading: false,
              };
            });
          })
          .catch(() => {
            if (controller.signal.aborted) return;
            setUserPopup((prev) => (prev ? { ...prev, loading: false } : null));
          });
      }
    },
    [playheadMs]
  );

  // Clamp user recent-messages popup inside viewport whenever it opens or its content height changes
  useLayoutEffect(() => {
    if (!userPopup) {
      setUserPopupPos(null);
      return;
    }
    const el = userPopupRef.current;
    const width = el?.offsetWidth || 340;
    const height = el?.offsetHeight || 220;
    const pad = 12;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = userPopup.anchorX + 8;
    if (left + width > vw - pad) {
      left = Math.max(pad, userPopup.anchorX - width - 8);
    }
    if (left + width > vw - pad) {
      left = Math.max(pad, vw - width - pad);
    }
    let top = userPopup.anchorY + 8;
    if (top + height > vh - pad) {
      top = Math.max(pad, userPopup.anchorY - height - 8);
    }
    if (top + height > vh - pad) {
      top = Math.max(pad, vh - height - pad);
    }
    setUserPopupPos({ left, top });
  }, [userPopup]);

  // Dismiss user recent-messages popup on outside click or Escape
  useEffect(() => {
    if (!userPopup) return;
    const onPointerDown = (e: MouseEvent) => {
      if (userPopupRef.current && userPopupRef.current.contains(e.target as Node)) return;
      setUserPopup(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setUserPopup(null);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [userPopup]);

  useEffect(() => {
    return () => {
      userPopupAbortRef.current?.abort();
    };
  }, []);

  const handleSeekTimestamp = useCallback(
    (timestampMs: number) => {
      if (onSeekToTime && effectiveStartMs !== undefined) {
        let relMs = timestampMs - effectiveStartMs;
        if (timeGaps && timeGaps.length > 0) {
          for (let i = timeGaps.length - 1; i >= 0; i--) {
            const prevExtra = i > 0 ? timeGaps[i - 1].extraMs : 0;
            const gapWallStart = timeGaps[i].atVideoSec * 1000 + prevExtra;
            if (relMs >= gapWallStart) {
              relMs = Math.max(timeGaps[i].atVideoSec * 1000, relMs - timeGaps[i].extraMs);
              break;
            }
          }
        }
        const sec = Math.max(0, relMs / 1000);
        onSeekToTime(sec);
      }
    },
    [onSeekToTime, effectiveStartMs, timeGaps]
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

  const effectiveMaxLines = isTvMode ? Math.min(maxLines, 45) : maxLines;

  const resolvedGapWindows = useMemo(() => {
    if (effectiveStartMs === undefined || !timeGaps || timeGaps.length === 0) return [];
    return timeGaps.map((g, i) => {
      const prevExtra = i > 0 ? timeGaps[i - 1].extraMs : 0;
      const wallStartMs = effectiveStartMs + g.atVideoSec * 1000 + prevExtra;
      const wallEndMs = effectiveStartMs + g.atVideoSec * 1000 + g.extraMs;
      return {
        ...g,
        wallStartMs,
        wallEndMs,
      };
    });
  }, [effectiveStartMs, timeGaps]);

  // Slice last effectiveMaxLines rendered items, collapsing consecutive pure-emote combos like DGG chat
  const visibleItems = useMemo<RenderedChatItem[]>(() => {
    if (endIdx < 0) return [];
    const all = sortedMsgsRef.current;
    if (all.length === 0) return [];

    // Take a generous raw slice so combo collapsing still yields up to effectiveMaxLines rendered items.
    // Walk backwards from endIdx skipping offline gap messages so a busy disconnect doesn't push
    // Part 1 messages out of the raw window.
    const rawWindow = Math.min(all.length, effectiveMaxLines * 2 + 40);
    let slice: BufferedMessage[];
    // While scrolled up, keep the first line fixed. Trimming lines above the viewport shifts the text being read.
    const pausedStartIdx = autoScroll ? -1 : all.findIndex((m) => m.id === firstVisibleMsgIdRef.current);
    const paused = pausedStartIdx >= 0 && pausedStartIdx <= endIdx;
    if (paused) {
      slice = all
        .slice(pausedStartIdx, endIdx + 1)
        .filter((m) => !resolvedGapWindows.some((w) => m.timestamp > w.wallStartMs && m.timestamp < w.wallEndMs))
        .slice(0, rawWindow + (isTvMode ? 0 : PAUSED_EXTRA_MESSAGES));
    } else if (resolvedGapWindows.length > 0) {
      const picked: BufferedMessage[] = [];
      for (let idx = endIdx; idx >= 0 && picked.length < rawWindow; idx--) {
        const m = all[idx];
        let inGap = false;
        for (let gi = 0; gi < resolvedGapWindows.length; gi++) {
          const w = resolvedGapWindows[gi];
          if (m.timestamp > w.wallStartMs && m.timestamp < w.wallEndMs) {
            inGap = true;
            break;
          }
        }
        if (!inGap) {
          picked.push(m);
        }
      }
      picked.reverse();
      slice = picked;
    } else {
      const startIdx = Math.max(0, endIdx - rawWindow + 1);
      slice = all.slice(startIdx, endIdx + 1);
    }

    return collapseChatItems(slice, {
      emotes: assets?.emotes,
      maxLines: paused ? Infinity : effectiveMaxLines,
      hideNsfw,
      hideNsfl,
      ignoredUsersSet,
      ignoredUsersList,
      ignoredKeywordsList,
      harshIgnore,
    });
  }, [
    endIdx,
    bufferVersion,
    assets,
    effectiveMaxLines,
    hideNsfw,
    hideNsfl,
    ignoredUsersSet,
    ignoredUsersList,
    ignoredKeywordsList,
    harshIgnore,
    resolvedGapWindows,
    autoScroll,
    isTvMode,
  ]);

  useLayoutEffect(() => {
    firstVisibleMsgIdRef.current = visibleItems[0]?.firstMsgId ?? null;
  }, [visibleItems]);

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
    el.scrollTop = el.scrollHeight;
    // handleScroll compares against this, so our own jump never looks like the user scrolling up.
    lastScrollTopRef.current = el.scrollTop;
  }, [visibleItems, autoScroll]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    if (nearBottom) {
      setAutoScroll(true);
    } else if (el.scrollTop < lastScrollTopRef.current - 4) {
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
    <div className="chat-surface relative flex flex-col h-full bg-white dark:bg-pane text-[13px] leading-[1.38] max-lg:landscape:text-[12px] max-lg:landscape:leading-[1.3]">
      {/* Slim Chat Status / Settings Bar (hidden when empty & cog lives in tab bar) */}
      {showTopBar && (
        <div
          className={`h-8 max-lg:landscape:h-6 px-2.5 max-lg:landscape:px-2 flex items-center justify-between gap-2 shrink-0 ${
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
          className={`chat-settings absolute ${
            chatSide === 'left'
              ? 'right-2 max-lg:landscape:right-auto max-lg:landscape:left-2 lg:right-auto lg:left-2'
              : 'right-2'
          } ${showTopBar ? 'top-9' : 'top-2'} z-30 w-[315px] max-w-[calc(100%-1rem)] max-h-[calc(100%-1.5rem)] overflow-y-auto dgg-scroll rounded-lg bg-white dark:bg-menu border border-zinc-200 dark:border-zinc-700/90 shadow-2xl p-3 space-y-3.5 text-xs`}
        >
          <div className="flex items-center justify-between border-b border-zinc-200 dark:border-zinc-800 pb-2">
            <span className="chat-settings-title font-semibold text-zinc-900 dark:text-zinc-100">Chat Settings</span>
            <button
              type="button"
              data-plain
              aria-label="Close chat settings"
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
                  showTimestamps ? 'bg-go' : 'bg-zinc-300 dark:bg-zinc-700'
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
              <span className="text-zinc-700 dark:text-zinc-200">Match DGG badge visibility</span>
              <button
                type="button"
                role="switch"
                aria-checked={hideDggBadges}
                onClick={() => {
                  setHideDggBadges((v) => !v);
                  setPrefEditCount((c) => c + 1);
                }}
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                  hideDggBadges ? 'bg-go' : 'bg-zinc-300 dark:bg-zinc-700'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                    hideDggBadges ? 'translate-x-4.5' : 'translate-x-1'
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
                  highlightDestiny ? 'bg-go' : 'bg-zinc-300 dark:bg-zinc-700'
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
                    aria-pressed={maxLines === preset}
                    onClick={() => {
                      setMaxLines(preset);
                      setPrefEditCount((c) => c + 1);
                    }}
                    className={`flex-1 py-0.5 rounded text-[11px] font-mono cursor-pointer transition-colors ${
                      maxLines === preset
                        ? 'bg-go text-on-go'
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
                  <span className="chat-settings-note text-[10px] font-mono text-zinc-500 dark:text-zinc-400">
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
                className="w-full bg-zinc-50 dark:bg-field border border-zinc-300 dark:border-zinc-700/80 rounded px-2 py-1 text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-sky-500"
              />
            </div>

            <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
              <div className="min-w-0">
                <span className="block text-zinc-700 dark:text-zinc-200">Harsh ignore</span>
                <span className="chat-settings-note block text-[10px] text-zinc-500 dark:text-zinc-400">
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
                  harshIgnore ? 'bg-go' : 'bg-zinc-300 dark:bg-zinc-700'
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
                  <span className="chat-settings-note text-[10px] font-mono text-zinc-500 dark:text-zinc-400">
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
                className="w-full bg-zinc-50 dark:bg-field border border-zinc-300 dark:border-zinc-700/80 rounded px-2 py-1 text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-sky-500"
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
                  className="w-16 bg-zinc-50 dark:bg-field border border-zinc-300 dark:border-zinc-700/80 rounded px-1.5 py-0.5 text-right font-mono text-[11px] text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-sky-500"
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
              <p className="chat-settings-note text-[11px] text-zinc-500 dark:text-zinc-400">
                Set a stream start timestamp below to enable chat sync.
              </p>
            )}
          </div>

          {/* Sync by Chat Message */}
          <div className="border-t border-zinc-200 dark:border-zinc-800 pt-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-medium text-zinc-800 dark:text-zinc-200 inline-flex items-center gap-1">
                <Crosshair className="chat-settings-icon w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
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
                  className="w-11 bg-zinc-50 dark:bg-field border border-zinc-300 dark:border-zinc-700 rounded px-1 py-0.5 text-[11px] font-mono text-zinc-900 dark:text-zinc-100 text-center"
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
                  className="flex-1 min-w-0 bg-zinc-50 dark:bg-field border border-zinc-300 dark:border-zinc-700 rounded px-2 py-1 text-[11px] text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-500"
                />
                <button
                  type="submit"
                  data-primary
                  disabled={syncSearching || syncQuery.trim().length < 2}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-go hover:bg-go-hover disabled:opacity-50 text-on-go text-[11px] cursor-pointer shrink-0"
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
                className="w-full bg-zinc-50 dark:bg-field border border-zinc-300 dark:border-zinc-700/80 rounded px-2 py-1 text-[11px] text-zinc-800 dark:text-zinc-200 placeholder:text-zinc-500"
              />
            </form>

            {syncSearchError && (
              <p className="chat-settings-note text-[11px] text-red-600 dark:text-red-400">{syncSearchError}</p>
            )}

            {syncResults !== null && (
              <div className="max-h-40 overflow-y-auto dgg-scroll space-y-1 pr-0.5">
                {syncResults.length === 0 ? (
                  syncSearchHadNick ? (
                    <p className="chat-settings-note text-[11px] font-medium text-amber-800 dark:text-amber-300 bg-amber-500/15 border border-amber-500/35 rounded px-2 py-1.5 leading-snug">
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
                        className="w-full text-left p-1.5 rounded bg-zinc-50 dark:bg-field hover:bg-sky-500/15 border border-zinc-200 dark:border-zinc-800 hover:border-sky-500/40 transition-colors cursor-pointer"
                        title={`Click to sync chat to this message (+${syncDelaySec}s)`}
                      >
                        <div className="chat-settings-note flex items-center justify-between gap-2 text-[10px] mb-0.5">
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
          <div className="border-t border-zinc-200 dark:border-zinc-800 chat-settings-source pt-3 space-y-2 text-[11px]">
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
                  className="flex-1 bg-zinc-50 dark:bg-field border border-zinc-300 dark:border-zinc-700 rounded px-2 py-1 text-[11px] font-mono text-zinc-900 dark:text-zinc-100"
                />
                <button
                  type="button"
                  data-primary
                  onClick={handleApplyManualStart}
                  disabled={savingOffset}
                  className="px-2 py-1 rounded bg-go hover:bg-go-hover text-on-go text-[11px] cursor-pointer"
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

      {activePoll && activePlayheadMs !== undefined && (
        <ChatPollWidget
          poll={activePoll}
          playheadMs={activePlayheadMs}
          assets={assets}
          onDismiss={() => setDismissedPollId(activePoll.id)}
        />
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
              className="px-3 py-1.5 rounded bg-go hover:bg-go-hover text-on-go text-xs font-medium cursor-pointer"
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
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/90 dark:bg-raised/90 border border-zinc-200 dark:border-zinc-700/80 shadow-sm backdrop-blur-sm text-[11px] text-zinc-600 dark:text-zinc-300">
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
            {(() => {
              const rendered: ReactNode[] = [];
              const shownGaps = new Set<number>();
              const firstTs = visibleItems[0]?.msg.timestamp ?? 0;

              const renderGapNotice = (g: (typeof resolvedGapWindows)[number]) => (
                <div
                  key={`gap-${g.partIndex}-${g.atVideoSec}`}
                  className="my-1.5 px-2.5 py-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200/90 text-[11px] leading-snug flex items-start gap-1.5"
                >
                  <FastForward className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <span>
                    <strong className="font-semibold">
                      {g.totalParts > 2
                        ? `Kick VOD part ${g.partIndex}/${g.totalParts}`
                        : `Kick VOD is in ${g.totalParts} parts`}
                      :
                    </strong>{' '}
                    {formatSkipDuration(g.gapDurationSec)} was skipped (including messages) to sync up again.
                  </span>
                </div>
              );

              for (let idx = 0; idx < visibleItems.length; idx++) {
                const item = visibleItems[idx];
                if (resolvedGapWindows.length > 0) {
                  for (let gi = 0; gi < resolvedGapWindows.length; gi++) {
                    if (shownGaps.has(gi)) continue;
                    const g = resolvedGapWindows[gi];
                    if (
                      activePlayheadMs !== undefined &&
                      activePlayheadMs >= g.wallEndMs &&
                      item.msg.timestamp >= g.wallEndMs &&
                      (firstTs <= g.wallStartMs || (idx === 0 && activePlayheadMs - g.wallEndMs <= 120_000))
                    ) {
                      shownGaps.add(gi);
                      rendered.push(renderGapNotice(g));
                    }
                  }
                }
                rendered.push(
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
                      hideDggBadges={hideDggBadges}
                      highlightDestiny={highlightDestiny}
                      hasHighlight={hasHighlight}
                      highlightedLower={highlightedLower}
                      onSeekTimestamp={handleSeekTimestamp}
                      onAuthorClick={handleAuthorClick}
                      onMentionClick={handleMentionClick}
                      onUserContextMenu={handleUserContextMenu}
                    />
                  )
                );
              }

              // If playhead just crossed a gap boundary and no Part 2 messages have arrived yet, show the notice at the bottom
              if (resolvedGapWindows.length > 0 && activePlayheadMs !== undefined) {
                const lastTs = visibleItems[visibleItems.length - 1]?.msg.timestamp ?? 0;
                for (let gi = 0; gi < resolvedGapWindows.length; gi++) {
                  if (shownGaps.has(gi)) continue;
                  const g = resolvedGapWindows[gi];
                  if (activePlayheadMs >= g.wallEndMs && lastTs <= g.wallStartMs) {
                    shownGaps.add(gi);
                    rendered.push(renderGapNotice(g));
                  }
                }
              }

              return rendered;
            })()}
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
          className="mx-3 mb-2 py-1 rounded bg-go/90 hover:bg-go-hover text-on-go text-xs font-medium inline-flex items-center justify-center gap-1 cursor-pointer"
        >
          <ArrowDown className="w-3.5 h-3.5" />
          More messages below
        </button>
      )}

      {userPopup && (() => {
        const latestMsg = userPopup.messages[userPopup.messages.length - 1];
        const { icons, nickColor } =
          assets && latestMsg
            ? resolveUserFlairs(latestMsg.flairs, assets.flairs, hideDggBadges)
            : { icons: [], nickColor: '' };
        const isPopupHighlighted = highlightedLower.includes(userPopup.nick.toLowerCase());
        return (
          <div
            ref={userPopupRef}
            style={{
              left: userPopupPos ? userPopupPos.left : userPopup.anchorX + 8,
              top: userPopupPos ? userPopupPos.top : userPopup.anchorY + 8,
            }}
            className="fixed z-50 w-[340px] max-w-[calc(100vw-24px)] rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-raised shadow-2xl overflow-hidden text-[12px]"
          >
            <div className="px-2.5 py-2 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-field flex items-center justify-between gap-2">
              <div className="flex items-center min-w-0 truncate">
                {icons.map((f) => (
                  <img
                    key={f.name}
                    src={f.image![0].url}
                    alt={f.label}
                    title={f.label}
                    className="dgg-flair shrink-0"
                  />
                ))}
                <span
                  className="font-semibold truncate text-zinc-900 dark:text-zinc-100"
                  style={nickColor ? { color: nickColor } : undefined}
                >
                  {userPopup.nick}
                </span>
                <span className="ml-1.5 text-[10px] text-zinc-500 dark:text-zinc-400 shrink-0">
                  {userPopup.messages.length > 0
                    ? `Last ${userPopup.messages.length}`
                    : userPopup.loading
                      ? 'Loading…'
                      : 'Recent'}
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    handleAuthorClick(userPopup.nick);
                    setUserPopup(null);
                  }}
                  className={`px-1.5 py-0.5 rounded text-[10px] font-medium cursor-pointer transition-colors ${
                    isPopupHighlighted
                      ? 'bg-go text-on-go hover:bg-go-hover'
                      : 'bg-zinc-200 dark:bg-zinc-800 hover:bg-zinc-300 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200'
                  }`}
                  title={isPopupHighlighted ? 'Clear highlight' : `Highlight ${userPopup.nick} in chat`}
                >
                  {isPopupHighlighted ? 'Highlighted' : 'Highlight'}
                </button>
                <button
                  type="button"
                  onClick={() => setUserPopup(null)}
                  className="p-0.5 rounded text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
                  aria-label="Close"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            <div className="max-h-64 overflow-y-auto overflow-x-hidden dgg-scroll px-2.5 py-2 space-y-1 break-words">
              {userPopup.messages.length === 0 ? (
                <div className="py-4 flex items-center justify-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                  {userPopup.loading ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-500" />
                      <span>Loading recent messages…</span>
                    </>
                  ) : (
                    <span>No recent messages found before this timestamp.</span>
                  )}
                </div>
              ) : (
                <>
                  {userPopup.messages.map((m) => {
                    const isMe = /^\/me(?:\s+|$)/i.test(m.text);
                    const body = isMe ? m.text.replace(/^\/me\s*/i, '') : m.text;
                    const isGreen = !isMe && isGreentextMessage(body);
                    return (
                      <div
                        key={m.id}
                        className="msg-chat msg-user py-0.5 rounded px-1 -mx-1 hover:bg-black/[0.04] dark:hover:bg-white/[0.03]"
                        data-username={m.nick.toLowerCase()}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            handleSeekTimestamp(m.timestamp);
                            setUserPopup(null);
                          }}
                          className="text-[10px] font-mono text-zinc-400 dark:text-zinc-500 hover:text-sky-600 dark:hover:text-sky-400 mr-1.5 cursor-pointer"
                          title="Jump video to this message"
                        >
                          {formatClock(m.timestamp)}
                        </button>
                        <span
                          className={`text ${
                            isMe
                              ? 'italic text-zinc-700 dark:text-[#d4d6dc]'
                              : isGreen
                                ? 'text-emerald-700 dark:text-[#789922]'
                                : 'text-zinc-800 dark:text-[#e2e4e9]'
                          }`}
                        >
                          <MessageText
                            text={body}
                            authorNick={m.nick}
                            assets={assets}
                            knownNicks={knownNicks}
                            highlightedLower={highlightedLower}
                            interactive={true}
                            onMentionClick={handleMentionClick}
                            onUserContextMenu={handleUserContextMenu}
                          />
                        </span>
                      </div>
                    );
                  })}
                  {userPopup.loading && (
                    <div className="pt-1 flex items-center justify-center gap-1 text-[10px] text-zinc-500 dark:text-zinc-400">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      <span>Checking earlier messages…</span>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        );
      })()}
    </div>
  );
}
