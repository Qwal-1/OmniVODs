import { usePlayerControls } from './usePlayerControls';
import { usePlayerMenu } from './usePlayerMenu';
import { ActivityControl, ActivitySettings, ActivityPreview, useTimelineHover } from './ChatActivity';
import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import Hls, { type HlsConfig } from 'hls.js';
import {
  Check,
  Gauge,
  Headphones,
  Maximize,
  Pause,
  PictureInPicture2,
  Play,
  Settings,
  Subtitles,
  Video,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { Chapter, KickStoryboardSpec, StoryboardSpec } from '../../api/client';
import { useTvMode } from '../../context/TvModeContext';
import { formatHMS } from '../../lib/format';
import { readStoredPlaybackRate, writeStoredPlaybackRate } from '../../lib/playbackRate';
import { KICK_LIVE_HOLD_SEC, LIVE_TOLERANCE_SEC, LiveEdgeTracker, nextCatchUpRate } from '../../lib/livePlayback';
import { findActiveChapterIndex } from '../chapters/ChapterPanel';
import { LiveControls } from './LiveControls';
import { SeekBack10Icon, SeekForward10Icon } from './PlayerIcons';
import { SeekbarTooltip, type StoryboardSegment } from './SeekbarTooltip';
import type { PlayerHandle, PlayerProps } from './types';
import { formatSkipDelta, usePendingSkip } from './usePendingSkip';

interface KickHlsProps extends PlayerProps {
  chapters?: Chapter[];
  storyboard?: StoryboardSpec | KickStoryboardSpec;
  storyboardSegments?: StoryboardSegment[];
  thumbnailTemplate?: string;
  thumbnailDurationSec?: number;
  posterUrl?: string;
}

type WebkitPiPVideoElement = HTMLVideoElement & {
  webkitSupportsPresentationMode?: (mode: 'inline' | 'fullscreen' | 'picture-in-picture') => boolean;
  webkitSetPresentationMode?: (mode: 'inline' | 'fullscreen' | 'picture-in-picture') => void;
  webkitPresentationMode?: 'inline' | 'fullscreen' | 'picture-in-picture';
};

interface QualityLevel {
  index: number;
  label: string;
  height: number;
  bitrate: number;
}

interface SubtitleTrackOption {
  index: number;
  label: string;
  lang: string;
}

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const SEEK_STEP_SEC = 10;

// Kick's IVS EVENT playlists for ongoing live streams include a trailing #EXT-X-ENDLIST
// even though new segments keep being appended every ~12.5s. Stripping it lets hls.js
// continuously poll for new segments while preserving full DVR rewind from 0.ts.
function createLivePlaylistLoader(): HlsConfig['pLoader'] {
  const BaseLoader = Hls.DefaultConfig.loader;
  class LivePlaylistLoader extends BaseLoader {
    load(
      context: Parameters<InstanceType<typeof BaseLoader>['load']>[0],
      config: Parameters<InstanceType<typeof BaseLoader>['load']>[1],
      callbacks: Parameters<InstanceType<typeof BaseLoader>['load']>[2]
    ) {
      const origOnSuccess = callbacks.onSuccess;
      const wrappedCallbacks = {
        ...callbacks,
        onSuccess: (
          response: Parameters<typeof origOnSuccess>[0],
          stats: Parameters<typeof origOnSuccess>[1],
          ctx: Parameters<typeof origOnSuccess>[2],
          networkDetails: Parameters<typeof origOnSuccess>[3]
        ) => {
          if (typeof response.data === 'string' && response.data.includes('#EXT-X-ENDLIST')) {
            response = {
              ...response,
              data: response.data.replace(/^\s*#EXT-X-ENDLIST\s*$/gm, ''),
            };
          }
          origOnSuccess(response, stats, ctx, networkDetails);
        },
      };
      super.load(context, config, wrappedCallbacks);
    }
  }
  return LivePlaylistLoader as unknown as HlsConfig['pLoader'];
}

// In Audio-only mode, Kick's muxed MPEG-TS segments contain both H.264 video and AAC audio.
// Chrome for Android pauses any MediaSource that has a video SourceBuffer when backgrounded
// or locked, even on an <audio> element. Stripping the video track before BufferController
// creates SourceBuffers ensures an audio-only MediaSource so Chrome keeps playing in the background.
function applyAudioOnlyFilter(hls: Hls) {
  const origTrigger = hls.trigger.bind(hls);
  hls.trigger = ((event: string, eventObject: unknown) => {
    if (event === Hls.Events.BUFFER_CODECS && eventObject && typeof eventObject === 'object') {
      const data = eventObject as Record<string, unknown>;
      if (data.audio && data.video) {
        const audioOnlyData = { ...data };
        delete audioOnlyData.video;
        return origTrigger(event as never, audioOnlyData as never);
      }
    }
    if (event === Hls.Events.BUFFER_APPENDING && eventObject && typeof eventObject === 'object') {
      const seg = eventObject as { type?: string };
      if (seg.type === 'video') {
        return true;
      }
    }
    return origTrigger(event as never, eventObject as never);
  }) as typeof hls.trigger;
}

export const KickHlsPlayer = memo(forwardRef<PlayerHandle, KickHlsProps>(function KickHlsPlayer(
  {
    playbackUrl,
    initialTimeSec = 0,
    isLive = false,
    chapters = [],
    storyboard,
    storyboardSegments,
    thumbnailTemplate,
    thumbnailDurationSec,
    posterUrl,
    onTimeUpdate,
    onDuration,
    onQualityStateChange,
    onIntentionalSkip,
    theaterToggle,
  },
  ref
) {
  const { isTvMode } = useTvMode();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const seekbarRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const audioOnlyRef = useRef(false);
  const switchingModeRef = useRef(false);

  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [currentTime, setCurrentTime] = useState(initialTimeSec);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rate, setRate] = useState<number>(readStoredPlaybackRate);
  const rateRef = useRef(rate);
  rateRef.current = rate;
  const [audioOnly, setAudioOnly] = useState(false);
  const [pipSupported, setPipSupported] = useState(false);
  const [inPip, setInPip] = useState(false);

  const getActiveMedia = useCallback((): HTMLMediaElement | null => {
    return audioOnlyRef.current ? audioRef.current : videoRef.current;
  }, []);

  // Quality state
  const [levels, setLevels] = useState<QualityLevel[]>([]);
  const [selectedLevel, setSelectedLevel] = useState<number>(-1); // -1 = Auto
  const [activeAutoLevel, setActiveAutoLevel] = useState<number>(-1);

  // Subtitles state (default OFF)
  const [subtitleTracks, setSubtitleTracks] = useState<SubtitleTrackOption[]>([]);
  const [selectedSubtitle, setSelectedSubtitle] = useState<number>(-1); // -1 = Off
  const selectedSubtitleRef = useRef<number>(-1);
  selectedSubtitleRef.current = selectedSubtitle;
  const lastSubtitleRef = useRef<number>(-1);
  const isLiveRef = useRef(isLive);
  isLiveRef.current = isLive;
  const liveEdgeRef = useRef(new LiveEdgeTracker(KICK_LIVE_HOLD_SEC));
  const [catchUpRate, setCatchUpRate] = useState(0);
  const catchUpRateRef = useRef(0);
  const liveActionsRef = useRef<{ goLive: () => void; cycleCatchUp: () => void } | null>(null);

  // Catch-up speed is temporary, so it never touches the stored speed that recordings use.
  const applyCatchUp = useCallback((nextRate: number) => {
    const m = getActiveMedia();
    if (m) m.playbackRate = nextRate;
    setRate(nextRate);
    catchUpRateRef.current = nextRate > 1 ? nextRate : 0;
    setCatchUpRate(catchUpRateRef.current);
  }, [getActiveMedia]);
  const stopCatchUp = useCallback(() => {
    if (catchUpRateRef.current > 0) applyCatchUp(1);
  }, [applyCatchUp]);
  const cycleCatchUp = useCallback(() => {
    applyCatchUp(nextCatchUpRate(catchUpRateRef.current || 1));
    const m = getActiveMedia();
    if (m?.paused) void m.play().catch(() => undefined);
  }, [applyCatchUp, getActiveMedia]);

  /** The end of the timeline. While live that is the point shown as live. */
  const resolveMediaDuration = useCallback((m: HTMLMediaElement): number => {
    if (isLiveRef.current) {
      const live = liveEdgeRef.current.position(performance.now() / 1000);
      if (live !== null) return Math.max(live, 1);
      if (m.seekable.length > 0) {
        const end = m.seekable.end(m.seekable.length - 1);
        if (Number.isFinite(end) && end > 0) return end;
      }
    }
    return Number.isFinite(m.duration) && m.duration > 0 ? m.duration : 0;
  }, []);

  // Playing faster than normal at the live point would only run into the end of the buffer.
  const holdAtLive = useCallback((m: HTMLMediaElement, livePointSec: number) => {
    if (m.playbackRate > 1 && livePointSec - m.currentTime <= 1) applyCatchUp(1);
  }, [applyCatchUp]);

  // Menus
  const { openMenu, setOpenMenu, menuRef } = usePlayerMenu<'quality' | 'speed' | 'subtitles'>();

  // Seekbar hover state
  const hover = useTimelineHover();
  const { hoverPct } = hover;
  const [hlsError, setHlsError] = useState<string | null>(null);
  const [hasFirstFrame, setHasFirstFrame] = useState(false);

  useEffect(() => {
    setHasFirstFrame(false);
  }, [playbackUrl]);

  const {
    pointerHandlers, controlsRef, lastPointerTypeRef, showControls, showTouchOverlay,
    hideControls, touchOverlayVisible, showOverlayBar,
  } = usePlayerControls(playing, openMenu !== null || hoverPct !== null);

  const enterPip = useCallback(() => {
    if (audioOnlyRef.current) return;
    const video = videoRef.current as WebkitPiPVideoElement | null;
    if (!video) return;
    try {
      if (document.pictureInPictureEnabled && !video.disablePictureInPicture && typeof video.requestPictureInPicture === 'function') {
        if (document.pictureInPictureElement !== video) {
          void video.requestPictureInPicture().catch(() => undefined);
        }
      } else if (video.webkitSupportsPresentationMode?.('picture-in-picture')) {
        if (video.webkitPresentationMode !== 'picture-in-picture') {
          video.webkitSetPresentationMode?.('picture-in-picture');
        }
      }
    } catch {
      // Ignore PiP rejection (e.g. missing user gesture or unsupported browser)
    }
  }, []);

  const exitPip = useCallback(() => {
    const video = videoRef.current as WebkitPiPVideoElement | null;
    try {
      if (document.pictureInPictureElement) {
        void document.exitPictureInPicture().catch(() => undefined);
      } else if (video?.webkitPresentationMode === 'picture-in-picture') {
        video.webkitSetPresentationMode?.('inline');
      }
    } catch {
      // Ignore
    }
  }, []);

  const togglePip = useCallback(() => {
    if (inPip) {
      exitPip();
    } else {
      enterPip();
    }
  }, [inPip, enterPip, exitPip]);

  useEffect(() => {
    const video = videoRef.current as WebkitPiPVideoElement | null;
    if (!video) return;

    const checkSupport = () => {
      const std = Boolean(
        document.pictureInPictureEnabled &&
          !video.disablePictureInPicture &&
          typeof video.requestPictureInPicture === 'function'
      );
      const webkit = Boolean(
        typeof video.webkitSupportsPresentationMode === 'function' &&
          video.webkitSupportsPresentationMode('picture-in-picture')
      );
      setPipSupported(std || webkit);
    };

    checkSupport();

    const onEnterPip = () => setInPip(true);
    const onLeavePip = () => setInPip(false);
    const onWebkitMode = () => {
      setInPip(video.webkitPresentationMode === 'picture-in-picture');
    };

    video.addEventListener('loadedmetadata', checkSupport);
    video.addEventListener('loadeddata', checkSupport);
    video.addEventListener('canplay', checkSupport);
    video.addEventListener('enterpictureinpicture', onEnterPip);
    video.addEventListener('leavepictureinpicture', onLeavePip);
    video.addEventListener('webkitpresentationmodechanged', onWebkitMode as EventListener);
    return () => {
      video.removeEventListener('loadedmetadata', checkSupport);
      video.removeEventListener('loadeddata', checkSupport);
      video.removeEventListener('canplay', checkSupport);
      video.removeEventListener('enterpictureinpicture', onEnterPip);
      video.removeEventListener('leavepictureinpicture', onLeavePip);
      video.removeEventListener('webkitpresentationmodechanged', onWebkitMode as EventListener);
    };
  }, [playbackUrl]);

  useImperativeHandle(ref, () => ({
    seekTo(seconds: number) {
      const m = getActiveMedia();
      if (m) {
        m.currentTime = seconds;
        setCurrentTime(seconds);
        onTimeUpdate(seconds, !m.paused);
      }
    },
    getCurrentTime() {
      return getActiveMedia()?.currentTime ?? 0;
    },
    play() {
      void getActiveMedia()?.play().catch(() => undefined);
    },
    pause() {
      getActiveMedia()?.pause();
    },
    getPlaybackRate() {
      return getActiveMedia()?.playbackRate ?? 1;
    },
    setPlaybackRate(nextRate: number) {
      const m = getActiveMedia();
      if (m) m.playbackRate = nextRate;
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
    setQuality(id: string) {
      const idx = Number.parseInt(id, 10);
      if (!Number.isFinite(idx)) return;
      setSelectedLevel(idx);
      if (hlsRef.current) {
        hlsRef.current.currentLevel = idx;
      }
    },
    enterPictureInPicture() {
      enterPip();
    },
  }));

  const mountHls = useCallback(
    (
      targetEl: HTMLMediaElement,
      opts: {
        startTime: number;
        stripVideo: boolean;
        autoPlay: boolean;
        playbackRate?: number;
        volume?: number;
        muted?: boolean;
        restoreLevel?: number;
        restoreSubtitle?: number;
        onDone?: () => void;
      }
    ) => {
      if (!playbackUrl || !Hls.isSupported()) return;

      hlsRef.current?.destroy();
      hlsRef.current = null;

      const hls = new Hls({
        enableWorker: true,
        backBufferLength: 30,
        ...(isTvMode
          ? {
              maxBufferLength: 20,
              maxMaxBufferLength: 45,
              maxBufferSize: 25 * 1000 * 1000,
            }
          : {}),
        ...(opts.startTime > 0 ? { startPosition: opts.startTime } : {}),
        ...(isLiveRef.current
          ? { pLoader: createLivePlaylistLoader(), liveSyncDuration: KICK_LIVE_HOLD_SEC }
          : {}),
      });
      liveEdgeRef.current.reset();
      if (isLiveRef.current) {
        hls.on(Hls.Events.LEVEL_UPDATED, (_evt, data) => {
          const m = getActiveMedia();
          const now = performance.now() / 1000;
          const live = liveEdgeRef.current.position(now);
          const watchingLive = m && live !== null && live - m.currentTime <= LIVE_TOLERANCE_SEC;
          liveEdgeRef.current.observe(data.details.edge, now, watchingLive ? m.currentTime : undefined);
        });
      }
      if (opts.stripVideo) {
        applyAudioOnlyFilter(hls);
      }
      hlsRef.current = hls;
      hls.loadSource(playbackUrl);
      hls.attachMedia(targetEl);

      let networkRetries = 0;
      let mediaRetries = 0;
      let retryTimer: number | null = null;
      const clearRetryTimer = () => {
        if (retryTimer !== null) {
          window.clearTimeout(retryTimer);
          retryTimer = null;
        }
      };
      hls.on(Hls.Events.DESTROYING, clearRetryTimer);

      const syncSubtitles = (tracks: { name?: string; lang?: string }[], preferredSub: number) => {
        const parsedSubs: SubtitleTrackOption[] = tracks.map((t, idx) => ({
          index: idx,
          label: t.name || t.lang || `Track ${idx + 1}`,
          lang: (t.lang || '').toLowerCase(),
        }));
        setSubtitleTracks(parsedSubs);
        const subIdx = !opts.stripVideo && preferredSub >= 0 && preferredSub < parsedSubs.length ? preferredSub : -1;
        hls.subtitleTrack = subIdx;
        hls.subtitleDisplay = subIdx >= 0;
        if (videoRef.current) {
          for (let i = 0; i < videoRef.current.textTracks.length; i++) {
            videoRef.current.textTracks[i].mode = i === subIdx ? 'showing' : 'disabled';
          }
        }
      };

      hls.on(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
        networkRetries = 0;
        mediaRetries = 0;
        clearRetryTimer();
        const parsed: QualityLevel[] = data.levels
          .map((lvl, idx) => ({
            index: idx,
            height: lvl.height || 0,
            bitrate: lvl.bitrate || 0,
            label: lvl.height ? `${lvl.height}p` : lvl.name || `${Math.round((lvl.bitrate || 0) / 1000)}k`,
          }))
          .sort((a, b) => b.height - a.height || b.bitrate - a.bitrate);
        setLevels(parsed);

        if (typeof opts.restoreLevel === 'number') {
          hls.currentLevel = opts.restoreLevel;
        }

        if (hls.subtitleTracks.length > 0) {
          syncSubtitles(hls.subtitleTracks, opts.restoreSubtitle ?? -1);
        }

        if (opts.startTime > 0) {
          targetEl.currentTime = opts.startTime;
        }
        if (typeof opts.volume === 'number') targetEl.volume = opts.volume;
        if (typeof opts.muted === 'boolean') targetEl.muted = opts.muted;
        if (typeof opts.playbackRate === 'number' && opts.playbackRate > 0) {
          targetEl.playbackRate = opts.playbackRate;
        }

        opts.onDone?.();
        if (opts.autoPlay) {
          void targetEl.play().catch(() => {
            setPlaying(false);
          });
        }
      });

      hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, (_evt, data) => {
        const preferred = selectedSubtitleRef.current >= 0 ? selectedSubtitleRef.current : (opts.restoreSubtitle ?? -1);
        syncSubtitles(data.subtitleTracks || [], preferred);
      });

      hls.on(Hls.Events.LEVEL_SWITCHED, (_evt, data) => {
        setActiveAutoLevel(data.level);
      });

      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRetries < 3) {
          networkRetries += 1;
          const delayMs = 1000 * Math.pow(2, networkRetries - 1);
          clearRetryTimer();
          retryTimer = window.setTimeout(() => {
            retryTimer = null;
            if (hlsRef.current === hls) {
              // startLoad() does nothing until a manifest has been parsed, so request it again.
              if (hls.levels.length === 0) {
                hls.loadSource(playbackUrl);
              } else {
                hls.startLoad();
              }
            }
          }, delayMs);
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR && hls.levels.length > 0 && mediaRetries < 2) {
          mediaRetries += 1;
          if (mediaRetries === 2) {
            hls.swapAudioCodec();
          }
          hls.recoverMediaError();
        } else {
          clearRetryTimer();
          switchingModeRef.current = false;
          hls.destroy();
          if (hlsRef.current === hls) {
            hlsRef.current = null;
          }
          setHlsError(`Playback error: ${data.details || data.type}`);
        }
      });
    },
    [playbackUrl]
  );

  useEffect(() => {
    const video = videoRef.current;
    const audio = audioRef.current;
    if (!video || !playbackUrl) return;

    audioOnlyRef.current = false;
    switchingModeRef.current = false;
    setAudioOnly(false);
    if (audio) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    setLevels([]);
    setSelectedLevel(-1);
    setActiveAutoLevel(-1);
    setSubtitleTracks([]);
    setSelectedSubtitle(-1);
    lastSubtitleRef.current = -1;
    setHlsError(null);

    if (Hls.isSupported()) {
      mountHls(video, {
        startTime: initialTimeSec,
        stripVideo: false,
        autoPlay: true,
        playbackRate: rateRef.current,
      });
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = playbackUrl;
      video.playbackRate = rateRef.current;
      if (initialTimeSec > 0) video.currentTime = initialTimeSec;
      void video.play().catch(() => undefined);
    }

    return () => {
      hlsRef.current?.destroy();
      hlsRef.current = null;
      if (audio) {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      }
    };
  }, [playbackUrl, initialTimeSec, mountHls]);

  const nativeSwitchCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      nativeSwitchCleanupRef.current?.();
      nativeSwitchCleanupRef.current = null;
    };
  }, []);

  const toggleAudioOnly = useCallback(() => {
    const nextAudioOnly = !audioOnlyRef.current;
    const fromEl: HTMLMediaElement | null = nextAudioOnly ? videoRef.current : audioRef.current;
    const toEl: HTMLMediaElement | null = nextAudioOnly ? audioRef.current : videoRef.current;
    if (!fromEl || !toEl) return;

    if (nextAudioOnly && inPip) {
      exitPip();
    }

    const curTime = Number.isFinite(fromEl.currentTime) ? fromEl.currentTime : 0;
    const wasPlaying = !fromEl.paused;
    const curRate = fromEl.playbackRate || rate || 1;
    const curVol = fromEl.volume;
    const curMuted = fromEl.muted;

    switchingModeRef.current = true;
    audioOnlyRef.current = nextAudioOnly;
    setAudioOnly(nextAudioOnly);
    setOpenMenu(null);

    fromEl.pause();
    toEl.volume = curVol;
    toEl.muted = curMuted;
    toEl.playbackRate = curRate;

    if (Hls.isSupported() && playbackUrl) {
      mountHls(toEl, {
        startTime: curTime,
        stripVideo: nextAudioOnly,
        autoPlay: wasPlaying,
        playbackRate: curRate,
        volume: curVol,
        muted: curMuted,
        restoreLevel: selectedLevel,
        restoreSubtitle: selectedSubtitle,
        onDone: () => {
          switchingModeRef.current = false;
        },
      });
    } else if (playbackUrl) {
      nativeSwitchCleanupRef.current?.();
      nativeSwitchCleanupRef.current = null;
      fromEl.removeAttribute('src');
      fromEl.load();
      toEl.src = playbackUrl;

      const cleanupListeners = () => {
        toEl.removeEventListener('loadedmetadata', onMeta);
        toEl.removeEventListener('error', onErr);
        if (nativeSwitchCleanupRef.current === cleanupListeners) {
          nativeSwitchCleanupRef.current = null;
        }
      };
      const onMeta = () => {
        cleanupListeners();
        if (curTime > 0) {
          toEl.currentTime = curTime;
        }
        toEl.volume = curVol;
        toEl.muted = curMuted;
        toEl.playbackRate = curRate;
        switchingModeRef.current = false;
      };
      const onErr = () => {
        cleanupListeners();
        switchingModeRef.current = false;
      };
      nativeSwitchCleanupRef.current = cleanupListeners;
      toEl.addEventListener('loadedmetadata', onMeta);
      toEl.addEventListener('error', onErr);
      if (wasPlaying) {
        // Call synchronously inside click handler so iOS Safari accepts the user gesture
        void toEl.play().catch(() => {
          switchingModeRef.current = false;
          setPlaying(false);
        });
      } else {
        toEl.load();
      }
    } else {
      switchingModeRef.current = false;
    }
  }, [exitPip, inPip, mountHls, playbackUrl, rate, selectedLevel, selectedSubtitle]);

  const togglePlay = useCallback(() => {
    const m = getActiveMedia();
    if (!m) return;
    if (m.paused) {
      void m.play().catch(() => undefined);
    } else {
      m.pause();
    }
  }, [getActiveMedia]);

  const seekBy = useCallback(
    (deltaSec: number) => {
      const m = getActiveMedia();
      if (!m) return;
      onIntentionalSkip?.();
      const max = resolveMediaDuration(m) || Infinity;
      const next = Math.min(max, Math.max(0, m.currentTime + deltaSec));
      m.currentTime = next;
      setCurrentTime(next);
      onTimeUpdate(next, !m.paused);
    },
    [getActiveMedia, onTimeUpdate, onIntentionalSkip, resolveMediaDuration]
  );

  const { pendingSkipSec, queueSkip } = usePendingSkip(seekBy);

  const toggleMute = useCallback(() => {
    const m = getActiveMedia();
    if (!m) return;
    m.muted = !m.muted;
    setMuted(m.muted);
  }, [getActiveMedia]);

  const toggleFullscreen = useCallback(() => {
    if (!containerRef.current) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    } else {
      void containerRef.current.requestFullscreen().catch(() => undefined);
    }
  }, []);

  const selectSubtitle = useCallback((trackIdx: number) => {
    setSelectedSubtitle(trackIdx);
    if (trackIdx >= 0) {
      lastSubtitleRef.current = trackIdx;
    }
    const hls = hlsRef.current;
    if (hls) {
      hls.subtitleTrack = trackIdx;
      hls.subtitleDisplay = trackIdx >= 0;
    }
    const v = videoRef.current;
    if (v) {
      for (let i = 0; i < v.textTracks.length; i++) {
        v.textTracks[i].mode = i === trackIdx ? 'showing' : 'disabled';
      }
    }
    setOpenMenu(null);
  }, []);

  const toggleSubtitles = useCallback(() => {
    if (subtitleTracks.length === 0) return;
    if (selectedSubtitle >= 0) {
      selectSubtitle(-1);
    } else {
      const preferred =
        lastSubtitleRef.current >= 0
          ? lastSubtitleRef.current
          : (subtitleTracks.find((t) => t.lang.startsWith('en'))?.index ?? subtitleTracks[0].index);
      selectSubtitle(preferred);
    }
  }, [subtitleTracks, selectedSubtitle, selectSubtitle]);

  // Keyboard shortcuts when not focused on an input
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
      const m = getActiveMedia();
      if (!m) return;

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
          toggleSubtitles();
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
  }, [getActiveMedia, togglePlay, toggleMute, toggleSubtitles, toggleFullscreen, seekBy, queueSkip, showControls]);

  const selectQuality = (levelIdx: number) => {
    setSelectedLevel(levelIdx);
    if (hlsRef.current) {
      hlsRef.current.currentLevel = levelIdx;
    }
    setOpenMenu(null);
  };

  const selectSpeed = (nextRate: number) => {
    const m = getActiveMedia();
    if (m) m.playbackRate = nextRate;
    setRate(nextRate);
    catchUpRateRef.current = 0;
    setCatchUpRate(0);
    writeStoredPlaybackRate(nextRate);
    setOpenMenu(null);
  };

  const seekFromClientX = useCallback(
    (clientX: number) => {
      const bar = seekbarRef.current;
      const m = getActiveMedia();
      if (!bar || !m || duration <= 0) return;
      const rect = bar.getBoundingClientRect();
      const pct = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      const sec = pct * duration;
      m.currentTime = sec;
      setCurrentTime(sec);
      onTimeUpdate(sec, !m.paused);
    },
    [duration, getActiveMedia, onTimeUpdate]
  );

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (draggingRef.current) seekFromClientX(e.clientX);
    };
    const onUp = () => {
      draggingRef.current = false;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [seekFromClientX]);

  const hoverTimeSec = hoverPct !== null && duration > 0 ? hoverPct * duration : null;
  const hoverChapter = useMemo(() => {
    if (hoverTimeSec === null || chapters.length === 0) return null;
    const idx = findActiveChapterIndex(chapters, hoverTimeSec);
    return idx >= 0 ? chapters[idx] : null;
  }, [hoverTimeSec, chapters]);

  const currentQualityLabel = useMemo(() => {
    if (selectedLevel === -1) {
      const autoLvl = levels.find((l) => l.index === activeAutoLevel);
      return autoLvl ? `Auto (${autoLvl.label})` : 'Auto';
    }
    return levels.find((l) => l.index === selectedLevel)?.label ?? 'Auto';
  }, [selectedLevel, activeAutoLevel, levels]);

  useEffect(() => {
    if (!onQualityStateChange) return;
    if (levels.length === 0) {
      onQualityStateChange(null);
      return;
    }
    onQualityStateChange({
      options: [
        { id: '-1', label: 'Auto' },
        ...levels.map((lvl) => ({ id: String(lvl.index), label: lvl.label })),
      ],
      selectedId: String(selectedLevel),
      activeLabel: currentQualityLabel,
    });
  }, [levels, selectedLevel, currentQualityLabel, onQualityStateChange]);

  useEffect(() => {
    return () => {
      onQualityStateChange?.(null);
    };
  }, [onQualityStateChange]);

  const jumpToLive = useCallback(() => {
    const m = getActiveMedia();
    if (!m) return;
    liveEdgeRef.current.clearSlack();
    const target = resolveMediaDuration(m);
    if (target <= 0) return;
    stopCatchUp();
    m.currentTime = target;
    setCurrentTime(target);
    onTimeUpdate(target, true);
    if (m.paused) {
      void m.play().catch(() => undefined);
    }
  }, [getActiveMedia, onTimeUpdate, resolveMediaDuration, stopCatchUp]);
  liveActionsRef.current = { goLive: jumpToLive, cycleCatchUp };

  const behindLiveSec = isLive && duration > 0 ? Math.max(0, duration - currentTime) : 0;
  const isAtLive = isLive && behindLiveSec <= LIVE_TOLERANCE_SEC;

  const playedPct = isAtLive ? 100 : duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const bufferedPct = duration > 0 ? Math.min(100, (bufferedEnd / duration) * 100) : 0;

  return (
    <div
      ref={containerRef}
      {...pointerHandlers}
      className={`relative w-full h-full max-lg:portrait:h-auto max-lg:portrait:flex max-lg:portrait:flex-col bg-black select-none ${showOverlayBar ? '' : 'player-cursor-hidden'}`}
      onClick={() => {
        if (openMenu) setOpenMenu(null);
      }}
    >
      <div className="relative w-full h-full max-lg:portrait:h-auto max-lg:portrait:aspect-video bg-black overflow-hidden">
        <video
          ref={videoRef}
          playsInline
          poster="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"
          className={`w-full h-full object-contain cursor-pointer ${audioOnly ? 'invisible' : ''}`}
          onLoadedData={() => setHasFirstFrame(true)}
          onPlaying={() => setHasFirstFrame(true)}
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
            }
          }}
          onDoubleClick={() => {
            if (lastPointerTypeRef.current !== 'touch') toggleFullscreen();
          }}
          onPlay={(e) => {
            if (audioOnlyRef.current) return;
            setPlaying(true);
            onTimeUpdate(e.currentTarget.currentTime, true);
          }}
          onPause={(e) => {
            if (audioOnlyRef.current || switchingModeRef.current) return;
            setPlaying(false);
            onTimeUpdate(e.currentTarget.currentTime, false);
          }}
          onLoadedMetadata={(e) => {
            if (audioOnlyRef.current) return;
            const d = resolveMediaDuration(e.currentTarget);
            if (d > 0) {
              setDuration(d);
              onDuration?.(d);
            }
          }}
          onDurationChange={(e) => {
            if (audioOnlyRef.current) return;
            const d = resolveMediaDuration(e.currentTarget);
            if (d > 0) {
              setDuration(d);
              onDuration?.(d);
            }
          }}
          onProgress={(e) => {
            if (audioOnlyRef.current) return;
            const v = e.currentTarget;
            if (!isTvMode && v.buffered.length > 0) {
              setBufferedEnd(v.buffered.end(v.buffered.length - 1));
            }
            if (isLive) {
              const d = resolveMediaDuration(v);
              if (d > 0) {
                setDuration(d);
                onDuration?.(d);
              }
            }
          }}
          onTimeUpdate={(e) => {
            if (audioOnlyRef.current) return;
            const v = e.currentTarget;
            const t = v.currentTime;
            if (!isTvMode) {
              setCurrentTime(t);
            }
            if (isLive) {
              const d = resolveMediaDuration(v);
              if (d > 0) {
                setDuration(d);
                onDuration?.(d);
                holdAtLive(v, d);
              }
            }
            onTimeUpdate(t, !v.paused);
          }}
        />

        <audio
          ref={audioRef}
          className="hidden"
          onPlay={(e) => {
            if (!audioOnlyRef.current) return;
            setPlaying(true);
            onTimeUpdate(e.currentTarget.currentTime, true);
          }}
          onPause={(e) => {
            if (!audioOnlyRef.current || switchingModeRef.current) return;
            setPlaying(false);
            onTimeUpdate(e.currentTarget.currentTime, false);
          }}
          onLoadedMetadata={(e) => {
            if (!audioOnlyRef.current) return;
            const d = resolveMediaDuration(e.currentTarget);
            if (d > 0) {
              setDuration(d);
              onDuration?.(d);
            }
          }}
          onDurationChange={(e) => {
            if (!audioOnlyRef.current) return;
            const d = resolveMediaDuration(e.currentTarget);
            if (d > 0) {
              setDuration(d);
              onDuration?.(d);
            }
          }}
          onProgress={(e) => {
            if (!audioOnlyRef.current) return;
            const a = e.currentTarget;
            if (a.buffered.length > 0) {
              setBufferedEnd(a.buffered.end(a.buffered.length - 1));
            }
            if (isLive) {
              const d = resolveMediaDuration(a);
              if (d > 0) {
                setDuration(d);
                onDuration?.(d);
              }
            }
          }}
          onTimeUpdate={(e) => {
            if (!audioOnlyRef.current) return;
            const a = e.currentTarget;
            const t = a.currentTime;
            setCurrentTime(t);
            if (isLive) {
              const d = resolveMediaDuration(a);
              if (d > 0) {
                setDuration(d);
                onDuration?.(d);
                holdAtLive(a, d);
              }
            }
            onTimeUpdate(t, !a.paused);
          }}
        />

        {/* Audio-only background playback overlay */}
        {audioOnly && !hlsError && (
          <div
            onClick={(e) => {
              e.stopPropagation();
              if (openMenu) {
                setOpenMenu(null);
                return;
              }
              togglePlay();
            }}
            className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2.5 bg-zinc-950/95 px-4 text-center cursor-pointer overflow-hidden"
          >
            {posterUrl && (
              <img
                src={posterUrl}
                alt=""
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 w-full h-full object-cover opacity-20 blur-xl scale-110"
              />
            )}
            <div className="relative z-10 flex items-center justify-center gap-4 sm:gap-8">
              <div className="relative flex items-center">
                {pendingSkipSec < 0 && (
                  <span className="pointer-events-none absolute right-full mr-2 px-2 py-0.5 rounded-full bg-black/80 border border-white/20 text-white text-xs font-semibold tabular-nums whitespace-nowrap shadow-lg">
                    {formatSkipDelta(pendingSkipSec)}
                  </span>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    queueSkip(-SEEK_STEP_SEC);
                  }}
                  aria-label={`Back ${SEEK_STEP_SEC} seconds`}
                  className="w-11 h-11 shrink-0 rounded-full bg-black/55 hover:bg-black/75 active:scale-95 border border-white/20 text-white flex items-center justify-center shadow-xl backdrop-blur-sm transition-transform cursor-pointer"
                >
                  <SeekBack10Icon className="w-6 h-6" />
                </button>
              </div>

              <div className="flex flex-col items-center gap-2 min-w-0">
                <div className="w-12 h-12 rounded-full bg-[#73D958]/15 border border-[#73D958]/50 text-[#73D958] flex items-center justify-center shadow-lg">
                  <Headphones className="w-6 h-6" />
                </div>
                <div className="space-y-0.5">
                  <p className="text-sm font-semibold text-white">Audio-only mode</p>
                  <p className="text-[11px] text-zinc-400 lg:hidden">
                    Continues playing when locked or switching apps
                  </p>
                  <p className="hidden lg:block text-[11px] text-zinc-400">
                    Listening to audio only
                  </p>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleAudioOnly();
                  }}
                  className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 px-3 py-1 text-xs font-medium text-zinc-100 transition-colors cursor-pointer"
                >
                  <Video className="w-3.5 h-3.5" />
                  Switch to Video
                </button>
              </div>

              <div className="relative flex items-center">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    queueSkip(SEEK_STEP_SEC);
                  }}
                  aria-label={`Forward ${SEEK_STEP_SEC} seconds`}
                  className="w-11 h-11 shrink-0 rounded-full bg-black/55 hover:bg-black/75 active:scale-95 border border-white/20 text-white flex items-center justify-center shadow-xl backdrop-blur-sm transition-transform cursor-pointer"
                >
                  <SeekForward10Icon className="w-6 h-6" />
                </button>
                {pendingSkipSec > 0 && (
                  <span className="pointer-events-none absolute left-full ml-2 px-2 py-0.5 rounded-full bg-black/80 border border-white/20 text-white text-xs font-semibold tabular-nums whitespace-nowrap shadow-lg">
                    {formatSkipDelta(pendingSkipSec)}
                  </span>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Centered video overlay: 3-button skip/play overlay on touch/mobile, Play button on desktop when paused */}
        {!isTvMode && !audioOnly && !hlsError && (touchOverlayVisible || !playing) && (
          <div
            onClick={(e) => {
              e.stopPropagation();
              if (touchOverlayVisible && playing) {
                hideControls();
              }
            }}
            className={`absolute inset-0 z-10 flex items-center justify-center transition-opacity ${
              touchOverlayVisible
                ? 'bg-black/35'
                : 'pointer-events-none bg-transparent'
            }`}
            data-tv-hide
          >
            {/* Mobile / Touch 3-button overlay (-10s, Play/Pause, +10s) */}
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
                className="w-14 h-14 rounded-full bg-black/65 hover:bg-black/80 active:scale-95 border border-[#73D958]/60 text-[#73D958] flex items-center justify-center shadow-2xl backdrop-blur-sm transition-transform cursor-pointer"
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

            {/* Desktop paused Play button */}
            {!touchOverlayVisible && !playing && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  togglePlay();
                }}
                aria-label="Play video"
                className="hidden lg:flex pointer-events-auto w-14 h-14 rounded-full bg-black/65 hover:bg-black/80 border border-[#73D958]/60 text-[#73D958] items-center justify-center shadow-2xl backdrop-blur-sm transition-transform hover:scale-105 cursor-pointer"
              >
                <Play className="w-6 h-6 ml-0.5 fill-current" />
              </button>
            )}
          </div>
        )}

        {!hasFirstFrame && !hlsError && !audioOnly && (
          <div className="pointer-events-none absolute inset-0 z-15 flex flex-col items-center justify-center bg-[#0b0c0e] overflow-hidden">
            {posterUrl && (
              <img
                src={posterUrl}
                alt=""
                className="absolute inset-0 w-full h-full object-cover opacity-25 blur-xl scale-110"
              />
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/45 to-black/70" />
            <div className="relative z-10 flex flex-col items-center gap-4">
              <div className="relative w-16 h-16 flex items-center justify-center">
                <div className="absolute inset-0 rounded-full border-2 border-zinc-700/80 border-t-[#73D958] animate-spin" />
                <div className="w-11 h-11 rounded-full bg-black/70 border border-white/10 flex items-center justify-center shadow-xl">
                  <span className="font-black text-lg text-[#73D958] tracking-tighter">K</span>
                </div>
              </div>
              <span className="text-sm font-medium text-zinc-200 tracking-wide">
                Loading Kick stream…
              </span>
            </div>
          </div>
        )}

        {hlsError && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/80 p-4 text-center">
            <p className="text-xs text-red-300">{hlsError}</p>
          </div>
        )}
      </div>

      {/* YouTube-like overlay control bar (omitted completely on Android TV where TvWatchOverlay owns controls) */}
      {!isTvMode && (
      <div
        ref={controlsRef}
        data-tv-hide
        onClick={(e) => e.stopPropagation()}
        className={`activity-overlay absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/95 via-black/60 to-transparent px-3.5 pb-3 pt-10 transition-opacity duration-200 max-lg:portrait:static max-lg:portrait:bg-none max-lg:portrait:bg-[#0d0e11] max-lg:portrait:border-t max-lg:portrait:border-zinc-800/80 max-lg:portrait:px-3 max-lg:portrait:pt-0.5 max-lg:portrait:pb-1.5 max-lg:portrait:opacity-100 max-lg:portrait:pointer-events-auto ${
          showOverlayBar ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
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
              seekFromClientX(e.clientX);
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
                className="absolute inset-y-0 left-0 bg-[#73D958]"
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
              className="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-[#73D958] shadow-[0_0_8px_rgba(115,217,88,0.5)] scale-0 max-lg:portrait:scale-100 group-hover/bar:scale-100 transition-transform"
            />
          </div>
        </div>

        {/* Bottom Controls Row */}
        <div className="player-controls flex items-center justify-between text-xs text-zinc-200">
          <div className="flex items-center gap-3">
            <ActivitySettings />
            <button onClick={togglePlay} className="transport-button cursor-pointer" title="Play/Pause (Space)">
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
              <button onClick={toggleMute} className="transport-button cursor-pointer" title="Mute (M)">
                {muted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={muted ? 0 : volume}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setVolume(val);
                  const m = getActiveMedia();
                  if (m) {
                    m.volume = val;
                    m.muted = val === 0;
                    setMuted(val === 0);
                  }
                }}
                className="w-16 accent-[#73D958] h-1 cursor-pointer hidden sm:block"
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
            {/* Audio-only Mode Toggle (enables background / lock-screen playback on mobile) */}
            <button
              type="button"
              onClick={toggleAudioOnly}
              className={`inline-flex items-center justify-center p-1.5 rounded cursor-pointer transition-colors relative ${
                audioOnly
                  ? 'bg-[#73D958]/20 text-[#73D958]'
                  : 'bg-white/10 hover:bg-white/20 text-zinc-300 hover:text-white'
              }`}
              title={
                audioOnly
                  ? 'Audio-only mode active (click to switch back to video)'
                  : 'Audio-only mode'
              }
              aria-label={audioOnly ? 'Switch back to video' : 'Switch to audio-only mode'}
              aria-pressed={audioOnly}
            >
              <Headphones className="w-3.5 h-3.5" />
            </button>

            {/* Subtitles / CC Dropdown */}
            {subtitleTracks.length > 0 && (
              <div ref={openMenu === 'subtitles' ? menuRef : null} className="relative">
                <button
                  onClick={() => setOpenMenu((m) => (m === 'subtitles' ? null : 'subtitles'))}
                  className={`inline-flex items-center justify-center p-1.5 rounded cursor-pointer transition-colors relative ${
                    openMenu === 'subtitles' || selectedSubtitle >= 0
                      ? 'bg-white/20 text-white'
                      : 'bg-white/10 hover:bg-white/20 text-zinc-400 hover:text-zinc-200'
                  }`}
                  title={selectedSubtitle >= 0 ? 'Subtitles on (C to toggle)' : 'Subtitles off (C to toggle)'}
                >
                  <Subtitles className="w-4 h-4" />
                  {selectedSubtitle >= 0 && (
                    <span className="absolute bottom-0.5 inset-x-1.5 h-[2px] rounded-full bg-[#73D958]" />
                  )}
                </button>

                {openMenu === 'subtitles' && (
                  <div className="absolute right-0 bottom-9 z-40 w-36 rounded-lg bg-[#14161b]/95 border border-zinc-700/90 py-1 shadow-2xl backdrop-blur">
                    <div className="px-2.5 py-1 text-[10px] uppercase tracking-wider text-zinc-500 font-semibold border-b border-zinc-800">
                      Subtitles
                    </div>
                    <button
                      onClick={() => selectSubtitle(-1)}
                      className="w-full px-2.5 py-1.5 text-left text-xs hover:bg-white/10 flex items-center justify-between text-zinc-200 cursor-pointer"
                    >
                      <span>Off</span>
                      {selectedSubtitle === -1 && <Check className="w-3.5 h-3.5 text-[#73D958]" />}
                    </button>
                    {subtitleTracks.map((tr) => (
                      <button
                        key={tr.index}
                        onClick={() => selectSubtitle(tr.index)}
                        className="w-full px-2.5 py-1.5 text-left text-xs hover:bg-white/10 flex items-center justify-between text-zinc-200 cursor-pointer"
                      >
                        <span>{tr.label}</span>
                        {selectedSubtitle === tr.index && <Check className="w-3.5 h-3.5 text-[#73D958]" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Playback Speed Dropdown */}
            <div ref={openMenu === 'speed' ? menuRef : null} className="relative">
              <button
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
                  {SPEED_OPTIONS.map((opt) => (
                    <button
                      key={opt}
                      onClick={() => selectSpeed(opt)}
                      className="w-full px-2.5 py-1.5 text-left text-xs hover:bg-white/10 flex items-center justify-between text-zinc-200 cursor-pointer"
                    >
                      <span>{opt === 1 ? '1x (Normal)' : `${opt}x`}</span>
                      {rate === opt && <Check className="w-3.5 h-3.5 text-[#73D958]" />}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Quality Dropdown */}
            {levels.length > 0 && (
              <div ref={openMenu === 'quality' ? menuRef : null} className="relative">
                <button
                  onClick={() => setOpenMenu((m) => (m === 'quality' ? null : 'quality'))}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] cursor-pointer transition-colors ${
                    openMenu === 'quality' ? 'bg-white/25 text-white' : 'bg-white/10 hover:bg-white/20 text-zinc-200'
                  }`}
                  aria-label={`Video quality ${currentQualityLabel}`} title="Video quality"
                >
                  <Settings className="w-3.5 h-3.5" />
                  <span>{currentQualityLabel}</span>
                </button>

                {openMenu === 'quality' && (
                  <div className="absolute right-0 bottom-9 z-40 w-36 rounded-lg bg-[#14161b]/95 border border-zinc-700/90 py-1 shadow-2xl backdrop-blur">
                    <div className="px-2.5 py-1 text-[10px] uppercase tracking-wider text-zinc-500 font-semibold border-b border-zinc-800">
                      Quality
                    </div>
                    <button
                      onClick={() => selectQuality(-1)}
                      className="w-full px-2.5 py-1.5 text-left text-xs hover:bg-white/10 flex items-center justify-between text-zinc-200 cursor-pointer"
                    >
                      <span>Auto</span>
                      {selectedLevel === -1 && <Check className="w-3.5 h-3.5 text-[#73D958]" />}
                    </button>
                    {levels.map((lvl) => (
                      <button
                        key={lvl.index}
                        onClick={() => selectQuality(lvl.index)}
                        className="w-full px-2.5 py-1.5 text-left text-xs hover:bg-white/10 flex items-center justify-between text-zinc-200 cursor-pointer"
                      >
                        <span>{lvl.label}</span>
                        {selectedLevel === lvl.index && <Check className="w-3.5 h-3.5 text-[#73D958]" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Picture-in-Picture Toggle */}
            {pipSupported && !audioOnly && (
              <button
                type="button"
                onClick={togglePip}
                className={`p-1 rounded cursor-pointer transition-colors ${
                  inPip ? 'text-[#73D958]' : 'hover:text-white'
                }`}
                title={inPip ? 'Exit Picture-in-Picture' : 'Picture-in-Picture'}
                aria-label={inPip ? 'Exit Picture-in-Picture' : 'Picture-in-Picture'}
                aria-pressed={inPip}
              >
                <PictureInPicture2 className="w-4 h-4" />
              </button>
            )}

            {theaterToggle}
            <button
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
