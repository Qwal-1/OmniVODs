import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bug,
  CalendarClock,
  Check,
  MessageSquare,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Share2,
} from 'lucide-react';
import { AuthMenu } from '../components/AuthMenu';
import { OmniVodsLogo } from '../components/BrandLogos';
import { ChatOnlyModal, formatLocalShortTz, formatLocalTimeZoneLabel } from '../components/chat/ChatOnlyModal';
import { ChatReplay } from '../components/chat/ChatReplay';
import { ThemeToggle } from '../components/ThemeToggle';
import { formatClockUTC } from '../lib/format';
import { readStoredPlaybackRate, writeStoredPlaybackRate } from '../lib/playbackRate';

const SPEED_OPTIONS = [0.5, 1, 1.25, 1.5, 2, 3, 4];
const MIN_CHAT_WIDTH = 240;
const MAX_CHAT_WIDTH = 1600;
const LS_CHAT_ONLY_ALIGN = 'omnivods:chat-only-align';
const LS_CHAT_ONLY_WIDTH = 'omnivods:chat-only-width';

type ChatAlign = 'left' | 'center' | 'right' | 'full';

function readStoredAlign(): ChatAlign {
  try {
    const raw = window.localStorage.getItem(LS_CHAT_ONLY_ALIGN);
    if (raw === 'left' || raw === 'center' || raw === 'right' || raw === 'full') return raw;
  } catch {
    // ignore
  }
  return 'center';
}

function readStoredWidth(): number | null {
  try {
    const raw = window.localStorage.getItem(LS_CHAT_ONLY_WIDTH);
    if (!raw) return null;
    const n = Number(raw);
    if (Number.isFinite(n) && n >= MIN_CHAT_WIDTH) {
      return Math.min(MAX_CHAT_WIDTH, Math.round(n));
    }
  } catch {
    // ignore
  }
  return null;
}

function parseStartParam(raw: string | null): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isFinite(num) && num > 0) {
      // Support both seconds (10 digits) and milliseconds (13 digits)
      return num < 1e12 ? num * 1000 : num;
    }
  }
  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? null : parsed;
}

