import { usePlayerControls } from './usePlayerControls';
import { usePlayerMenu } from './usePlayerMenu';
import { useTimelineHover } from './ChatActivity';
import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  Headphones,
  Lock,
  RotateCcw,
  X,
} from 'lucide-react';
import type { Chapter, KickStoryboardSpec, StoryboardSpec } from '../../api/client';
import { formatHMS } from '../../lib/format';
import { useTvKeyHandler, useTvMode } from '../../context/TvModeContext';
import { tvFocus, tvRest } from '../tv/tvStyles';
import { KickLogo } from '../BrandLogos';
import { Icon } from '../Icon';
import { LIVE_TOLERANCE_SEC, timelinePosition, YouTubeLiveEnd } from '../../lib/livePlayback';
import { LiveControls } from './LiveControls';
import { PlayerNotice } from './PlayerNotice';
import { PlayerPanel } from './PlayerPanel';
import { PlayerLoading } from './PlayerScreens';
import { PlayerSeekbar } from './PlayerSeekbar';
import { PlayerTransport } from './PlayerTransport';
import type { StoryboardSegment } from './thumbnailSprites';
import { PlayerSettings, SPEED_OPTIONS, speedSetting, type PlayerSetting } from './PlayerSettings';
import { TouchControls } from './TouchControls';
import type { PlayerHandle, PlayerProps } from './types';
import { QualityGuide, TopBarButtons, youTubeQualityName, youTubeQualitySetting } from './YouTubeQuality';
import { readYouTubeControls, storeYouTubeControls, type YouTubeControls } from './youTubeControls';
import { usePlaybackSpeed } from './usePlaybackSpeed';
import { usePlayerShortcuts } from './usePlayerShortcuts';
import { usePendingSkip } from './usePendingSkip';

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
            onPlaybackQualityChange?: (e: { data: string; target: YTPlayerInstance }) => void;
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
  posterUrl?: string;
  onSwitchToKick?: () => void;
}

interface YouTubeCaptionTrack {
  key: string;
  label: string;
  lang: string;
  raw: Record<string, unknown>;
}

