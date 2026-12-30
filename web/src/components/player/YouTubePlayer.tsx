import { usePlayerControls } from './usePlayerControls';
import { usePlayerMenu } from './usePlayerMenu';
import { ActivityControl, ActivitySettings, ActivityPreview, useTimelineHover } from './ChatActivity';
import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  Check,
  ExternalLink,
  Gauge,
  Headphones,
  Lock,
  Maximize,
  Pause,
  Play,
  RotateCcw,
  Subtitles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { Chapter, KickStoryboardSpec, StoryboardSpec } from '../../api/client';
import { formatHMS } from '../../lib/format';
import { readStoredPlaybackRate, writeStoredPlaybackRate } from '../../lib/playbackRate';
import { useTvKeyHandler, useTvMode } from '../../context/TvModeContext';
import { KickLogo } from '../BrandLogos';
import { LIVE_TOLERANCE_SEC, nextCatchUpRate, YouTubeLiveEnd } from '../../lib/livePlayback';
import { findActiveChapterIndex } from '../chapters/ChapterPanel';
import { LiveControls } from './LiveControls';
import { SeekBack10Icon, SeekForward10Icon } from './PlayerIcons';
import { SeekbarTooltip, type StoryboardSegment } from './SeekbarTooltip';
import type { PlayerHandle, PlayerProps } from './types';
import { formatSkipDelta, usePendingSkip } from './usePendingSkip';

declare global {
  interface Window {
    YT?: {
      Player: new (
        el: HTMLElement,
        opts: {
          videoId: string;
          playerVars?: Record<string, string | number>;
          events?: {
            onReady?: (e: { target: YTPlayerInstance }) => void;
            onStateChange?: (e: { data: number; target: YTPlayerInstance }) => void;
            onApiChange?: (e: { target: YTPlayerInstance }) => void;
            onError?: (e: { data: number; target: YTPlayerInstance }) => void;
          };
        }
      ) => YTPlayerInstance;
      PlayerState: { PLAYING: number; PAUSED: number; BUFFERING: number };
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
  playerInfo?: { progressState?: { seekableEnd?: number } };
  getVideoLoadedFraction?: () => number;
  mute?: () => void;
  unMute?: () => void;
  isMuted?: () => boolean;
  setVolume?: (volume: number) => void;
  getVolume?: () => number;
  setPlaybackRate?: (rate: number) => void;
  getPlaybackRate?: () => number;
  getAvailablePlaybackRates?: () => number[];
  loadModule?: (module: string) => void;
  unloadModule?: (module: string) => void;
  getOption?: (module: string, option: string) => unknown;
  setOption?: (module: string, option: string, value: unknown) => void;
  destroy: () => void;
}

interface YouTubePlayerProps extends PlayerProps {
  chapters?: Chapter[];
  storyboard?: StoryboardSpec | KickStoryboardSpec;
  storyboardSegments?: StoryboardSegment[];
  thumbnailTemplate?: string;
  thumbnailDurationSec?: number;
  onSwitchToKick?: () => void;
}

interface YouTubeCaptionTrack {
  key: string;
  label: string;
  lang: string;
  raw: Record<string, unknown>;
}

const DEFAULT_SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const SEEK_STEP_SEC = 10;
// Playback always trails the end of the broadcast. How far depends on
// the streamer's latency setting, so it is measured whenever YouTube has put the viewer at live.
const YT_LIVE_HOLD_SEC = 10;
const YT_LIVE_SETTLE_MS = 4000;
const RESUME_SEEK_TIMEOUT_MS = 10_000;
const SKIP_SETTLE_TIMEOUT_MS = 2000;
const LS_YT_BG_TIP_DISMISSED = 'omnivods:yt-bg-tip-dismissed';

function isYtBgTipDismissed(): boolean {
  try {
    return window.localStorage.getItem(LS_YT_BG_TIP_DISMISSED) === '1';
  } catch {
    return false;
  }
}

function dismissYtBgTipPermanently() {
  try {
    window.localStorage.setItem(LS_YT_BG_TIP_DISMISSED, '1');
  } catch {
    // ignore
  }
}

const FALLBACK_YOUTUBE_TRACKS: YouTubeCaptionTrack[] = [
  { key: 'en', label: 'English', lang: 'en', raw: { languageCode: 'en' } },
  {
    key: 'en->de',
    label: 'German (auto-translate)',
    lang: 'de',
    raw: { languageCode: 'en', translationLanguage: { languageCode: 'de' } },
  },
  {
    key: 'en->es',
    label: 'Spanish (auto-translate)',
    lang: 'es',
    raw: { languageCode: 'en', translationLanguage: { languageCode: 'es' } },
  },
  {
    key: 'en->fr',
    label: 'French (auto-translate)',
    lang: 'fr',
    raw: { languageCode: 'en', translationLanguage: { languageCode: 'fr' } },
  },
  {
    key: 'en->pt',
    label: 'Portuguese (auto-translate)',
    lang: 'pt',
    raw: { languageCode: 'en', translationLanguage: { languageCode: 'pt' } },
  },
];

function parseYouTubeTracks(rawList: unknown): YouTubeCaptionTrack[] {
  if (!Array.isArray(rawList)) return [];
  const out: YouTubeCaptionTrack[] = [];
  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const lang = typeof rec.languageCode === 'string' ? rec.languageCode : '';
    const displayName =
      (typeof rec.displayName === 'string' && rec.displayName) ||
      (typeof rec.languageName === 'string' && rec.languageName) ||
      lang ||
      `Track ${i + 1}`;
    const vssId = typeof rec.vss_id === 'string' ? rec.vss_id : '';
    const kind = typeof rec.kind === 'string' ? rec.kind : '';
    const key = vssId || `${lang}:${kind}:${i}`;
    out.push({ key, label: displayName, lang: lang.toLowerCase(), raw: rec });
  }
  return out;
}

let ytApiPromise: Promise<void> | null = null;

function loadYouTubeAPI(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve();
  if (ytApiPromise) return ytApiPromise;
  ytApiPromise = new Promise<void>((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve();
    };
    const tag = document.createElement('script');
    tag.src = 'https://www.youtube.com/iframe_api';
    tag.onerror = () => {
      ytApiPromise = null;
      tag.remove();
      reject(new Error('Failed to load YouTube IFrame API'));
    };
    document.head.appendChild(tag);
  });
  return ytApiPromise;
}