function formatLocalDateTime(epochMs: number): string {
  const d = new Date(epochMs);
  return d.toLocaleString([], {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function formatUtcDateTime(epochMs: number): string {
  const local = new Date(epochMs);
  const utcDate = local.toISOString().slice(0, 10);
  const localDate = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, '0')}-${String(local.getDate()).padStart(2, '0')}`;
  if (utcDate !== localDate) {
    return `${utcDate} ${formatClockUTC(epochMs)} UTC`;
  }
  return `${formatClockUTC(epochMs)} UTC`;
}

export function ChatOnlyPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const urlStartMs = useMemo(() => parseStartParam(searchParams.get('t')), [searchParams]);

  const [baseStartMs, setBaseStartMs] = useState<number | null>(() => urlStartMs);
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(() => urlStartMs !== null);
  const [playbackRate, setPlaybackRate] = useState<number>(() => {
    const stored = readStoredPlaybackRate();
    return SPEED_OPTIONS.includes(stored) ? stored : 1;
  });
  const [showTimeModal, setShowTimeModal] = useState<boolean>(() => urlStartMs === null);
  const [copied, setCopied] = useState(false);
  const [align, setAlign] = useState<ChatAlign>(() => readStoredAlign());
  const [chatWidth, setChatWidth] = useState<number | null>(() => readStoredWidth());
  const [isResizing, setIsResizing] = useState(false);

  const copiedTimerRef = useRef<number | null>(null);
  const lastTickRef = useRef<number>(performance.now());
  const containerRef = useRef<HTMLDivElement | null>(null);
  const resizeCleanupRef = useRef<(() => void) | null>(null);
  const localTzFull = useMemo(() => formatLocalTimeZoneLabel(), []);

  // Sync if URL `t` query param changes externally (e.g. browser back/forward)
  useEffect(() => {
    if (urlStartMs !== null && urlStartMs !== baseStartMs) {
      setBaseStartMs(urlStartMs);
      setElapsedSec(0);
      setIsPlaying(true);
      setShowTimeModal(false);
    }
  }, [urlStartMs]);

  useEffect(() => {
    document.title = 'Chat Replay — OmniVODs';
    return () => {
      document.title = 'OmniVODs';
    };
  }, []);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      resizeCleanupRef.current?.();
    };
  }, []);

  const handleSetAlign = useCallback((next: ChatAlign) => {
    setAlign(next);
    try {
      window.localStorage.setItem(LS_CHAT_ONLY_ALIGN, next);
    } catch {
      // ignore
    }
  }, []);

  const handleResizeStart = useCallback(
    (edge: 'left' | 'right') => (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      resizeCleanupRef.current?.();

      const startX = e.clientX;
      const rect = containerRef.current?.getBoundingClientRect();
      const containerLeft = rect?.left ?? 0;
      const containerRight = rect?.right ?? window.innerWidth;
      const containerWidth = rect?.width ?? window.innerWidth;
      const centerX = containerLeft + containerWidth / 2;
      const maxWidth = Math.min(MAX_CHAT_WIDTH, Math.max(MIN_CHAT_WIDTH, Math.floor(containerWidth)));

      let dragging = false;
      let latestWidth: number | null = null;

      const onMove = (ev: PointerEvent) => {
        if (!dragging) {
          if (Math.abs(ev.clientX - startX) < 3) return;
          dragging = true;
          setIsResizing(true);
        }
        let raw: number;
        if (align === 'left') {
          raw = ev.clientX - containerLeft;
        } else if (align === 'right') {
          raw = containerRight - ev.clientX;
        } else {
          // Centered: dragging either edge scales width symmetrically so the edge tracks the cursor
          raw = edge === 'right' ? (ev.clientX - centerX) * 2 : (centerX - ev.clientX) * 2;
        }
        const clamped = Math.round(Math.min(maxWidth, Math.max(MIN_CHAT_WIDTH, raw)));
        latestWidth = clamped;
        setChatWidth(clamped);
      };

      const finish = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        resizeCleanupRef.current = null;
        if (dragging) {
          setIsResizing(false);
        }
        if (latestWidth !== null) {
          try {
            window.localStorage.setItem(LS_CHAT_ONLY_WIDTH, String(latestWidth));
          } catch {
            // ignore
          }
        }
      };

      resizeCleanupRef.current = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        resizeCleanupRef.current = null;
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
    },
    [align]
  );

  const handleResizeReset = useCallback(() => {
    setChatWidth(null);
    try {
      window.localStorage.removeItem(LS_CHAT_ONLY_WIDTH);
    } catch {
      // ignore
    }
  }, []);

  // Virtual playback clock driving ChatReplay
  useEffect(() => {
    if (!isPlaying || baseStartMs === null) return;
    lastTickRef.current = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      const dtSec = ((now - lastTickRef.current) / 1000) * playbackRate;
      lastTickRef.current = now;
      setElapsedSec((prev) => {
        const next = prev + dtSec;
        const maxSec = (Date.now() - baseStartMs) / 1000;
        if (next >= maxSec) {
          setIsPlaying(false);
          return Math.max(prev, maxSec);
        }
        return next;
      });
    }, 100);
    return () => window.clearInterval(timer);
  }, [isPlaying, baseStartMs, playbackRate]);

  const currentPlayheadMs = baseStartMs !== null ? baseStartMs + Math.floor(elapsedSec * 1000) : null;

  const jumpToTimestamp = useCallback(
    (nextMs: number) => {
      const clampedMs = Math.min(Date.now(), nextMs);
      setBaseStartMs(clampedMs);
      setElapsedSec(0);
      setIsPlaying(true);
      setShowTimeModal(false);
      setSearchParams({ t: String(Math.floor(clampedMs)) }, { replace: true });
    },
    [setSearchParams]
  );

  const skipBySeconds = useCallback(
    (deltaSec: number) => {
      if (baseStartMs === null) return;
      setElapsedSec((prev) => {
        const next = prev + deltaSec;
        const maxSec = (Date.now() - baseStartMs) / 1000;
        return Math.min(maxSec, next);
      });
    },
    [baseStartMs]
  );

  const handleSpeedChange = (nextRate: number) => {
    setPlaybackRate(nextRate);
    writeStoredPlaybackRate(nextRate);
  };

  // Keyboard shortcuts: Space to play/pause, Left/Right arrows to skip
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (showTimeModal) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }
      if (e.code === 'Space' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (baseStartMs === null) return;
        e.preventDefault();
        setIsPlaying((p) => !p);
      } else if (e.key === 'ArrowLeft' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        skipBySeconds(e.shiftKey ? -60 : -10);
      } else if (e.key === 'ArrowRight' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        skipBySeconds(e.shiftKey ? 60 : 10);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showTimeModal, baseStartMs, skipBySeconds]);

  const handleShare = () => {
    if (currentPlayheadMs === null) return;
    const url = `${window.location.origin}/chat?t=${Math.floor(currentPlayheadMs)}`;
    void navigator.clipboard?.writeText(url).then(() => {
      setCopied(true);
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => {
        copiedTimerRef.current = null;
        setCopied(false);
      }, 2000);
    });
  };

  const handleNoopSync = useCallback(async () => {}, []);

  return (
    <div className="h-dvh flex flex-col bg-zinc-100 text-zinc-900 dark:bg-[#0b0c0e] dark:text-[#e4e6eb] overflow-hidden">
      {/* Top Header */}
      <header className="h-11 shrink-0 bg-white dark:bg-[#111216] border-b border-zinc-200 dark:border-zinc-800/90 px-3 flex items-center justify-between gap-2 z-30">
        <div className="flex items-center gap-2.5 min-w-0">
          <Link to="/" className="flex items-center gap-2 shrink-0 group">
            <OmniVodsLogo className="w-6 h-6 shrink-0 transition-transform duration-200 group-hover:scale-105" />
            <span className="font-bold text-sm tracking-tight text-zinc-900 dark:text-white hidden sm:inline">
              Omni<span className="text-sky-600 dark:text-sky-400">VODs</span>
            </span>
          </Link>
          <span className="text-zinc-300 dark:text-zinc-700 select-none">/</span>
          <div className="flex items-center gap-1.5 min-w-0">
            <MessageSquare className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
            <span className="text-xs sm:text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
              Chat Replay
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowTimeModal(true)}
            className="inline-flex items-center gap-1.5 h-7 px-2 sm:px-2.5 rounded border text-xs bg-zinc-100 hover:bg-zinc-200 border-zinc-300 text-zinc-800 dark:bg-zinc-800/80 dark:hover:bg-zinc-700 dark:border-transparent dark:text-zinc-200 cursor-pointer transition-colors"
            title="Choose a different date & time"
          >
            <CalendarClock className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
            <span className="hidden sm:inline">Jump to Time</span>
          </button>

          {currentPlayheadMs !== null && (
            <button
              type="button"
              onClick={handleShare}
              className={`inline-flex items-center gap-1.5 h-7 px-2 sm:px-2.5 rounded border text-xs cursor-pointer transition-colors ${
                copied
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                  : 'bg-zinc-100 hover:bg-zinc-200 border-zinc-300 text-zinc-700 dark:bg-zinc-800/80 dark:hover:bg-zinc-700 dark:border-transparent dark:text-zinc-200'
              }`}
              title="Copy link to current chat timestamp"
              aria-label="Copy link to current chat timestamp"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span className="hidden sm:inline">Copied</span>
                </>
              ) : (
                <>
                  <Share2 className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                  <span className="hidden sm:inline">Share</span>
                </>
              )}
            </button>
          )}

          <a
            href={`${(import.meta.env.VITE_APP_REPO_URL || 'https://github.com/Qwal-1/OmniVODs').replace(/\/+$/, '')}/issues/new/choose`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center justify-center h-7 w-7 rounded border transition-colors bg-zinc-100 hover:bg-zinc-200 border-zinc-300 text-zinc-700 dark:bg-zinc-800/90 dark:hover:bg-zinc-700 dark:border-zinc-700/80 dark:text-zinc-200"
            title="Report a bug or send feedback"
            aria-label="Report a bug or send feedback"
          >
            <Bug className="w-3.5 h-3.5" />
          </a>
          <ThemeToggle compact />
          <AuthMenu compact />
        </div>
      </header>

      {/* Main Chat Area with Alignment & Resize Handles */}
      <div
        ref={containerRef}
        className={`flex-1 min-h-0 flex w-full ${
          align === 'left' ? 'justify-start' : align === 'right' ? 'justify-end' : 'justify-center'
        }`}
      >
        {/* Left Resize Handle (shown when centered or right-aligned) */}
        {(align === 'center' || align === 'right') && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize chat panel"
            title="Drag to resize chat · Double-click to reset"
            onPointerDown={handleResizeStart('left')}
            onDoubleClick={handleResizeReset}
            className={`hidden md:flex w-1.5 shrink-0 cursor-col-resize items-stretch justify-center group select-none touch-none bg-zinc-100 dark:bg-[#0b0c0e] ${
              isResizing ? 'bg-sky-500/15' : ''
            }`}
          >
            <div
              className={`transition-colors ${
                isResizing
                  ? 'w-0.5 bg-sky-500 dark:bg-sky-400'
                  : 'w-px bg-zinc-200 dark:bg-zinc-800/90 group-hover:w-0.5 group-hover:bg-sky-500/80 dark:group-hover:bg-sky-400/80'
              }`}
            />
          </div>
        )}

        <main
          style={
            align !== 'full' && chatWidth !== null
              ? ({ '--chat-width': `${chatWidth}px` } as CSSProperties)
              : undefined
          }
          className={`flex flex-col min-h-0 min-w-0 max-w-full w-full ${
            align === 'full'
              ? 'flex-1'
              : chatWidth !== null
                ? 'md:w-[var(--chat-width)] shrink-0'
                : 'md:w-[768px] shrink-0'
          } bg-zinc-50 dark:bg-[#0e0f12] shadow-sm dark:shadow-none`}
        >
        {/* Playback Controls Bar */}
        {currentPlayheadMs !== null && (
          <div className="shrink-0 bg-white dark:bg-[#14161b] border-b border-zinc-200 dark:border-zinc-800/90 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setIsPlaying((p) => !p)}
                className="inline-flex items-center justify-center w-8 h-7 rounded-md bg-sky-600 hover:bg-sky-500 text-white cursor-pointer transition-colors"
                title={isPlaying ? 'Pause chat replay (Space)' : 'Play chat replay (Space)'}
                aria-label={isPlaying ? 'Pause chat replay' : 'Play chat replay'}
              >
                {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              </button>

              <div className="inline-flex items-center rounded-md border border-zinc-200 dark:border-zinc-700/80 overflow-hidden bg-zinc-50 dark:bg-[#0e1015]">
                <button
                  type="button"
                  onClick={() => skipBySeconds(-300)}
                  className="px-1.5 py-1 hover:bg-zinc-200 dark:hover:bg-zinc-800 font-mono text-[11px] text-zinc-700 dark:text-zinc-300 cursor-pointer transition-colors"
                  title="Back 5 minutes"
                >
                  -5m
                </button>
                <button
                  type="button"
                  onClick={() => skipBySeconds(-30)}
                  className="px-1.5 py-1 border-l border-zinc-200 dark:border-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-800 font-mono text-[11px] text-zinc-700 dark:text-zinc-300 cursor-pointer transition-colors"
                  title="Back 30 seconds"
                >
                  -30s
                </button>
                <button
                  type="button"
                  onClick={() => skipBySeconds(-10)}
                  className="inline-flex items-center gap-0.5 px-1.5 py-1 border-l border-zinc-200 dark:border-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-800 font-mono text-[11px] text-zinc-700 dark:text-zinc-300 cursor-pointer transition-colors"
                  title="Back 10 seconds (Left arrow)"
                >
                  <RotateCcw className="w-3 h-3" />
                  10s
                </button>
                <button
                  type="button"
                  onClick={() => skipBySeconds(10)}
                  className="inline-flex items-center gap-0.5 px-1.5 py-1 border-l border-zinc-200 dark:border-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-800 font-mono text-[11px] text-zinc-700 dark:text-zinc-300 cursor-pointer transition-colors"
                  title="Forward 10 seconds (Right arrow)"
                >
                  10s
                  <RotateCw className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => skipBySeconds(30)}
                  className="px-1.5 py-1 border-l border-zinc-200 dark:border-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-800 font-mono text-[11px] text-zinc-700 dark:text-zinc-300 cursor-pointer transition-colors"
                  title="Forward 30 seconds"
                >
                  +30s
                </button>
                <button
                  type="button"
                  onClick={() => skipBySeconds(300)}
                  className="px-1.5 py-1 border-l border-zinc-200 dark:border-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-800 font-mono text-[11px] text-zinc-700 dark:text-zinc-300 cursor-pointer transition-colors"
                  title="Forward 5 minutes"
                >
                  +5m
                </button>
              </div>

              <select
                value={playbackRate}
                onChange={(e) => handleSpeedChange(Number(e.target.value))}
                aria-label="Replay speed"
                title="Replay speed"
                className="h-7 px-1.5 rounded-md bg-zinc-50 dark:bg-[#0e1015] border border-zinc-200 dark:border-zinc-700/80 font-mono text-[11px] text-zinc-800 dark:text-zinc-200 cursor-pointer focus:outline-none focus:border-sky-500"
              >
                {SPEED_OPTIONS.map((rate) => (
                  <option key={rate} value={rate}>
                    {rate}x
                  </option>
                ))}
              </select>

              {/* Alignment controls (Left / Center / Right) */}
              <div
                className="hidden md:inline-flex items-center h-7 rounded-md border border-zinc-200 dark:border-zinc-700/80 bg-zinc-50 dark:bg-[#0e1015] p-0.5"
                role="group"
                aria-label="Chat alignment"
              >
                <button
                  type="button"
                  onClick={() => handleSetAlign('left')}
                  aria-pressed={align === 'left'}
                  title="Align chat left"
                  className={`inline-flex items-center justify-center w-6 h-full rounded-sm cursor-pointer transition-colors ${
                    align === 'left'
                      ? 'bg-white dark:bg-zinc-700 text-sky-600 dark:text-sky-400 shadow-xs'
                      : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                  }`}
                >
                  <AlignLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleSetAlign('center')}
                  aria-pressed={align === 'center'}
                  title="Center chat"
                  className={`inline-flex items-center justify-center w-6 h-full rounded-sm cursor-pointer transition-colors ${
                    align === 'center'
                      ? 'bg-white dark:bg-zinc-700 text-sky-600 dark:text-sky-400 shadow-xs'
                      : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                  }`}
                >
                  <AlignCenter className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleSetAlign('right')}
                  aria-pressed={align === 'right'}
                  title="Align chat right"
                  className={`inline-flex items-center justify-center w-6 h-full rounded-sm cursor-pointer transition-colors ${
                    align === 'right'
                      ? 'bg-white dark:bg-zinc-700 text-sky-600 dark:text-sky-400 shadow-xs'
                      : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                  }`}
                >
                  <AlignRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleSetAlign('full')}
                  aria-pressed={align === 'full'}
                  title="Full width"
                  className={`inline-flex items-center justify-center w-6 h-full rounded-sm cursor-pointer transition-colors ${
                    align === 'full'
                      ? 'bg-white dark:bg-zinc-700 text-sky-600 dark:text-sky-400 shadow-xs'
                      : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                  }`}
                >
                  <AlignJustify className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowTimeModal(true)}
              className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 px-2 py-1 rounded-md hover:bg-zinc-100 dark:hover:bg-zinc-800/80 text-zinc-700 dark:text-zinc-200 font-mono text-[11px] cursor-pointer transition-colors"
              title={`Local (${localTzFull}) / UTC — Click to jump to another date & time`}
            >
              <span className="inline-flex items-center gap-1.5">
                <CalendarClock className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                <span className="tabular-nums">{formatLocalDateTime(currentPlayheadMs)}</span>
                <span className="px-1 py-0.25 rounded bg-zinc-200/80 dark:bg-zinc-800 text-[10px] text-zinc-600 dark:text-zinc-300">
                  {formatLocalShortTz(currentPlayheadMs)}
                </span>
              </span>
              <span className="text-zinc-400 dark:text-zinc-600 select-none">·</span>
              <span className="tabular-nums text-zinc-500 dark:text-zinc-400">
                {formatUtcDateTime(currentPlayheadMs)}
              </span>
            </button>
          </div>
        )}

        {/* Chat Stream */}
        <div className="flex-1 min-h-0">
          {baseStartMs !== null ? (
            <ChatReplay
              vodId="chat-only"
              chatStartMs={baseStartMs}
              startTimeSource="manual"
              manualOffsetSec={0}
              currentTimeSec={elapsedSec}
              isPlaying={isPlaying}
              chatSide={align === 'left' ? 'left' : 'right'}
              hideSyncControls
              onSaveSync={handleNoopSync}
            />
          ) : (
            <div className="h-full flex flex-col items-center justify-center p-6 text-center gap-3 text-zinc-500 dark:text-zinc-400">
              <MessageSquare className="w-8 h-8 text-sky-500/80" />
              <p className="text-sm font-medium text-zinc-800 dark:text-zinc-200">
                Select a date and time to start chat replay
              </p>
              <button
                type="button"
                onClick={() => setShowTimeModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium cursor-pointer"
              >
                <CalendarClock className="w-4 h-4" />
                Choose Date &amp; Time
              </button>
            </div>
          )}
        </div>
        </main>

        {/* Right Resize Handle (shown when centered or left-aligned) */}
        {(align === 'center' || align === 'left') && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize chat panel"
            title="Drag to resize chat · Double-click to reset"
            onPointerDown={handleResizeStart('right')}
            onDoubleClick={handleResizeReset}
            className={`hidden md:flex w-1.5 shrink-0 cursor-col-resize items-stretch justify-center group select-none touch-none bg-zinc-100 dark:bg-[#0b0c0e] ${
              isResizing ? 'bg-sky-500/15' : ''
            }`}
          >
            <div
              className={`transition-colors ${
                isResizing
                  ? 'w-0.5 bg-sky-500 dark:bg-sky-400'
                  : 'w-px bg-zinc-200 dark:bg-zinc-800/90 group-hover:w-0.5 group-hover:bg-sky-500/80 dark:group-hover:bg-sky-400/80'
              }`}
            />
          </div>
        )}
      </div>

      {showTimeModal && (
        <ChatOnlyModal
          initialMs={currentPlayheadMs ?? undefined}
          title={baseStartMs !== null ? 'Jump to Date & Time' : 'Chat Only Replay'}
          submitLabel={baseStartMs !== null ? 'Jump to Time' : 'Open Chat Replay'}
          onClose={() => setShowTimeModal(false)}
          onSelect={jumpToTimestamp}
        />
      )}
    </div>
  );
}