// Playback always trails the end of the broadcast. How far depends on
// the streamer's latency setting, so it is measured whenever YouTube has put the viewer at live.
const YT_LIVE_HOLD_SEC = 10;
const YT_LIVE_SETTLE_MS = 4000;
const RESUME_SEEK_TIMEOUT_MS = 10_000;
const SKIP_SETTLE_TIMEOUT_MS = 2000;
// A jump to a chapter is often far outside the buffer, so YouTube needs longer to get there.
const JUMP_SETTLE_TIMEOUT_MS = 5000;
// The loading screen goes even if nothing plays by then, because YouTube may be waiting for a click or showing a message.
const LOADING_LIMIT_MS = 12_000;
const LOADING_LIMIT_READY_MS = 2500;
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
    posterUrl,
    onSwitchToKick,
    onTimeUpdate,
    onDuration,
    onIntentionalSkip,
    theaterToggle,
    range,
    hideTimeline = false,
    shortcutsDisabled = false,
    topBar,
    onUnavailable,
  },
  ref
) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const iframeHostRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayerInstance | null>(null);
  const draggingRef = useRef(false);
  const timeCbRef = useRef(onTimeUpdate);
  const durCbRef = useRef(onDuration);
  timeCbRef.current = onTimeUpdate;
  durCbRef.current = onDuration;
  const unavailableCbRef = useRef(onUnavailable);
  unavailableCbRef.current = onUnavailable;
  const rangeStart = range?.start ?? 0;

  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [loading, setLoading] = useState(true);
  // YouTube also stops playing for a moment after every seek.
  const paused = !playing && !buffering;
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(100);
  const [currentTime, setCurrentTime] = useState(initialTimeSec);
  const [bufferedPct, setBufferedPct] = useState(0);
  const [duration, setDuration] = useState(0);
  const setMediaRate = useCallback((nextRate: number) => {
    playerRef.current?.setPlaybackRate?.(nextRate);
  }, []);
  const resume = useCallback(() => {
    if (playerRef.current?.getPlayerState?.() !== 1) playerRef.current?.playVideo?.();
  }, []);
  const {
    rate, setRate, rateRef, catchUpRate, chooseSpeed, applyCatchUp, stopCatchUp, cycleCatchUp,
  } = usePlaybackSpeed(setMediaRate, resume);
  const [speedOptions, setSpeedOptions] = useState<number[]>(SPEED_OPTIONS);
  const { openMenu, setOpenMenu, menuRef } = usePlayerMenu<string>();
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
  const [quality, setQuality] = useState('');
  const [controls, setControls] = useState<YouTubeControls>(() => (topBar ? readYouTubeControls() : 'ours'));
  /** YouTube's own controls are shown instead of ours. */
  const youTubeControls = !isTvMode && controls !== 'ours';
  const pickingQuality = youTubeControls && controls === 'picking';
  // YouTube only shows or hides its controls when the player is created, so what it was doing carries over.
  const carryOverRef = useRef<{ sec: number; play: boolean; muted: boolean; volume: number } | null>(null);
  const [bgTipVisible, setBgTipVisible] = useState(false);
  const playingRef = useRef(false);
  playingRef.current = playing;
  const wasPlayingBeforeHideRef = useRef(false);
  const [captionTracks, setCaptionTracks] = useState<YouTubeCaptionTrack[]>([]);
  const [selectedCaptionKey, setSelectedCaptionKey] = useState<string>(''); // '' = Off
  const selectedCaptionRef = useRef<string>('');
  const selectedCaptionTrackRef = useRef<YouTubeCaptionTrack | null>(null);
  const lastCaptionKeyRef = useRef<string>('');
  const hover = useTimelineHover();
  const { hoverPct } = hover;
  const {
    pointerHandlers, controlsRef, lastPointerTypeRef, showControls, showTouchOverlay,
    hideControls, hideOnTouchPlay, justPausedRef, touchOverlayVisible, showOverlayBar,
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
      // YouTube reports the old position until the jump lands, which would bring the last chapter back.
      skipTargetRef.current = playerRef.current ? { sec: seconds, until: Date.now() + JUMP_SETTLE_TIMEOUT_MS } : null;
      lastValidTimeRef.current = seconds;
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
      chooseSpeed(nextRate);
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
    setLoading(true);
    setBuffering(false);
    let loadingTimer = window.setTimeout(() => setLoading(false), LOADING_LIMIT_MS);
    embedErrorRef.current = null;
    setEmbedError(null);
    const isRetry =
      prevInitKeyRef.current.externalId === externalId &&
      prevInitKeyRef.current.initialTimeSec === initialTimeSec;
    prevInitKeyRef.current = { externalId, initialTimeSec };
    const carried = carryOverRef.current;
    carryOverRef.current = null;
    if (carried) setPlaying(false);
    setQuality('');
    let captionsRestored = false;
    const startSec = carried
      ? carried.sec
      : isRetry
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
          autoplay: (carried ? carried.play : isTv || !isCoarsePointer) ? 1 : 0,
          playsinline: 1,
          enablejsapi: 1,
          rel: 0,
          modestbranding: 1,
          ...(startSec > 0 ? { start: Math.floor(startSec) } : {}),
          origin: window.location.origin,
          controls: youTubeControls ? 1 : 0,
          disablekb: isTv ? 1 : 0,
          fs: youTubeControls ? 1 : 0,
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
              window.clearTimeout(loadingTimer);
              // Nothing starts by itself on a touch screen.
              loadingTimer = window.setTimeout(() => setLoading(false), isCoarsePointer && !isTv ? 0 : LOADING_LIMIT_READY_MS);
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
            if (carried) {
              e.target.setVolume?.(carried.volume);
              if (carried.muted) e.target.mute?.();
              else e.target.unMute?.();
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
            const shownSec = carried ? startSec : initialTimeSec;
            if (shownSec > 0) {
              setCurrentTime(shownSec);
              timeCbRef.current(shownSec, false);
            }
            if (!selectedCaptionRef.current) {
              e.target.setOption?.('captions', 'track', {});
              // With YouTube's controls, its CC button takes over from here.
              if (!youTubeControls) e.target.unloadModule?.('captions');
            } else {
              e.target.loadModule?.('captions');
            }
          },
          onStateChange: (e) => {
            if (cancelled || embedErrorRef.current !== null) return;
            const isPlaying = e.data === 1;
            setPlaying(isPlaying);
            setBuffering(e.data === 3);
            if (e.data !== -1 && e.data !== 3) setLoading(false);
            if (isPlaying && !selectedCaptionRef.current && !youTubeControls) {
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
          onPlaybackQualityChange: (e) => {
            if (!cancelled) setQuality(youTubeQualityName(e.data));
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
              if (!youTubeControls) e.target.setOption?.('captions', 'track', {});
            } else if (!captionsRestored && selectedCaptionTrackRef.current) {
              // A new player starts without the subtitles chosen in the one before.
              captionsRestored = true;
              e.target.setOption?.('captions', 'track', selectedCaptionTrackRef.current.raw);
            }
          },
          onError: (e) => {
            console.warn('[YouTubePlayer] embed error code:', e.data, 'origin:', window.location.origin);
            embedErrorRef.current = e.data;
            setEmbedError(e.data);
            setPlaying(false);
            unavailableCbRef.current?.();
          },
        },
      });

      playerRef.current = player;

      pollTimer = window.setInterval(() => {
        if (!playerRef.current || embedErrorRef.current !== null) return;
        const cur = playerRef.current.getCurrentTime?.();
        const state = playerRef.current.getPlayerState?.();
        const isPlaying = state === 1;
        if (isPlaying) setLoading(false);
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
              applyCatchUp(1);
            }
          }
        }
      }, isTv ? 500 : 250);
    })
      .catch(() => {
        if (!cancelled) {
          embedErrorRef.current = -1;
          setEmbedError(-1);
          unavailableCbRef.current?.();
        }
      });

    return () => {
      cancelled = true;
      window.clearTimeout(loadingTimer);
      if (pollTimer !== null) window.clearInterval(pollTimer);
      if (liveRecoveryTimer !== null) window.clearTimeout(liveRecoveryTimer);
      playerRef.current?.destroy?.();
      playerRef.current = null;
    };
  }, [externalId, initialTimeSec, retryNonce, youTubeControls, applyCatchUp, rateRef, setRate]);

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
      selectedCaptionTrackRef.current = null;
      setSelectedCaptionKey('');
      if (p) {
        p.setOption?.('captions', 'track', {});
        p.unloadModule?.('captions');
      }
      setOpenMenu(null);
      return;
    }

    selectedCaptionRef.current = track.key;
    selectedCaptionTrackRef.current = track;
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

  const loadSubtitleTracks = useCallback(() => {
    if (!playerRef.current) return;
    const existing = refreshCaptionTracks();
    if (existing.length > 0) return;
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
  }, [refreshCaptionTracks]);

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
      const next = Math.min(range?.end ?? (duration > 0 ? duration : Infinity), Math.max(rangeStart, cur + deltaSec));
      p.seekTo(next, true);
      skipTargetRef.current = { sec: next, until: Date.now() + SKIP_SETTLE_TIMEOUT_MS };
      lastValidTimeRef.current = next;
      setCurrentTime(next);
      timeCbRef.current(next, p.getPlayerState?.() === 1);
    },
    [duration, range, rangeStart, onIntentionalSkip, waitingForSkip]
  );

  const { pendingSkipSec, queueSkip } = usePendingSkip(seekBy);

  const isReady = useCallback(() => !shortcutsDisabled && playerRef.current !== null, [shortcutsDisabled]);
  usePlayerShortcuts({
    isReady, togglePlay, toggleMute, toggleCaptions, toggleFullscreen, seekBy, queueSkip, showControls,
  });

  const scrub = useCallback((sec: number, commit: boolean) => {
    const p = playerRef.current;
    if (!p) return;
    resumeSeekRef.current = null;
    skipTargetRef.current = null;
    measureLiveAtRef.current = 0;
    setCurrentTime(sec);
    p.seekTo(sec, commit);
    timeCbRef.current(sec, p.getPlayerState?.() === 1);
  }, []);
  const scrubTo = useCallback((sec: number) => scrub(rangeStart + sec, false), [scrub, rangeStart]);
  const endScrub = useCallback((sec: number | null) => {
    if (sec !== null) scrub(rangeStart + sec, true);
    focusYouTubeIframe();
  }, [scrub, rangeStart, focusYouTubeIframe]);

  const changeVolume = (val: number) => {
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
  };

  const selectSpeed = (nextRate: number) => {
    chooseSpeed(nextRate);
    setOpenMenu(null);
  };

  const jumpToLive = useCallback(() => {
    const p = playerRef.current;
    if (!p) return;
    const edge = p.getDuration?.() || 0;
    if (edge <= 0) return;
    stopCatchUp();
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
  }, [stopCatchUp, readTimelineEnd]);
  liveActionsRef.current = { goLive: jumpToLive, cycleCatchUp };

  const shownDuration = range ? Math.max(0, range.end - range.start) : duration;
  const { behindLiveSec, isAtLive, playedPct } = timelinePosition(
    isLive,
    Math.max(0, currentTime - rangeStart),
    shownDuration
  );
  const switchControls = (next: YouTubeControls) => {
    setOpenMenu(null);
    storeYouTubeControls(next);
    setControls(next);
    // The way back is in the page's top bar, which full screen covers.
    if (next === 'youtube' && document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    // YouTube's controls are already there after picking a quality, so keeping them loads nothing.
    if (next !== 'ours' && youTubeControls) return;
    const p = playerRef.current;
    carryOverRef.current = {
      sec: isLive && isAtLive ? 0 : lastValidTimeRef.current,
      // YouTube's settings only appear once the video has started.
      play: next === 'picking' || p?.getPlayerState?.() === 1 || p?.getPlayerState?.() === 3,
      muted: p?.isMuted?.() ?? muted,
      volume: p?.getVolume?.() ?? volume,
    };
  };
  const captionOptions = captionTracks.length > 0 ? captionTracks : FALLBACK_YOUTUBE_TRACKS;
  const settings: PlayerSetting[] = [
    speedSetting(rate, speedOptions, selectSpeed),
    {
      id: 'subtitles',
      icon: 'subtitles',
      label: 'Subtitles',
      value: selectedCaptionKey ? captionOptions.find((track) => track.key === selectedCaptionKey)?.label ?? 'On' : 'Off',
      active: selectedCaptionKey !== '',
      onOpen: loadSubtitleTracks,
      options: [
        { key: 'off', label: 'Off', selected: selectedCaptionKey === '', onSelect: () => selectCaptionTrack(null) },
        ...captionOptions.map((track) => ({
          key: track.key,
          label: track.label,
          selected: selectedCaptionKey === track.key,
          onSelect: () => selectCaptionTrack(track),
        })),
      ],
    },
    youTubeQualitySetting(quality, switchControls, Boolean(topBar)),
    {
      id: 'audio-info',
      icon: 'audio',
      label: 'Audio only',
      value: onSwitchToKick ? 'On Kick' : 'Not on YouTube',
      panel: (
        <div className="player-menu-note">
          <p>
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
            >
              <KickLogo className="w-4 h-4" />
              Switch to Kick
            </button>
          )}
        </div>
      ),
    },
  ];
  return (
    <div
      ref={wrapperRef}
      {...pointerHandlers}
      onClick={() => {
        if (openMenu) setOpenMenu(null);
      }}
      className={`relative w-full h-full max-lg:portrait:h-auto max-lg:portrait:flex max-lg:portrait:flex-col bg-black max-lg:portrait:bg-transparent select-none overflow-hidden max-lg:portrait:overflow-visible ${showOverlayBar || youTubeControls ? '' : 'player-cursor-hidden'} ${pickingQuality ? 'flex flex-col' : ''}`}
    >
      <div className={`relative w-full ${pickingQuality ? 'flex-1 min-h-0 max-lg:portrait:flex-none' : 'h-full'} max-lg:portrait:h-auto max-lg:portrait:aspect-video bg-black overflow-hidden`}>
        <div
          ref={iframeHostRef}
          className={`w-full h-full bg-black [&>iframe]:w-full [&>iframe]:h-full ${isTvMode ? 'pointer-events-none' : ''}`}
        />

        {/* Click / Double-click surface over iframe */}
        {!isTvMode && !youTubeControls && (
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
            className="absolute top-2 inset-x-2 z-30 flex items-center justify-between gap-2 rounded-lg night bg-raised/95 border border-zinc-700/90 px-2.5 py-2 text-[11px] text-zinc-200 shadow-2xl backdrop-blur"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Headphones className="w-3.5 h-3.5 night text-zinc-400 shrink-0" />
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
                className="p-1 rounded hover:bg-white/10 night text-zinc-400 hover:text-white cursor-pointer"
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
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6"
          >
            <div className="w-full max-w-lg rounded-3xl bg-raised shadow-2xl p-6 text-center space-y-4">
              <div className="w-14 h-14 mx-auto rounded-full bg-white/10 text-sky-200 flex items-center justify-center">
                <Lock className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-lg font-semibold text-white">
                  {embedError === 100 || embedError === 101 || embedError === 150 || embedError === 5
                    ? 'This YouTube VOD is unavailable'
                    : "The YouTube video couldn't be loaded"}
                </h3>
                <p className="text-sm leading-relaxed night text-zinc-400">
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
                      className={`w-full py-3 px-4 rounded-full font-semibold flex items-center justify-center gap-2 cursor-pointer ${
                        focused ? tvFocus : tvRest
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
          <PlayerNotice
            posterUrl={posterUrl}
            {...([5, 100, 101, 150].includes(embedError)
              ? {
                  title: 'This YouTube video is private or unavailable',
                  text: 'Live streams often go private when they end. The recording follows on @OmniBased.',
                }
              : {
                  title: "The YouTube video couldn't be loaded",
                  text: 'Check your connection, or try again in a moment.',
                })}
          >
            {onSwitchToKick && (
              <button type="button" onClick={onSwitchToKick}>Watch on Kick instead</button>
            )}
            <button
              type="button"
              onClick={() => {
                embedErrorRef.current = null;
                setEmbedError(null);
                setRetryNonce((n) => n + 1);
              }}
            >
              Try again
            </button>
            <a
              href={`https://youtu.be/${encodeURIComponent(externalId)}${
                lastValidTimeRef.current >= 5 ? `?t=${Math.floor(lastValidTimeRef.current)}` : ''
              }`}
              target="_blank"
              rel="noreferrer"
            >
              Open on YouTube
            </a>
          </PlayerNotice>
        )}

        {!isTvMode && !youTubeControls && embedError === null && (touchOverlayVisible || paused) && (
          <TouchControls
            layer="z-15"
            visible={touchOverlayVisible}
            playing={playing}
            ended={!isLive && duration > 0 && currentTime >= duration - 1}
            justPausedRef={justPausedRef}
            pendingSkipSec={pendingSkipSec}
            lastPointerTypeRef={lastPointerTypeRef}
            onTogglePlay={() => {
              togglePlay();
              focusYouTubeIframe();
            }}
            onSkip={queueSkip}
            onShow={showTouchOverlay}
            onHide={hideControls}
          />
        )}
        {!isTvMode && embedError === null && <PlayerLoading loading={loading} source="YouTube" posterUrl={posterUrl} />}
      </div>

      {/* Custom Controls Overlay (sits below video on mobile portrait; omitted on TV) */}
      {pickingQuality && (
        <QualityGuide onBack={() => switchControls('ours')} onKeep={topBar && (() => switchControls('youtube'))} />
      )}
      {youTubeControls && <TopBarButtons topBar={topBar} onBack={pickingQuality ? undefined : () => switchControls('ours')} />}
      {!isTvMode && !youTubeControls && (
      <PlayerPanel
        panelRef={controlsRef}
        visible={showOverlayBar}
        playing={playing}
        onTogglePlay={() => {
          hideOnTouchPlay();
          togglePlay();
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (e.detail > 0) focusYouTubeIframe();
        }}
        timeline={!hideTimeline && (
          <PlayerSeekbar
              accent="youtube"
              hover={hover}
              duration={shownDuration}
              playedPct={playedPct}
              bufferedPct={range ? 0 : bufferedPct}
              chapters={chapters}
              storyboard={storyboard}
              storyboardSegments={storyboardSegments}
              thumbnailTemplate={thumbnailTemplate}
              thumbnailDurationSec={thumbnailDurationSec}
              activityVisible={paused || touchOverlayVisible}
              draggingRef={draggingRef}
              onScrub={scrubTo}
              onScrubEnd={endScrub}
            />
        )}
      >
              <PlayerTransport
                accent="youtube"
                pendingSkipSec={pendingSkipSec}
                muted={muted}
                volume={volume}
                maxVolume={100}
                onSkip={queueSkip}
                onToggleMute={toggleMute}
                onVolumeChange={changeVolume}
              >
                {isLive ? (
                  <LiveControls
                    atLive={isAtLive}
                    behindSec={behindLiveSec}
                    catchUpRate={catchUpRate}
                    onGoLive={jumpToLive}
                    onCatchUp={cycleCatchUp}
                  />
                ) : (
                  <span className="player-time">
                    <b>{formatHMS(Math.min(shownDuration || Infinity, Math.max(0, currentTime - rangeStart)))}</b><span className="player-total"> / {formatHMS(shownDuration)}</span>
                  </span>
                )}
              </PlayerTransport>

              <PlayerSettings settings={settings} open={openMenu} setOpen={setOpenMenu} menuRef={menuRef} />
              {theaterToggle}
              <button type="button" onClick={toggleFullscreen} className="player-button" title="Fullscreen (F)">
                <Icon name="fullscreen" />
              </button>
      </PlayerPanel>
      )}
    </div>
  );
}));
