import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CalendarClock } from 'lucide-react';
import { AuthMenu } from '../components/AuthMenu';
import { Brand } from '../components/Brand';
import { Icon } from '../components/Icon';
import { ChatNotice } from '../components/chat/ChatNotice';
import { ChatOnlyBar, SPEED_OPTIONS, type ChatAlign } from '../components/chat/ChatOnlyBar';
import { ChatOnlyModal } from '../components/chat/ChatOnlyModal';
import { ChatReplay } from '../components/chat/ChatReplay';
import { loadDggAssets } from '../components/chat/dggAssets';
import { ThemeToggle } from '../components/ThemeToggle';
import { useWakeLock } from '../hooks/useWakeLock';
import { readStoredPlaybackRate, writeStoredPlaybackRate } from '../lib/playbackRate';

const ISSUES_URL = `${(import.meta.env.VITE_APP_REPO_URL || 'https://github.com/Qwal-1/OmniVODs').replace(/\/+$/, '')}/issues/new/choose`;
const MIN_CHAT_WIDTH = 240;
const MAX_CHAT_WIDTH = 1600;
const LS_CHAT_ONLY_ALIGN = 'omnivods:chat-only-align';
const LS_CHAT_ONLY_BARE = 'omnivods:chat-only-bare';
const LS_CHAT_ONLY_WIDTH = 'omnivods:chat-only-width';

function readStoredAlign(): ChatAlign {
  try {
    const raw = window.localStorage.getItem(LS_CHAT_ONLY_ALIGN);
    if (raw === 'left' || raw === 'center' || raw === 'right' || raw === 'full') return raw;
  } catch {
    // ignore
  }
  return 'center';
}

function readStoredBare(): boolean {
  try {
    return window.localStorage.getItem(LS_CHAT_ONLY_BARE) === '1';
  } catch {
    return false;
  }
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

export function ChatOnlyPage() {
  useEffect(() => {
    void loadDggAssets();
  }, []);
  const [searchParams, setSearchParams] = useSearchParams();
  const urlStartMs = useMemo(() => parseStartParam(searchParams.get('t')), [searchParams]);

  const [baseStartMs, setBaseStartMs] = useState<number | null>(() => urlStartMs);
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(() => urlStartMs !== null);
  useWakeLock(isPlaying && baseStartMs !== null);
  const [playbackRate, setPlaybackRate] = useState<number>(() => {
    const stored = readStoredPlaybackRate('chat');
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
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsBtnRef = useRef<HTMLButtonElement | null>(null);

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

  const [bare, setBare] = useState(readStoredBare);
  const handleToggleTop = useCallback(() => {
    setBare(!bare);
    try {
      window.localStorage.setItem(LS_CHAT_ONLY_BARE, bare ? '0' : '1');
    } catch {
      // ignore
    }
  }, [bare]);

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
    }, 250);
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
    writeStoredPlaybackRate('chat', nextRate);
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

  // The button that brings the top bar back is on the bar of the replay.
  const topHidden = bare && currentPlayheadMs !== null;

  const grip = (edge: 'left' | 'right') => (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize chat panel"
      title="Drag to resize chat · Double-click to reset"
      onPointerDown={handleResizeStart(edge)}
      onDoubleClick={handleResizeReset}
      data-dragging={isResizing}
      className="watch-divider chat-only-grip"
    />
  );

  return (
    <div className="watch-framed h-dvh flex flex-col overflow-hidden text-(--menu-ink)">
      <header className="watch-bar chat-only-top" data-hidden={topHidden || undefined}>
        <div className="flex items-center gap-4 max-sm:gap-2.5 min-w-0">
          <Link to="/" className="flex shrink-0" title="Back to OmniVODs library">
            <Brand compact />
          </Link>
          <h1 className="text-lg max-sm:text-base font-bold truncate">Chat Replay</h1>
        </div>

        <div className="flex items-center gap-1 max-sm:gap-0 shrink-0">
          {currentPlayheadMs !== null && (
            <button
              type="button"
              className="watch-action"
              onClick={handleShare}
              title="Copy link to current chat timestamp"
              aria-label="Copy link to current chat timestamp"
            >
              <Icon name={copied ? 'check' : 'share'} />
              <span>{copied ? 'Copied' : 'Share'}</span>
            </button>
          )}
          <ThemeToggle compact />
          <a
            className="watch-action"
            href={ISSUES_URL}
            target="_blank"
            rel="noreferrer"
            title="Report a bug or send feedback"
            aria-label="Report a bug or send feedback"
          >
            <Icon name="bug" />
          </a>
          <AuthMenu compact />
        </div>
      </header>

      <div className="chat-only-stage" data-bare={topHidden || undefined}>
        <div
          ref={containerRef}
          className={`flex-1 min-w-0 flex ${
            align === 'left' ? 'justify-start' : align === 'right' ? 'justify-end' : 'justify-center'
          }`}
        >
          {(align === 'center' || align === 'right') && grip('left')}
          <main
            style={chatWidth !== null ? ({ '--chat-only-width': `${chatWidth}px` } as CSSProperties) : undefined}
            data-full={align === 'full' || undefined}
            className="chat-only-pane chat-pane"
          >
            {currentPlayheadMs !== null && baseStartMs !== null && (
              <ChatOnlyBar
                playheadMs={currentPlayheadMs}
                playing={isPlaying}
                playbackRate={playbackRate}
                align={align}
                topHidden={topHidden}
                settingsOpen={settingsOpen}
                settingsBtnRef={settingsBtnRef}
                onTogglePlay={() => setIsPlaying((p) => !p)}
                onSkip={skipBySeconds}
                onSeek={(ms) => setElapsedSec(Math.min(Date.now() - baseStartMs, ms - baseStartMs) / 1000)}
                onPickTime={() => setShowTimeModal(true)}
                onSpeed={handleSpeedChange}
                onAlign={handleSetAlign}
                onToggleTop={handleToggleTop}
                onToggleSettings={() => setSettingsOpen((open) => !open)}
              />
            )}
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
                  hideInternalSettingsButton
                  settingsOpen={settingsOpen}
                  onSettingsOpenChange={setSettingsOpen}
                  externalSettingsBtnRef={settingsBtnRef}
                  hideSyncControls
                  ownSizes
                  onSaveSync={handleNoopSync}
                />
              ) : (
                <ChatNotice
                  title="Pick a date and time"
                  action={
                    <button type="button" className="chat-notice-button inline-flex items-center gap-2" onClick={() => setShowTimeModal(true)}>
                      <CalendarClock className="w-4 h-4" />
                      Choose date and time
                    </button>
                  }
                >
                  Chat then replays from that moment.
                </ChatNotice>
              )}
            </div>
          </main>
          {(align === 'center' || align === 'left') && grip('right')}
        </div>
      </div>

      {showTimeModal && (
        <ChatOnlyModal
          initialMs={currentPlayheadMs ?? undefined}
          title={baseStartMs !== null ? 'Jump to a date and time' : undefined}
          subtitle={baseStartMs !== null ? null : undefined}
          submitLabel={baseStartMs !== null ? 'Jump there' : undefined}
          onClose={() => setShowTimeModal(false)}
          onSelect={jumpToTimestamp}
        />
      )}
    </div>
  );
}