export const YouTubePlayer = memo(forwardRef<PlayerHandle, YouTubePlayerProps>(function YouTubePlayer(
  {
    externalId,
    initialTimeSec = 0,
    isLive = false,
    chapters = [],
    storyboard,
    storyboardSegments,
    thumbnailTemplate,
    thumbnailDurationSec,
    onSwitchToKick,
    onTimeUpdate,
    onDuration,
    onIntentionalSkip,
    theaterToggle,
  },
  ref
) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const iframeHostRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayerInstance | null>(null);
  const seekbarRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const timeCbRef = useRef(onTimeUpdate);
  const durCbRef = useRef(onDuration);
  timeCbRef.current = onTimeUpdate;
  durCbRef.current = onDuration;

  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(100);
  const [currentTime, setCurrentTime] = useState(initialTimeSec);
  const [bufferedPct, setBufferedPct] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rate, setRate] = useState<number>(readStoredPlaybackRate);
  const rateRef = useRef(rate);
  rateRef.current = rate;
  const [speedOptions, setSpeedOptions] = useState<number[]>(DEFAULT_SPEED_OPTIONS);
  const { openMenu, setOpenMenu, menuRef } = usePlayerMenu<'speed' | 'subtitles' | 'audio-info'>();
  const [embedError, setEmbedError] = useState<number | null>(null);
  const embedErrorRef = useRef<number | null>(null);
  const lastValidTimeRef = useRef<number>(initialTimeSec);
  const { isTvMode } = useTvMode();
  const [tvErrBtnIdx, setTvErrBtnIdx] = useState(0);

  useEffect(() => {
    if (embedError !== null) {
      setTvErrBtnIdx(0);
    }
  }, [embedError]);

  const tvErrorActions = useMemo(() => {
    const list: { id: string; label: string; primary?: boolean; onSelect: () => void }[] = [];
    if (onSwitchToKick) {
      list.push({
        id: 'kick',
        label:
          lastValidTimeRef.current >= 5
            ? `Continue with Kick (${formatHMS(lastValidTimeRef.current)})`
            : 'Continue with Kick',
        primary: true,
        onSelect: onSwitchToKick,
      });
    }
    list.push({
      id: 'retry',
      label: 'Retry',
      onSelect: () => {
        embedErrorRef.current = null;
        setEmbedError(null);
        setRetryNonce((n) => n + 1);
      },
    });
    list.push({
      id: 'back',
      label: 'Back to Library',
      onSelect: () => {
        window.history.back();
      },
    });
    return list;
  }, [onSwitchToKick, embedError]);

  useTvKeyHandler(
    (action) => {
      if (action === 'left' || action === 'up') {
        setTvErrBtnIdx((i) => (i - 1 + tvErrorActions.length) % tvErrorActions.length);
        return true;
      }
      if (action === 'right' || action === 'down') {
        setTvErrBtnIdx((i) => (i + 1) % tvErrorActions.length);
        return true;
      }
      if (action === 'select') {
        tvErrorActions[tvErrBtnIdx]?.onSelect();
        return true;
      }
      if (action === 'back') {
        window.history.back();
        return true;
      }
      return true;
    },
    isTvMode && embedError !== null
  );
  const prevInitKeyRef = useRef<{ externalId: string; initialTimeSec: number }>({
    externalId: '',
    initialTimeSec: -1,
  });
  const isLiveRef = useRef(isLive);
  isLiveRef.current = isLive;
  const lastLiveRecoveryAtRef = useRef(0);
  const [catchUpRate, setCatchUpRate] = useState(0);
  const catchUpRateRef = useRef(0);
  const applyCatchUpRef = useRef<(rate: number) => void>(() => undefined);
  const liveActionsRef = useRef<{ goLive: () => void; cycleCatchUp: () => void } | null>(null);
  // Embeds open live streams at the live point even with a start time, so resuming needs a seek.
  const resumeSeekRef = useRef<{ sec: number; until: number; retryAt: number } | null>(null);
  // The embed keeps reporting the old time for a moment after a seek. Until it catches up,
  // further skips count from this target.
  const skipTargetRef = useRef<{ sec: number; until: number } | null>(null);
  const waitingForSkip = useCallback((cur: number) => {
    const target = skipTargetRef.current;
    if (!target) return false;
    if (Math.abs(cur - target.sec) < 2 || Date.now() > target.until) {
      skipTargetRef.current = null;
      return false;
    }
    return true;
  }, []);
  const liveHoldRef = useRef(YT_LIVE_HOLD_SEC);
  const measureLiveAtRef = useRef(0);
  const liveEndRef = useRef(new YouTubeLiveEnd());

  /** The end of the timeline. While live that is the point shown as live. */
  const readTimelineEnd = useCallback((p: YTPlayerInstance): number => {
    const duration = p.getDuration?.() ?? 0;
    if (!isLiveRef.current) return duration;
    const liveEnd = liveEndRef.current;
    const wasKnown = liveEnd.known;
    const end = liveEnd.read(p.playerInfo?.progressState?.seekableEnd, duration, Date.now());
    // A distance measured against the fallback means nothing for the real end.
    if (!wasKnown && liveEnd.known) liveHoldRef.current = YT_LIVE_HOLD_SEC;
    return end > 0 ? Math.max(1, end - liveHoldRef.current) : 0;
  }, []);
  const [retryNonce, setRetryNonce] = useState(0);
  const [bgTipVisible, setBgTipVisible] = useState(false);
  const playingRef = useRef(false);
  playingRef.current = playing;
  const wasPlayingBeforeHideRef = useRef(false);
  const [captionTracks, setCaptionTracks] = useState<YouTubeCaptionTrack[]>([]);
  const [selectedCaptionKey, setSelectedCaptionKey] = useState<string>(''); // '' = Off
  const selectedCaptionRef = useRef<string>('');
  const lastCaptionKeyRef = useRef<string>('');
  const hover = useTimelineHover();
  const { hoverPct } = hover;
  const {
    pointerHandlers, controlsRef, lastPointerTypeRef, showControls, showTouchOverlay,
    hideControls, touchOverlayVisible, showOverlayBar,
  } = usePlayerControls(playing, openMenu !== null || hoverPct !== null);

  useEffect(() => {
    if (playing && bgTipVisible) setBgTipVisible(false);
  }, [playing, bgTipVisible]);

  // Mobile-only one-time reactive toast when returning to a YouTube VOD paused by backgrounding
  useEffect(() => {
    let checkTimer: number | null = null;
    const onVisibilityChange = () => {
      if (!window.matchMedia?.('(pointer: coarse)').matches) return;
      if (document.hidden) {
        wasPlayingBeforeHideRef.current =
          playingRef.current || playerRef.current?.getPlayerState?.() === 1;
        if (checkTimer !== null) {
          window.clearTimeout(checkTimer);
          checkTimer = null;
        }
      } else if (wasPlayingBeforeHideRef.current) {
        wasPlayingBeforeHideRef.current = false;
        if (isYtBgTipDismissed()) return;
        checkTimer = window.setTimeout(() => {
          checkTimer = null;
          const state = playerRef.current?.getPlayerState?.();
          if (state !== 1 && !playingRef.current) {
            setBgTipVisible(true);
          }
        }, 350);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (checkTimer !== null) window.clearTimeout(checkTimer);
    };
  }, []);

  const dismissBgTip = useCallback(() => {
    dismissYtBgTipPermanently();
    setBgTipVisible(false);
  }, []);

  // Video Speed Controller listens inside the cross-origin YouTube frame.
  const focusYouTubeIframe = useCallback(() => {
    if (isTvMode || lastPointerTypeRef.current === 'touch' || window.matchMedia('(pointer: coarse)').matches) return;
    if (document.activeElement?.matches('input, textarea, select, [contenteditable]')) return;
    iframeHostRef.current?.querySelector('iframe')?.focus({ preventScroll: true });
  }, [isTvMode, lastPointerTypeRef]);

  useImperativeHandle(ref, () => ({
    seekTo(seconds: number) {
      resumeSeekRef.current = null;
      skipTargetRef.current = null;
      measureLiveAtRef.current = 0;
      playerRef.current?.seekTo(seconds, true);
      setCurrentTime(seconds);
      const isPlaying = playerRef.current?.getPlayerState?.() === 1;
      timeCbRef.current(seconds, isPlaying);
      focusYouTubeIframe();
    },
    getCurrentTime() {
      return playerRef.current?.getCurrentTime?.() ?? 0;
    },
    play() {
      playerRef.current?.playVideo?.();
    },
    pause() {
      playerRef.current?.pauseVideo?.();
    },
    getPlaybackRate() {
      return playerRef.current?.getPlaybackRate?.() ?? 1;
    },
    setPlaybackRate(nextRate: number) {
      playerRef.current?.setPlaybackRate?.(nextRate);
      setRate(nextRate);
      catchUpRateRef.current = 0;
      setCatchUpRate(0);
      writeStoredPlaybackRate(nextRate);
    },
    goLive() {
      liveActionsRef.current?.goLive();
    },
    cycleCatchUp() {
      liveActionsRef.current?.cycleCatchUp();
    },
    toggleCaptions() {
      toggleCaptions();
    },
  }));

  useEffect(() => {
    let cancelled = false;
    let pollTimer: number | null = null;
    let liveRecoveryTimer: number | null = null;
    let playerReady = false;
    embedErrorRef.current = null;
    setEmbedError(null);
    const isRetry =
      prevInitKeyRef.current.externalId === externalId &&
      prevInitKeyRef.current.initialTimeSec === initialTimeSec;
    prevInitKeyRef.current = { externalId, initialTimeSec };
    const startSec = isRetry
      ? isLiveRef.current
        ? 0
        : Math.max(0, lastValidTimeRef.current)
      : initialTimeSec;
    lastValidTimeRef.current = startSec;
    resumeSeekRef.current = null;
    skipTargetRef.current = null;
    measureLiveAtRef.current = 0;
    liveEndRef.current.reset();
    liveHoldRef.current = YT_LIVE_HOLD_SEC;
    // Until the resume seek lands, the player reports the live position. Saving that would
    // overwrite the position the viewer is trying to get back to.
    const waitingForResume = (cur: number) => {
      const pending = resumeSeekRef.current;
      if (!pending) return false;
      const now = Date.now();
      if (Math.abs(cur - pending.sec) < 15 || now > pending.until) {
        resumeSeekRef.current = null;
        return false;
      }
      if (now >= pending.retryAt) {
        pending.retryAt = now + 2000;
        playerRef.current?.seekTo(pending.sec, true);
      }
      return true;
    };

    loadYouTubeAPI()
      .then(() => {
        if (cancelled || !iframeHostRef.current || !window.YT?.Player) return;

        iframeHostRef.current.innerHTML = '';
        const mount = document.createElement('div');
        iframeHostRef.current.appendChild(mount);

        const isTv = document.documentElement.classList.contains('tv-mode');
        const isCoarsePointer = window.matchMedia?.('(pointer: coarse)').matches ?? false;
        const playerVars: Record<string, string | number> = {
          autoplay: isTv || !isCoarsePointer ? 1 : 0,
          playsinline: 1,
          enablejsapi: 1,
          rel: 0,
          modestbranding: 1,
          ...(startSec > 0 ? { start: Math.floor(startSec) } : {}),
          origin: window.location.origin,
          controls: 0,
          disablekb: isTv ? 1 : 0,
          fs: 0,
          iv_load_policy: 3,
          cc_load_policy: 0,
        };

        const player = new window.YT.Player(mount, {
          videoId: externalId,
          playerVars,
          events: {
            onReady: (e) => {
              if (cancelled) return;
              playerReady = true;
              if (isLiveRef.current && startSec > 0) {
                const now = Date.now();
                resumeSeekRef.current = { sec: startSec, until: now + RESUME_SEEK_TIMEOUT_MS, retryAt: now + 2000 };
                e.target.seekTo(startSec, true);
              } else if (isLiveRef.current) {
                measureLiveAtRef.current = Date.now() + YT_LIVE_SETTLE_MS;
              }
              const iframe = iframeHostRef.current?.querySelector('iframe');
            if (iframe) {
              iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
              iframe.setAttribute('allow', 'autoplay; encrypted-media; fullscreen; picture-in-picture');
              if (isTv) {
                iframe.setAttribute('tabindex', '-1');
              } else if (!isCoarsePointer && document.activeElement === document.body) {
                iframe.focus({ preventScroll: true });
              }
            }
            if (isTv) {
              e.target.playVideo?.();
            }
            const dur = readTimelineEnd(e.target);
            if (dur > 0) {
              setDuration(dur);
              durCbRef.current?.(dur);
            }
            if (typeof e.target.getVolume === 'function') {
              setVolume(e.target.getVolume());
            }
            if (typeof e.target.isMuted === 'function') {
              setMuted(e.target.isMuted());
            }
            const avail = e.target.getAvailablePlaybackRates?.();
            if (avail && avail.length > 0) {
              setSpeedOptions(avail);
            }
            const desiredRate = isLiveRef.current && startSec <= 0 ? Math.min(1, rateRef.current) : rateRef.current;
            if (desiredRate !== 1 && typeof e.target.setPlaybackRate === 'function') {
              e.target.setPlaybackRate(desiredRate);
              setRate(desiredRate);
            } else if (typeof e.target.getPlaybackRate === 'function') {
              setRate(e.target.getPlaybackRate() || 1);
            }
            if (initialTimeSec > 0) {
              setCurrentTime(initialTimeSec);
              timeCbRef.current(initialTimeSec, false);
            }
            if (!selectedCaptionRef.current) {
              e.target.setOption?.('captions', 'track', {});
              e.target.unloadModule?.('captions');
            }
          },
          onStateChange: (e) => {
            if (cancelled || embedErrorRef.current !== null) return;
            const isPlaying = e.data === 1;
            setPlaying(isPlaying);
            if (isPlaying && !selectedCaptionRef.current) {
              e.target.setOption?.('captions', 'track', {});
              e.target.unloadModule?.('captions');
            }
            const cur = e.target.getCurrentTime?.() ?? 0;
            // Avoid clobbering tracked progress with 0 if YouTube resets time right before an error
            if (!waitingForResume(cur) && !waitingForSkip(cur) && !(cur === 0 && lastValidTimeRef.current > 10 && !isPlaying)) {
              lastValidTimeRef.current = cur;
              setCurrentTime(cur);
              timeCbRef.current(cur, isPlaying);
            }
            const dur = readTimelineEnd(e.target);
            if (dur > 0) {
              setDuration(dur);
              durCbRef.current?.(dur);
            }
            // YouTube live DVR embeds occasionally fire a spurious ENDED (0) state on manifest
            // hiccups. Try snapping to live edge first; if still ended after 2.5s, reload once
            // (rate-limited to once per 30s so genuinely ended streams don't loop).
            if (e.data === 0 && isLiveRef.current && Date.now() - lastLiveRecoveryAtRef.current > 30_000) {
              lastLiveRecoveryAtRef.current = Date.now();
              if (dur > 0) {
                e.target.seekTo(e.target.getDuration?.() || dur, true);
              }
              e.target.playVideo?.();
              if (liveRecoveryTimer !== null) window.clearTimeout(liveRecoveryTimer);
              liveRecoveryTimer = window.setTimeout(() => {
                liveRecoveryTimer = null;
                if (cancelled) return;
                const st = playerRef.current?.getPlayerState?.();
                if (st === 0 || st === -1) {
                  setRetryNonce((n) => n + 1);
                }
              }, 2500);
            }
          },
          onApiChange: (e) => {
            if (cancelled) return;
            const list =
              parseYouTubeTracks(e.target.getOption?.('captions', 'tracklist')) ||
              [];
            if (list.length > 0) {
              setCaptionTracks(list);
            } else {
              const ccList = parseYouTubeTracks(e.target.getOption?.('cc', 'tracklist'));
              if (ccList.length > 0) setCaptionTracks(ccList);
            }
            if (!selectedCaptionRef.current) {
              e.target.setOption?.('captions', 'track', {});
            }
          },
          onError: (e) => {
            console.warn('[YouTubePlayer] embed error code:', e.data, 'origin:', window.location.origin);
            embedErrorRef.current = e.data;
            setEmbedError(e.data);
            setPlaying(false);
          },
        },
      });

      playerRef.current = player;

      pollTimer = window.setInterval(() => {
        if (!playerRef.current || embedErrorRef.current !== null) return;
        const cur = playerRef.current.getCurrentTime?.();
        const state = playerRef.current.getPlayerState?.();
        const isPlaying = state === 1;
        if (typeof cur === 'number' && !Number.isNaN(cur)) {
          if (!waitingForResume(cur) && !waitingForSkip(cur) && !(cur === 0 && lastValidTimeRef.current > 10 && !isPlaying)) {
            lastValidTimeRef.current = cur;
            if (!draggingRef.current && !isTv) {
              setCurrentTime(cur);
            }
            timeCbRef.current(cur, isPlaying);
          }
        }
        if (!isTv) {
          const frac = playerRef.current.getVideoLoadedFraction?.();
          if (typeof frac === 'number' && !Number.isNaN(frac)) {
            setBufferedPct(Math.min(100, Math.max(0, frac * 100)));
          }
          const m = playerRef.current.isMuted?.();
          if (typeof m === 'boolean') {
            setMuted(m);
          }
          const vol = playerRef.current.getVolume?.();
          if (typeof vol === 'number' && !Number.isNaN(vol)) {
            setVolume(vol);
          }
          if (playerReady) {
            const r = playerRef.current.getPlaybackRate?.();
            if (typeof r === 'number' && !Number.isNaN(r) && r > 0) {
              setRate(r);
            }
          }
        }
        if (isLiveRef.current) {
          if (state === 2) {
            measureLiveAtRef.current = 0;
          } else if (isPlaying && measureLiveAtRef.current > 0 && Date.now() >= measureLiveAtRef.current) {
            measureLiveAtRef.current = 0;
            const lag = readTimelineEnd(playerRef.current) + liveHoldRef.current - (cur ?? 0);
            liveHoldRef.current = Math.max(YT_LIVE_HOLD_SEC, lag);
          }
          const dur = readTimelineEnd(playerRef.current);
          if (Number.isFinite(dur) && dur > 0) {
            setDuration(dur);
            durCbRef.current?.(dur);
            // Stop at live, or where YouTube has nothing more to play yet.
            const behind = dur - (cur ?? 0);
            if (!resumeSeekRef.current && (playerRef.current.getPlaybackRate?.() ?? 1) > 1 &&
                (behind <= 1 || (state === 3 && behind <= LIVE_TOLERANCE_SEC * 2))) {
              applyCatchUpRef.current(1);
            }
          }
        }
      }, isTv ? 500 : 250);
    })
      .catch(() => {
        if (!cancelled) {
          embedErrorRef.current = -1;
          setEmbedError(-1);
        }
      });

    return () => {
      cancelled = true;
      if (pollTimer !== null) window.clearInterval(pollTimer);
      if (liveRecoveryTimer !== null) window.clearTimeout(liveRecoveryTimer);
      playerRef.current?.destroy?.();
      playerRef.current = null;
    };
  }, [externalId, initialTimeSec, retryNonce]);

  const togglePlay = useCallback(() => {
    const p = playerRef.current;
    if (!p) return;
    if (p.getPlayerState?.() === 1) {
      p.pauseVideo?.();
    } else {
      p.playVideo?.();
    }
  }, []);

  const toggleMute = useCallback(() => {
    const p = playerRef.current;
    if (!p) return;
    if (p.isMuted?.()) {
      p.unMute?.();
      setMuted(false);
    } else {
      p.mute?.();
      setMuted(true);
    }
  }, []);

  const refreshCaptionTracks = useCallback(() => {
    const p = playerRef.current;
    if (!p) return [];
    let parsed = parseYouTubeTracks(p.getOption?.('captions', 'tracklist'));
    if (parsed.length === 0) {
      parsed = parseYouTubeTracks(p.getOption?.('cc', 'tracklist'));
    }
    if (parsed.length > 0) {
      setCaptionTracks(parsed);
    }
    return parsed;
  }, []);

  const selectCaptionTrack = useCallback((track: YouTubeCaptionTrack | null) => {
    const p = playerRef.current;
    if (!track) {
      selectedCaptionRef.current = '';
      setSelectedCaptionKey('');
      if (p) {
        p.setOption?.('captions', 'track', {});
        p.unloadModule?.('captions');
      }
      setOpenMenu(null);
      return;
    }

    selectedCaptionRef.current = track.key;
    lastCaptionKeyRef.current = track.key;
    setSelectedCaptionKey(track.key);
    setOpenMenu(null);
    if (!p) return;

    const apply = () => {
      if (selectedCaptionRef.current !== track.key || !playerRef.current) return;
      playerRef.current.setOption?.('captions', 'track', track.raw);
    };
    p.loadModule?.('captions');
    apply();
    window.setTimeout(apply, 200);
  }, []);

  const openSubtitlesMenu = useCallback(() => {
    const next = openMenu === 'subtitles' ? null : 'subtitles';
    setOpenMenu(next);
    if (next === 'subtitles' && playerRef.current) {
      const existing = refreshCaptionTracks();
      if (existing.length === 0) {
        playerRef.current.loadModule?.('captions');
        if (!selectedCaptionRef.current) {
          playerRef.current.setOption?.('captions', 'track', {});
        }
        window.setTimeout(() => {
          refreshCaptionTracks();
          if (!selectedCaptionRef.current) {
            playerRef.current?.setOption?.('captions', 'track', {});
          }
        }, 250);
      }
    }
  }, [openMenu, refreshCaptionTracks]);

  const toggleCaptions = useCallback(() => {
    const p = playerRef.current;
    if (selectedCaptionRef.current) {
      selectCaptionTrack(null);
      return;
    }
    if (!p) return;

    const pickAndEnable = () => {
      const tracks = refreshCaptionTracks();
      if (tracks.length > 0) {
        const preferred =
          tracks.find((t) => t.key === lastCaptionKeyRef.current) ||
          tracks.find((t) => t.lang.startsWith('en')) ||
          tracks[0];
        selectCaptionTrack(preferred);
      } else {
        const fallback: YouTubeCaptionTrack = {
          key: 'en',
          label: 'English',
          lang: 'en',
          raw: { languageCode: 'en' },
        };
        selectCaptionTrack(fallback);
      }
    };

    p.loadModule?.('captions');
    const immediate = refreshCaptionTracks();
    if (immediate.length > 0) {
      pickAndEnable();
    } else {
      window.setTimeout(pickAndEnable, 200);
    }
  }, [refreshCaptionTracks, selectCaptionTrack]);

  const toggleFullscreen = useCallback(() => {
    if (!wrapperRef.current) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    } else {
      void wrapperRef.current.requestFullscreen().catch(() => undefined);
    }
  }, []);

  const seekBy = useCallback(
    (deltaSec: number) => {
      const p = playerRef.current;
      if (!p) return;
      onIntentionalSkip?.();
      resumeSeekRef.current = null;
      measureLiveAtRef.current = 0;
      const reported = p.getCurrentTime?.() ?? lastValidTimeRef.current;
      const cur = waitingForSkip(reported) && skipTargetRef.current ? skipTargetRef.current.sec : reported;
      const next = Math.min(duration > 0 ? duration : Infinity, Math.max(0, cur + deltaSec));
      p.seekTo(next, true);
      skipTargetRef.current = { sec: next, until: Date.now() + SKIP_SETTLE_TIMEOUT_MS };
      lastValidTimeRef.current = next;
      setCurrentTime(next);
      timeCbRef.current(next, p.getPlayerState?.() === 1);
    },
    [duration, onIntentionalSkip, waitingForSkip]
  );

  const { pendingSkipSec, queueSkip } = usePendingSkip(seekBy);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
      if (!playerRef.current) return;

      switch (e.key.toLowerCase()) {
        case ' ':
        case 'k':
          e.preventDefault();
          togglePlay();
          break;
        case 'arrowleft':
          e.preventDefault();
          seekBy(-5);
          break;
        case 'arrowright':
          e.preventDefault();
          seekBy(5);
          break;
        case 'j':
          e.preventDefault();
          queueSkip(-SEEK_STEP_SEC);
          break;
        case 'l':
          e.preventDefault();
          queueSkip(SEEK_STEP_SEC);
          break;
        case 'm':
          e.preventDefault();
          toggleMute();
          break;
        case 'c':
          e.preventDefault();
          toggleCaptions();
          break;
        case 'f':
          e.preventDefault();
          toggleFullscreen();
          break;
        default:
          return;
      }
      showControls();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePlay, toggleMute, toggleCaptions, toggleFullscreen, seekBy, queueSkip, showControls]);

  const seekFromClientX = useCallback(
    (clientX: number, commit: boolean) => {
      const bar = seekbarRef.current;
      const p = playerRef.current;
      if (!bar || !p || duration <= 0) return;
      const rect = bar.getBoundingClientRect();
      const pct = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      const sec = pct * duration;
      resumeSeekRef.current = null;
      skipTargetRef.current = null;
      measureLiveAtRef.current = 0;
      setCurrentTime(sec);
      p.seekTo(sec, commit);
      timeCbRef.current(sec, p.getPlayerState?.() === 1);
    },
    [duration]
  );

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (draggingRef.current) seekFromClientX(e.clientX, false);
    };
    const onUp = (e: PointerEvent) => {
      if (draggingRef.current) {
        draggingRef.current = false;
        seekFromClientX(e.clientX, true);
        focusYouTubeIframe();
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [seekFromClientX, focusYouTubeIframe]);

  const selectSpeed = (nextRate: number) => {
    playerRef.current?.setPlaybackRate?.(nextRate);
    setRate(nextRate);
    catchUpRateRef.current = 0;
    setCatchUpRate(0);
    writeStoredPlaybackRate(nextRate);
    setOpenMenu(null);
  };

  const hoverTimeSec = hoverPct !== null && duration > 0 ? hoverPct * duration : null;
  const hoverChapter = useMemo(() => {
    if (hoverTimeSec === null || chapters.length === 0) return null;
    const idx = findActiveChapterIndex(chapters, hoverTimeSec);
    return idx >= 0 ? chapters[idx] : null;
  }, [hoverTimeSec, chapters]);

  const applyCatchUp = useCallback((nextRate: number) => {
    playerRef.current?.setPlaybackRate?.(nextRate);
    setRate(nextRate);
    catchUpRateRef.current = nextRate > 1 ? nextRate : 0;
    setCatchUpRate(catchUpRateRef.current);
  }, []);
  applyCatchUpRef.current = applyCatchUp;

  const cycleCatchUp = useCallback(() => {
    applyCatchUp(nextCatchUpRate(catchUpRateRef.current || 1));
    if (playerRef.current?.getPlayerState?.() !== 1) playerRef.current?.playVideo?.();
  }, [applyCatchUp]);

  const jumpToLive = useCallback(() => {
    const p = playerRef.current;
    if (!p) return;
    const edge = p.getDuration?.() || 0;
    if (edge <= 0) return;
    if (catchUpRateRef.current > 0) applyCatchUp(1);
    resumeSeekRef.current = null;
    skipTargetRef.current = null;
    // YouTube settles at its own safe distance when asked for the newest second or anything later.
    p.seekTo(Math.max(0, edge - 2), true);
    measureLiveAtRef.current = Date.now() + YT_LIVE_SETTLE_MS;
    p.playVideo?.();
    // The fallback can be far too late, so wait for the real position instead of saving that.
    const target = readTimelineEnd(p);
    if (liveEndRef.current.known) {
      setCurrentTime(target);
      timeCbRef.current(target, true);
    }
  }, [applyCatchUp, readTimelineEnd]);
  liveActionsRef.current = { goLive: jumpToLive, cycleCatchUp };

  const behindLiveSec = isLive && duration > 0 ? Math.max(0, duration - currentTime) : 0;
  const isAtLive = isLive && behindLiveSec <= LIVE_TOLERANCE_SEC;

  const playedPct = isAtLive ? 100 : duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  return (
    <div
      ref={wrapperRef}
      {...pointerHandlers}
      onClick={() => {
        if (openMenu) setOpenMenu(null);
      }}
      className={`relative w-full h-full max-lg:portrait:h-auto max-lg:portrait:flex max-lg:portrait:flex-col bg-black select-none overflow-hidden max-lg:portrait:overflow-visible ${showOverlayBar ? '' : 'player-cursor-hidden'}`}
    >
      <div className="relative w-full h-full max-lg:portrait:h-auto max-lg:portrait:aspect-video bg-black overflow-hidden">
        <div
          ref={iframeHostRef}
          className={`w-full h-full bg-black [&>iframe]:w-full [&>iframe]:h-full ${isTvMode ? 'pointer-events-none' : ''}`}
        />

        {/* Click / Double-click surface over iframe */}
        {!isTvMode && (
        <div
          onClick={(e) => {
            e.stopPropagation();
            if (openMenu) {
              setOpenMenu(null);
              return;
            }
            if (lastPointerTypeRef.current === 'touch') {
              if (touchOverlayVisible && playing) {
                hideControls();
              } else {
                showTouchOverlay();
              }
            } else {
              togglePlay();
              showControls();
              focusYouTubeIframe();
            }
          }}
          onDoubleClick={(e) => {
            e.stopPropagation();
            if (lastPointerTypeRef.current !== 'touch') {
              toggleFullscreen();
            }
          }}
          className="absolute inset-0 z-10 cursor-pointer"
        />
        )}

        {/* Mobile one-time toast when YouTube pauses on background/screen lock */}
        {bgTipVisible && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute top-2 inset-x-2 z-30 flex items-center justify-between gap-2 rounded-lg bg-[#14161b]/95 border border-zinc-700/90 px-2.5 py-2 text-[11px] text-zinc-200 shadow-2xl backdrop-blur"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Headphones className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              <span className="leading-snug">
                {onSwitchToKick
                  ? 'YouTube embeds pause in the background. Switch to Kick for background play & Audio-only mode.'
                  : 'YouTube embeds pause when locked or in the background.'}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {onSwitchToKick && (
                <button
                  type="button"
                  onClick={() => {
                    dismissBgTip();
                    onSwitchToKick();
                  }}
                  className="px-2 py-1 rounded bg-[#53FC18]/20 hover:bg-[#53FC18]/30 text-[#53FC18] font-medium whitespace-nowrap cursor-pointer transition-colors"
                >
                  Switch to Kick
                </button>
              )}
              <button
                type="button"
                onClick={dismissBgTip}
                aria-label="Dismiss tip"
                className="p-1 rounded hover:bg-white/10 text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Friendly overlay when YouTube live VOD goes private or embed errors */}
        {embedError !== null && isTvMode && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="YouTube playback unavailable"
            onClick={(e) => e.stopPropagation()}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-6"
          >
            <div className="w-full max-w-lg rounded-2xl bg-[#12151c] border border-zinc-700/80 shadow-2xl p-6 text-center space-y-4">
              <div className="w-14 h-14 mx-auto rounded-full bg-zinc-800/90 border border-zinc-700/80 text-zinc-200 flex items-center justify-center shadow-lg">
                <Lock className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-lg font-semibold text-white">
                  {embedError === 100 || embedError === 101 || embedError === 150 || embedError === 5
                    ? 'This YouTube VOD is unavailable'
                    : `YouTube playback unavailable (error ${embedError})`}
                </h3>
                <p className="text-sm leading-relaxed text-zinc-400">
                  Live YouTube VODs are often privated after the stream ends, or blocked from embedding.
                  {onSwitchToKick ? ' You can continue watching on the Kick mirror below.' : ''}
                </p>
              </div>
              <div className="pt-2 flex flex-col gap-2.5">
                {tvErrorActions.map((act, idx) => {
                  const focused = idx === tvErrBtnIdx;
                  return (
                    <button
                      key={act.id}
                      type="button"
                      onClick={act.onSelect}
                      className={`w-full py-3 px-4 rounded-xl font-semibold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer ${
                        focused
                          ? act.primary
                            ? 'bg-[#53FC18] text-black ring-4 ring-white/80 scale-[1.02] shadow-xl'
                            : 'bg-sky-500 text-white ring-2 ring-sky-200 scale-[1.02] shadow-xl'
                          : act.primary
                            ? 'bg-[#53FC18]/20 text-[#53FC18] border border-[#53FC18]/40'
                            : 'bg-zinc-800/90 text-zinc-200 border border-zinc-700/70'
                      }`}
                    >
                      {act.id === 'kick' && <KickLogo className="w-4 h-4 shrink-0" />}
                      {act.id === 'retry' && <RotateCcw className="w-4 h-4 shrink-0" />}
                      <span>{act.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {embedError !== null && !isTvMode && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-zinc-950/95 px-5 py-4 text-center"
          >
            <div className="max-w-md flex flex-col items-center gap-2.5">
              <div className="w-11 h-11 rounded-full bg-zinc-800/90 border border-zinc-700/80 text-zinc-300 flex items-center justify-center shadow-lg">
                <Lock className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm sm:text-base font-semibold text-white">
                  {embedError === 100 || embedError === 101 || embedError === 150 || embedError === 5
                    ? 'This YouTube VOD is private or unavailable'
                    : `YouTube playback unavailable (error ${embedError})`}
                </h3>
                <p className="text-xs leading-relaxed text-zinc-400">
                  Live YouTube VODs are usually privated after the stream ends. Once the archive is
                  uploaded to <span className="text-zinc-200 font-medium">@OmniBased</span>, it will
                  appear here automatically.
                </p>
              </div>
              <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                {onSwitchToKick && (
                  <button
                    type="button"
                    onClick={onSwitchToKick}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#53FC18] hover:bg-[#49e214] text-black font-semibold text-xs px-3.5 py-2 shadow-lg cursor-pointer transition-colors"
                  >
                    <KickLogo className="w-3.5 h-3.5" />
                    {lastValidTimeRef.current >= 5
                      ? `Continue with Kick player (${formatHMS(lastValidTimeRef.current)})`
                      : 'Continue with Kick player'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    embedErrorRef.current = null;
                    setEmbedError(null);
                    setRetryNonce((n) => n + 1);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-200 text-xs font-medium px-3 py-2 cursor-pointer transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Retry
                </button>
                <a
                  href={`https://youtu.be/${encodeURIComponent(externalId)}${
                    lastValidTimeRef.current >= 5 ? `?t=${Math.floor(lastValidTimeRef.current)}` : ''
                  }`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-400 hover:text-zinc-200 text-xs px-2.5 py-2 transition-colors"
                >
                  YouTube
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          </div>
        )}

        {/* Mobile / Touch 3-button overlay (-10s, Play/Pause, +10s) */}
        {!isTvMode && embedError === null && (touchOverlayVisible || !playing) && (
          <div
            data-tv-hide
            onClick={(e) => {
              e.stopPropagation();
              if (touchOverlayVisible && playing) {
                hideControls();
              }
            }}
            className={`absolute inset-0 z-15 flex items-center justify-center transition-opacity ${
              touchOverlayVisible
                ? 'bg-black/35'
                : 'pointer-events-none bg-transparent'
            }`}
          >
            <div
              className={`${
                touchOverlayVisible ? 'flex' : 'flex lg:hidden'
              } items-center gap-6 sm:gap-8 pointer-events-auto`}
            >
              <div className="relative flex items-center">
                {pendingSkipSec < 0 && (
                  <span className="pointer-events-none absolute right-full mr-2.5 px-2 py-0.5 rounded-full bg-black/80 border border-white/20 text-white text-xs font-semibold tabular-nums whitespace-nowrap shadow-lg">
                    {formatSkipDelta(pendingSkipSec)}
                  </span>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    queueSkip(-SEEK_STEP_SEC);
                    showTouchOverlay();
                  }}
                  aria-label={`Back ${SEEK_STEP_SEC} seconds`}
                  className="w-11 h-11 rounded-full bg-black/60 hover:bg-black/80 active:scale-95 border border-white/20 text-white flex items-center justify-center shadow-xl backdrop-blur-sm transition-transform cursor-pointer"
                >
                  <SeekBack10Icon className="w-6 h-6" />
                </button>
              </div>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  togglePlay();
                  if (lastPointerTypeRef.current === 'touch') {
                    showTouchOverlay();
                  }
                }}
                aria-label={playing ? 'Pause video' : 'Play video'}
                className="w-14 h-14 rounded-full bg-black/65 hover:bg-black/80 active:scale-95 border border-[#E85B60]/70 text-[#E85B60] flex items-center justify-center shadow-2xl backdrop-blur-sm transition-transform cursor-pointer"
              >
                {playing ? (
                  <Pause className="w-6 h-6 fill-current" />
                ) : (
                  <Play className="w-6 h-6 ml-0.5 fill-current" />
                )}
              </button>

              <div className="relative flex items-center">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    queueSkip(SEEK_STEP_SEC);
                    showTouchOverlay();
                  }}
                  aria-label={`Forward ${SEEK_STEP_SEC} seconds`}
                  className="w-11 h-11 rounded-full bg-black/60 hover:bg-black/80 active:scale-95 border border-white/20 text-white flex items-center justify-center shadow-xl backdrop-blur-sm transition-transform cursor-pointer"
                >
                  <SeekForward10Icon className="w-6 h-6" />
                </button>
                {pendingSkipSec > 0 && (
                  <span className="pointer-events-none absolute left-full ml-2.5 px-2 py-0.5 rounded-full bg-black/80 border border-white/20 text-white text-xs font-semibold tabular-nums whitespace-nowrap shadow-lg">
                    {formatSkipDelta(pendingSkipSec)}
                  </span>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Custom Controls Overlay (sits below video on mobile portrait; omitted on TV) */}
      {!isTvMode && (
      <div
        ref={controlsRef}
        onClick={(e) => {
          e.stopPropagation();
          if (e.detail > 0) focusYouTubeIframe();
        }}
        className={`activity-overlay absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/95 via-black/65 to-transparent px-3.5 pb-3 pt-10 transition-opacity duration-200 max-lg:portrait:static max-lg:portrait:bg-none max-lg:portrait:bg-[#0d0e11] max-lg:portrait:border-t max-lg:portrait:border-zinc-800/80 max-lg:portrait:px-3 max-lg:portrait:pt-0.5 max-lg:portrait:pb-1.5 max-lg:portrait:opacity-100 max-lg:portrait:pointer-events-auto ${
          showOverlayBar ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
        data-tv-hide
      >
            <div className="relative player-timeline" onPointerLeave={hover.clear}>
              {/* Floating Thumbnail + Chapter + Timestamp Tooltip */}
              {hoverPct !== null && hoverTimeSec !== null && (
                <SeekbarTooltip
                  hoverPct={hoverPct}
                  hoverTimeSec={hoverTimeSec}
                  duration={duration}
                  hoverChapter={hoverChapter}
                  storyboard={storyboard}
                  storyboardSegments={storyboardSegments}
                  thumbnailTemplate={thumbnailTemplate}
                  thumbnailDurationSec={thumbnailDurationSec}
                >
                  <ActivityPreview hover={hover} />
                </SeekbarTooltip>
              )}

              <ActivityControl hover={hover} visible={!playing || touchOverlayVisible} />
              {/* Interactive Chapter-Segmented Seekbar */}
              <div
                ref={seekbarRef}
                onPointerMove={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  if (rect.width > 0) {
                    hover.show((e.clientX - rect.left) / rect.width);
                  }
                }}
                onPointerDown={(e) => {
                  if (e.pointerType === 'touch') {
                    const rect = e.currentTarget.getBoundingClientRect();
                    if (rect.width > 0) hover.show((e.clientX - rect.left) / rect.width);
                  }
                  draggingRef.current = true;
                  seekFromClientX(e.clientX, false);
                }}
                className="relative py-2.5 mb-1 max-lg:portrait:py-1.5 max-lg:portrait:mb-0.5 cursor-pointer touch-none group/bar"
              >
                {/* Track Background */}
                <div className="relative h-1 group-hover/bar:h-1.5 bg-white/25 rounded-full transition-all overflow-hidden">
                  {/* Buffered fill */}
                  <div
                    className="absolute inset-y-0 left-0 bg-white/35"
                    style={{ width: `${bufferedPct}%` }}
                  />
                  {/* Hover preview fill */}
                  {hoverPct !== null && (
                    <div
                      className="absolute inset-y-0 left-0 bg-white/30"
                      style={{ width: `${hoverPct * 100}%` }}
                    />
                  )}
                  {/* Played fill */}
                  <div
                    className="absolute inset-y-0 left-0 bg-[#E85B60]"
                    style={{ width: `${playedPct}%` }}
                  />
                  {/* Chapter divider gaps */}
                  {duration > 0 &&
                    chapters.map((ch) => {
                      if (ch.startSec <= 0) return null;
                      const pct = Math.min(100, (ch.startSec / duration) * 100);
                      return (
                        <span
                          key={ch.id}
                          style={{ left: `${pct}%` }}
                          className="pointer-events-none absolute inset-y-0 w-[2px] -translate-x-1/2 bg-black/90"
                        />
                      );
                    })}
                </div>

                {/* Scrubber thumb */}
                <div
                  style={{ left: `${playedPct}%` }}
                  className="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-[#E85B60] shadow-[0_0_8px_rgba(232,91,96,0.5)] scale-0 max-lg:portrait:scale-100 group-hover/bar:scale-100 transition-transform"
                />
              </div>
            </div>

            {/* Bottom Controls Row */}
            <div className="player-controls flex items-center justify-between text-xs text-zinc-200">
              <div className="flex items-center gap-3">
                <ActivitySettings />
                <button
                  type="button"
                  onClick={togglePlay}
                  className="transport-button cursor-pointer"
                  title="Play/Pause (Space)"
                >
                  {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                </button>

                <button
                  type="button"
                  onClick={() => queueSkip(-SEEK_STEP_SEC)}
                  className="hidden lg:inline-flex items-center justify-center transport-button cursor-pointer"
                  title={`Back ${SEEK_STEP_SEC}s (J)`}
                  aria-label={`Back ${SEEK_STEP_SEC} seconds`}
                >
                  <SeekBack10Icon className="w-[18px] h-[18px]" />
                </button>

                <button
                  type="button"
                  onClick={() => queueSkip(SEEK_STEP_SEC)}
                  className="hidden lg:inline-flex items-center justify-center transport-button cursor-pointer"
                  title={`Forward ${SEEK_STEP_SEC}s (L)`}
                  aria-label={`Forward ${SEEK_STEP_SEC} seconds`}
                >
                  <SeekForward10Icon className="w-[18px] h-[18px]" />
                </button>

                {pendingSkipSec !== 0 && (
                  <span className="hidden lg:inline-flex items-center px-1.5 py-0.5 rounded bg-white/15 text-white text-[11px] font-semibold tabular-nums">
                    {formatSkipDelta(pendingSkipSec)}
                  </span>
                )}

                <div className="flex items-center gap-1.5 group/vol">
                  <button
                    type="button"
                    onClick={toggleMute}
                    className="transport-button cursor-pointer"
                    title="Mute (M)"
                  >
                    {muted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={muted ? 0 : volume}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setVolume(val);
                      if (playerRef.current) {
                        playerRef.current.setVolume?.(val);
                        if (val === 0) {
                          playerRef.current.mute?.();
                          setMuted(true);
                        } else {
                          playerRef.current.unMute?.();
                          setMuted(false);
                        }
                      }
                    }}
                    className="w-16 accent-[#E85B60] h-1 cursor-pointer hidden sm:block"
                  />
                </div>

                {isLive ? (
                  <LiveControls
                    atLive={isAtLive}
                    behindSec={behindLiveSec}
                    catchUpRate={catchUpRate}
                    onGoLive={jumpToLive}
                    onCatchUp={cycleCatchUp}
                  />
                ) : (
                  <span className="player-time whitespace-nowrap font-mono text-[11px] text-zinc-300">
                    <span>{formatHMS(currentTime)} /</span> <span>{formatHMS(duration)}</span>
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5 sm:gap-2 relative">
                {/* Passive Audio-only info button (explains YouTube background-play limitation) */}
                <div ref={openMenu === 'audio-info' ? menuRef : null} className="relative">
                  <button
                    type="button"
                    onClick={() => setOpenMenu((m) => (m === 'audio-info' ? null : 'audio-info'))}
                    className={`inline-flex items-center justify-center p-1.5 rounded cursor-pointer transition-colors ${
                      openMenu === 'audio-info'
                        ? 'bg-white/20 text-zinc-200'
                        : 'bg-white/5 hover:bg-white/15 text-zinc-500 hover:text-zinc-300'
                    }`}
                    title="Audio-only mode unavailable on YouTube embeds"
                    aria-label="Audio-only playback info"
                  >
                    <Headphones className="w-3.5 h-3.5" />
                  </button>

                  {openMenu === 'audio-info' && (
                    <div className="absolute right-0 bottom-9 z-40 w-56 rounded-lg bg-[#14161b]/95 border border-zinc-700/90 p-2.5 shadow-2xl backdrop-blur text-left">
                      <div className="text-[10px] uppercase tracking-wider text-zinc-500 font-semibold pb-1 mb-1.5 border-b border-zinc-800">
                        Audio-only unavailable
                      </div>
                      <p className="text-[11px] leading-relaxed text-zinc-300">
                        {onSwitchToKick
                          ? "Audio-only mode isn't supported on YouTube embeds. Switch to the Kick player for background play & Audio-only mode."
                          : "Audio-only mode isn't supported on YouTube embeds."}
                      </p>
                      {onSwitchToKick && (
                        <button
                          type="button"
                          onClick={() => {
                            setOpenMenu(null);
                            onSwitchToKick();
                          }}
                          className="mt-2 w-full px-2.5 py-1.5 rounded bg-[#53FC18]/20 hover:bg-[#53FC18]/30 text-[#53FC18] text-xs font-medium cursor-pointer transition-colors"
                        >
                          Switch to Kick
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Captions / Subtitles Dropdown */}
                <div ref={openMenu === 'subtitles' ? menuRef : null} className="relative">
                  <button
                    type="button"
                    onClick={openSubtitlesMenu}
                    className={`inline-flex items-center justify-center p-1.5 rounded cursor-pointer transition-colors relative ${
                      openMenu === 'subtitles' || selectedCaptionKey !== ''
                        ? 'bg-white/20 text-white'
                        : 'bg-white/10 hover:bg-white/20 text-zinc-400 hover:text-zinc-200'
                    }`}
                    title={selectedCaptionKey ? 'Subtitles on (C to toggle)' : 'Subtitles off (C to toggle)'}
                  >
                    <Subtitles className="w-4 h-4" />
                    {selectedCaptionKey !== '' && (
                      <span className="absolute bottom-0.5 inset-x-1.5 h-[2px] rounded-full bg-[#E85B60]" />
                    )}
                  </button>

                  {openMenu === 'subtitles' && (
                    <div className="absolute right-0 bottom-9 z-40 w-44 max-h-60 overflow-y-auto rounded-lg bg-[#14161b]/95 border border-zinc-700/90 py-1 shadow-2xl backdrop-blur">
                      <div className="px-2.5 py-1 text-[10px] uppercase tracking-wider text-zinc-500 font-semibold border-b border-zinc-800">
                        Subtitles
                      </div>
                      <button
                        type="button"
                        onClick={() => selectCaptionTrack(null)}
                        className="w-full px-2.5 py-1.5 text-left text-xs hover:bg-white/10 flex items-center justify-between text-zinc-200 cursor-pointer"
                      >
                        <span>Off</span>
                        {selectedCaptionKey === '' && <Check className="w-3.5 h-3.5 text-[#E85B60]" />}
                      </button>
                      {(captionTracks.length > 0 ? captionTracks : FALLBACK_YOUTUBE_TRACKS).map((tr) => (
                        <button
                          key={tr.key}
                          type="button"
                          onClick={() => selectCaptionTrack(tr)}
                          className="w-full px-2.5 py-1.5 text-left text-xs hover:bg-white/10 flex items-center justify-between gap-2 text-zinc-200 cursor-pointer"
                        >
                          <span className="truncate">{tr.label}</span>
                          {selectedCaptionKey === tr.key && (
                            <Check className="w-3.5 h-3.5 text-[#E85B60] shrink-0" />
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Playback Speed Dropdown */}
                <div ref={openMenu === 'speed' ? menuRef : null} className="relative">
                  <button
                    type="button"
                    onClick={() => setOpenMenu((m) => (m === 'speed' ? null : 'speed'))}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-mono cursor-pointer transition-colors ${
                      openMenu === 'speed' ? 'bg-white/25 text-white' : 'bg-white/10 hover:bg-white/20 text-zinc-200'
                    }`}
                    aria-label={`Playback speed ${rate}x`} title="Playback speed"
                  >
                    <Gauge className="w-3.5 h-3.5" />
                    {rate}x
                  </button>

                  {openMenu === 'speed' && (
                    <div className="absolute right-0 bottom-9 z-40 w-32 rounded-lg bg-[#14161b]/95 border border-zinc-700/90 py-1 shadow-2xl backdrop-blur">
                      <div className="px-2.5 py-1 text-[10px] uppercase tracking-wider text-zinc-500 font-semibold border-b border-zinc-800">
                        Speed
                      </div>
                      {speedOptions.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => selectSpeed(opt)}
                          className="w-full px-2.5 py-1.5 text-left text-xs hover:bg-white/10 flex items-center justify-between text-zinc-200 cursor-pointer"
                        >
                          <span>{opt === 1 ? '1x (Normal)' : `${opt}x`}</span>
                          {rate === opt && <Check className="w-3.5 h-3.5 text-[#E85B60]" />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {theaterToggle}
                <button
                  type="button"
                  onClick={toggleFullscreen}
                  className="p-1 hover:text-white cursor-pointer"
                  title="Fullscreen (F)"
                >
                  <Maximize className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
      )}
    </div>
  );
}));
