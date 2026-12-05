import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import Hls, { type HlsConfig } from 'hls.js';
import { Check, Gauge, Maximize, Pause, Play, Settings, Subtitles, Volume2, VolumeX } from 'lucide-react';
import type { Chapter } from '../../api/client';
import { formatHMS } from '../../lib/format';
import { findActiveChapterIndex } from '../chapters/ChapterPanel';
import { SeekBack10Icon, SeekForward10Icon } from './PlayerIcons';
import { SeekbarTooltip } from './SeekbarTooltip';
import type { PlayerHandle, PlayerProps } from './types';

interface KickHlsProps extends PlayerProps {
  chapters?: Chapter[];
  thumbnailTemplate?: string;
  thumbnailDurationSec?: number;
}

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
const TOUCH_OVERLAY_HIDE_MS = 3000;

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

export const KickHlsPlayer = forwardRef<PlayerHandle, KickHlsProps>(function KickHlsPlayer(
  {
    playbackUrl,
    initialTimeSec = 0,
    isLive = false,
    chapters = [],
    thumbnailTemplate,
    thumbnailDurationSec,
    onTimeUpdate,
    onDuration,
  },
  ref
) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const seekbarRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [currentTime, setCurrentTime] = useState(initialTimeSec);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rate, setRate] = useState(1);

  // Quality state
  const [levels, setLevels] = useState<QualityLevel[]>([]);
  const [selectedLevel, setSelectedLevel] = useState<number>(-1); // -1 = Auto
  const [activeAutoLevel, setActiveAutoLevel] = useState<number>(-1);

  // Subtitles state (default OFF)
  const [subtitleTracks, setSubtitleTracks] = useState<SubtitleTrackOption[]>([]);
  const [selectedSubtitle, setSelectedSubtitle] = useState<number>(-1); // -1 = Off
  const lastSubtitleRef = useRef<number>(-1);

  // Menus
  const [openMenu, setOpenMenu] = useState<'quality' | 'speed' | 'subtitles' | null>(null);

  // Seekbar hover state
  const [hoverPct, setHoverPct] = useState<number | null>(null);
  const [hlsError, setHlsError] = useState<string | null>(null);

  // Touch overlay state (mobile tap-to-reveal Play/Pause + ±10s controls)
  const [touchOverlayVisible, setTouchOverlayVisible] = useState(false);
  const touchHideTimerRef = useRef<number | null>(null);
  const lastPointerTypeRef = useRef<string>('mouse');

  const clearTouchHideTimer = useCallback(() => {
    if (touchHideTimerRef.current !== null) {
      window.clearTimeout(touchHideTimerRef.current);
      touchHideTimerRef.current = null;
    }
  }, []);

  const showTouchOverlay = useCallback(
    (autoHide: boolean) => {
      clearTouchHideTimer();
      setTouchOverlayVisible(true);
      if (autoHide) {
        touchHideTimerRef.current = window.setTimeout(() => {
          setTouchOverlayVisible(false);
          touchHideTimerRef.current = null;
        }, TOUCH_OVERLAY_HIDE_MS);
      }
    },
    [clearTouchHideTimer]
  );

  useEffect(() => {
    return () => clearTouchHideTimer();
  }, [clearTouchHideTimer]);

  useEffect(() => {
    if (!playing) {
      clearTouchHideTimer();
    } else if (touchOverlayVisible) {
      showTouchOverlay(true);
    }
  }, [playing, touchOverlayVisible, clearTouchHideTimer, showTouchOverlay]);

  useImperativeHandle(ref, () => ({
    seekTo(seconds: number) {
      if (videoRef.current) {
        videoRef.current.currentTime = seconds;
        setCurrentTime(seconds);
        onTimeUpdate(seconds, !videoRef.current.paused);
      }
    },
    getCurrentTime() {
      return videoRef.current?.currentTime ?? 0;
    },
    play() {
      void videoRef.current?.play().catch(() => undefined);
    },
    pause() {
      videoRef.current?.pause();
    },
    getPlaybackRate() {
      return videoRef.current?.playbackRate ?? 1;
    },
  }));

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !playbackUrl) return;

    let hls: Hls | null = null;
    setLevels([]);
    setSelectedLevel(-1);
    setActiveAutoLevel(-1);
    setSubtitleTracks([]);
    setSelectedSubtitle(-1);
    lastSubtitleRef.current = -1;
    setHlsError(null);

    if (Hls.isSupported()) {
      hls = new Hls({
        enableWorker: true,
        ...(isLive
          ? {
              pLoader: createLivePlaylistLoader(),
              ...(initialTimeSec > 0 ? { startPosition: initialTimeSec } : {}),
            }
          : {}),
      });
      hlsRef.current = hls;
      hls.loadSource(playbackUrl);
      hls.attachMedia(video);

      const syncSubtitles = (tracks: { name?: string; lang?: string }[]) => {
        const parsedSubs: SubtitleTrackOption[] = tracks.map((t, idx) => ({
          index: idx,
          label: t.name || t.lang || `Track ${idx + 1}`,
          lang: (t.lang || '').toLowerCase(),
        }));
        setSubtitleTracks(parsedSubs);
        // Keep subtitles off by default on load
        if (hls) {
          hls.subtitleTrack = -1;
          hls.subtitleDisplay = false;
        }
        for (let i = 0; i < video.textTracks.length; i++) {
          video.textTracks[i].mode = 'disabled';
        }
      };

      hls.on(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
        const parsed: QualityLevel[] = data.levels
          .map((lvl, idx) => ({
            index: idx,
            height: lvl.height || 0,
            bitrate: lvl.bitrate || 0,
            label: lvl.height ? `${lvl.height}p` : lvl.name || `${Math.round((lvl.bitrate || 0) / 1000)}k`,
          }))
          .sort((a, b) => b.height - a.height || b.bitrate - a.bitrate);
        setLevels(parsed);
        if (hls && hls.subtitleTracks.length > 0) {
          syncSubtitles(hls.subtitleTracks);
        }
        if (initialTimeSec > 0) video.currentTime = initialTimeSec;
        void video.play().catch(() => undefined);
      });

      hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, (_evt, data) => {
        syncSubtitles(data.subtitleTracks || []);
      });

      hls.on(Hls.Events.LEVEL_SWITCHED, (_evt, data) => {
        setActiveAutoLevel(data.level);
      });

      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          hls?.startLoad();
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls?.recoverMediaError();
        } else {
          setHlsError(`Playback error: ${data.details || data.type}`);
        }
      });
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = playbackUrl;
      if (initialTimeSec > 0) video.currentTime = initialTimeSec;
      void video.play().catch(() => undefined);
    }

    return () => {
      hls?.destroy();
      hlsRef.current = null;
    };
  }, [playbackUrl, initialTimeSec, isLive]);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      void v.play();
    } else {
      v.pause();
    }
  }, []);

  const seekBy = useCallback(
    (deltaSec: number) => {
      const v = videoRef.current;
      if (!v) return;
      const max = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : Infinity;
      const next = Math.min(max, Math.max(0, v.currentTime + deltaSec));
      v.currentTime = next;
      setCurrentTime(next);
      onTimeUpdate(next, !v.paused);
    },
    [onTimeUpdate]
  );

  const toggleMute = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    setMuted(v.muted);
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (!containerRef.current) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void containerRef.current.requestFullscreen();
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
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const v = videoRef.current;
      if (!v) return;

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
          seekBy(-SEEK_STEP_SEC);
          break;
        case 'l':
          e.preventDefault();
          seekBy(SEEK_STEP_SEC);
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
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePlay, toggleMute, toggleSubtitles, toggleFullscreen, seekBy]);

  const selectQuality = (levelIdx: number) => {
    setSelectedLevel(levelIdx);
    if (hlsRef.current) {
      hlsRef.current.currentLevel = levelIdx;
    }
    setOpenMenu(null);
  };

  const selectSpeed = (nextRate: number) => {
    if (videoRef.current) videoRef.current.playbackRate = nextRate;
    setRate(nextRate);
    setOpenMenu(null);
  };

  const seekFromClientX = useCallback(
    (clientX: number) => {
      const bar = seekbarRef.current;
      const v = videoRef.current;
      if (!bar || !v || duration <= 0) return;
      const rect = bar.getBoundingClientRect();
      const pct = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      const sec = pct * duration;
      v.currentTime = sec;
      setCurrentTime(sec);
      onTimeUpdate(sec, !v.paused);
    },
    [duration, onTimeUpdate]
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

  const resolveVideoDuration = useCallback(
    (v: HTMLVideoElement): number => {
      if (isLive && v.seekable.length > 0) {
        const end = v.seekable.end(v.seekable.length - 1);
        if (Number.isFinite(end) && end > 0) return end;
      }
      return Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
    },
    [isLive]
  );

  const jumpToLive = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    const syncPos = hlsRef.current?.liveSyncPosition;
    const edge = resolveVideoDuration(v) || duration;
    const target =
      typeof syncPos === 'number' && Number.isFinite(syncPos) && syncPos > 0
        ? syncPos
        : edge > 0
          ? Math.max(0, edge - 4)
          : -1;
    if (target < 0) return;
    v.currentTime = target;
    setCurrentTime(target);
    onTimeUpdate(target, true);
    if (v.paused) {
      void v.play().catch(() => undefined);
    }
  }, [duration, onTimeUpdate, resolveVideoDuration]);

  const behindLiveSec = isLive && duration > 0 ? Math.max(0, duration - currentTime) : 0;
  const isAtLiveEdge = isLive && behindLiveSec <= 15;

  const playedPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const bufferedPct = duration > 0 ? Math.min(100, (bufferedEnd / duration) * 100) : 0;

  return (
    <div
      ref={containerRef}
      className="relative w-full h-full max-lg:portrait:h-auto max-lg:portrait:flex max-lg:portrait:flex-col bg-black group select-none"
      onClick={() => {
        if (openMenu) setOpenMenu(null);
      }}
    >
      <div className="relative w-full h-full max-lg:portrait:h-auto max-lg:portrait:aspect-video bg-black">
        <video
          ref={videoRef}
          playsInline
          className="w-full h-full object-contain cursor-pointer"
          onPointerDown={(e) => {
            lastPointerTypeRef.current = e.pointerType || 'mouse';
          }}
          onClick={(e) => {
            e.stopPropagation();
            if (openMenu) {
              setOpenMenu(null);
              return;
            }
            if (lastPointerTypeRef.current === 'touch') {
              if (touchOverlayVisible && playing) {
                clearTouchHideTimer();
                setTouchOverlayVisible(false);
              } else {
                showTouchOverlay(playing);
              }
            } else {
              togglePlay();
            }
          }}
          onPlay={(e) => {
            setPlaying(true);
            onTimeUpdate(e.currentTarget.currentTime, true);
          }}
          onPause={(e) => {
            setPlaying(false);
            onTimeUpdate(e.currentTarget.currentTime, false);
          }}
          onLoadedMetadata={(e) => {
            const d = resolveVideoDuration(e.currentTarget);
            if (d > 0) {
              setDuration(d);
              onDuration?.(d);
            }
          }}
          onDurationChange={(e) => {
            const d = resolveVideoDuration(e.currentTarget);
            if (d > 0) {
              setDuration(d);
              onDuration?.(d);
            }
          }}
          onProgress={(e) => {
            const v = e.currentTarget;
            if (v.buffered.length > 0) {
              setBufferedEnd(v.buffered.end(v.buffered.length - 1));
            }
            if (isLive) {
              const d = resolveVideoDuration(v);
              if (d > 0) setDuration(d);
            }
          }}
          onTimeUpdate={(e) => {
            const v = e.currentTarget;
            const t = v.currentTime;
            setCurrentTime(t);
            if (isLive) {
              const d = resolveVideoDuration(v);
              if (d > 0) setDuration(d);
            }
            onTimeUpdate(t, !v.paused);
          }}
        />

        {/* Centered video overlay: 3-button skip/play overlay on touch/mobile, Play button on desktop when paused */}
        {!hlsError && (touchOverlayVisible || !playing) && (
          <div
            onClick={(e) => {
              e.stopPropagation();
              if (touchOverlayVisible && playing) {
                clearTouchHideTimer();
                setTouchOverlayVisible(false);
              }
            }}
            className={`absolute inset-0 z-10 flex items-center justify-center transition-opacity ${
              touchOverlayVisible
                ? 'bg-black/35'
                : 'pointer-events-none bg-transparent'
            }`}
          >
            {/* Mobile / Touch 3-button overlay (-10s, Play/Pause, +10s) */}
            <div
              className={`${
                touchOverlayVisible ? 'flex' : 'flex lg:hidden'
              } items-center gap-6 sm:gap-8 pointer-events-auto`}
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  seekBy(-SEEK_STEP_SEC);
                  showTouchOverlay(playing);
                }}
                aria-label={`Back ${SEEK_STEP_SEC} seconds`}
                className="w-11 h-11 rounded-full bg-black/60 hover:bg-black/80 active:scale-95 border border-white/20 text-white flex items-center justify-center shadow-xl backdrop-blur-sm transition-transform cursor-pointer"
              >
                <SeekBack10Icon className="w-6 h-6" />
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  togglePlay();
                  if (lastPointerTypeRef.current === 'touch') {
                    showTouchOverlay(!playing);
                  }
                }}
                aria-label={playing ? 'Pause video' : 'Play video'}
                className="w-14 h-14 rounded-full bg-black/65 hover:bg-black/80 active:scale-95 border border-[#53FC18]/60 text-[#53FC18] flex items-center justify-center shadow-2xl backdrop-blur-sm transition-transform cursor-pointer"
              >
                {playing ? (
                  <Pause className="w-6 h-6 fill-current" />
                ) : (
                  <Play className="w-6 h-6 ml-0.5 fill-current" />
                )}
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  seekBy(SEEK_STEP_SEC);
                  showTouchOverlay(playing);
                }}
                aria-label={`Forward ${SEEK_STEP_SEC} seconds`}
                className="w-11 h-11 rounded-full bg-black/60 hover:bg-black/80 active:scale-95 border border-white/20 text-white flex items-center justify-center shadow-xl backdrop-blur-sm transition-transform cursor-pointer"
              >
                <SeekForward10Icon className="w-6 h-6" />
              </button>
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
                className="hidden lg:flex pointer-events-auto w-14 h-14 rounded-full bg-black/65 hover:bg-black/80 border border-[#53FC18]/60 text-[#53FC18] items-center justify-center shadow-2xl backdrop-blur-sm transition-transform hover:scale-105 cursor-pointer"
              >
                <Play className="w-6 h-6 ml-0.5 fill-current" />
              </button>
            )}
          </div>
        )}

        {hlsError && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/80 p-4 text-center">
            <p className="text-xs text-red-300">{hlsError}</p>
          </div>
        )}
      </div>

      {/* YouTube-like overlay control bar (sits below video on mobile portrait) */}
      <div
        onClick={(e) => e.stopPropagation()}
        className={`absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/95 via-black/60 to-transparent px-3.5 pb-3 pt-10 transition-opacity duration-200 max-lg:portrait:static max-lg:portrait:bg-none max-lg:portrait:bg-[#0d0e11] max-lg:portrait:border-t max-lg:portrait:border-zinc-800/80 max-lg:portrait:px-3 max-lg:portrait:pt-1 max-lg:portrait:pb-2 max-lg:portrait:opacity-100 ${
          openMenu || !playing || touchOverlayVisible ? 'opacity-100' : 'opacity-100 sm:opacity-0 sm:group-hover:opacity-100'
        }`}
      >
        {/* Interactive Chapter-Segmented Seekbar */}
        <div
          ref={seekbarRef}
          onPointerMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            if (rect.width > 0) {
              setHoverPct(Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)));
            }
          }}
          onPointerLeave={() => setHoverPct(null)}
          onPointerDown={(e) => {
            draggingRef.current = true;
            seekFromClientX(e.clientX);
          }}
          className="relative py-2.5 mb-1 cursor-pointer touch-none group/bar"
        >
          {/* Floating Thumbnail + Chapter + Timestamp Tooltip */}
          {hoverPct !== null && hoverTimeSec !== null && (
            <SeekbarTooltip
              hoverPct={hoverPct}
              hoverTimeSec={hoverTimeSec}
              duration={duration}
              hoverChapter={hoverChapter}
              thumbnailTemplate={thumbnailTemplate}
              thumbnailDurationSec={thumbnailDurationSec}
            />
          )}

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
              className="absolute inset-y-0 left-0 bg-[#53FC18]"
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
            className="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-[#53FC18] shadow-[0_0_8px_rgba(83,252,24,0.8)] scale-0 max-lg:portrait:scale-100 group-hover/bar:scale-100 transition-transform"
          />
        </div>

        {/* Bottom Controls Row */}
        <div className="flex items-center justify-between text-xs text-zinc-200">
          <div className="flex items-center gap-3">
            <button onClick={togglePlay} className="hover:text-white cursor-pointer" title="Play/Pause (Space)">
              {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => seekBy(-SEEK_STEP_SEC)}
              className="hidden lg:inline-flex items-center justify-center hover:text-white cursor-pointer"
              title={`Back ${SEEK_STEP_SEC}s (J)`}
              aria-label={`Back ${SEEK_STEP_SEC} seconds`}
            >
              <SeekBack10Icon className="w-[18px] h-[18px]" />
            </button>

            <button
              type="button"
              onClick={() => seekBy(SEEK_STEP_SEC)}
              className="hidden lg:inline-flex items-center justify-center hover:text-white cursor-pointer"
              title={`Forward ${SEEK_STEP_SEC}s (L)`}
              aria-label={`Forward ${SEEK_STEP_SEC} seconds`}
            >
              <SeekForward10Icon className="w-[18px] h-[18px]" />
            </button>

            <div className="flex items-center gap-1.5 group/vol">
              <button onClick={toggleMute} className="hover:text-white cursor-pointer" title="Mute (M)">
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
                  if (videoRef.current) {
                    videoRef.current.volume = val;
                    videoRef.current.muted = val === 0;
                    setMuted(val === 0);
                  }
                }}
                className="w-16 accent-[#53FC18] h-1 cursor-pointer hidden sm:block"
              />
            </div>

            {isLive ? (
              <button
                type="button"
                onClick={jumpToLive}
                className="inline-flex items-center gap-1.5 font-mono text-[11px] px-1.5 py-0.5 rounded hover:bg-white/10 transition-colors cursor-pointer"
                title={isAtLiveEdge ? 'Watching live' : 'Jump to live edge'}
              >
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    isAtLiveEdge ? 'bg-red-500 shadow-[0_0_6px_rgba(239,68,68,0.9)]' : 'bg-zinc-500'
                  }`}
                />
                <span className={isAtLiveEdge ? 'text-white font-semibold' : 'text-zinc-400 font-semibold'}>
                  LIVE
                </span>
                {!isAtLiveEdge && duration > 0 && (
                  <span className="text-zinc-300">-{formatHMS(behindLiveSec)}</span>
                )}
              </button>
            ) : (
              <span className="font-mono text-[11px] text-zinc-300">
                {formatHMS(currentTime)} / {formatHMS(duration)}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 relative">
            {/* Subtitles / CC Dropdown */}
            {subtitleTracks.length > 0 && (
              <div className="relative">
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
                    <span className="absolute bottom-0.5 inset-x-1.5 h-[2px] rounded-full bg-[#53FC18]" />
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
                      {selectedSubtitle === -1 && <Check className="w-3.5 h-3.5 text-[#53FC18]" />}
                    </button>
                    {subtitleTracks.map((tr) => (
                      <button
                        key={tr.index}
                        onClick={() => selectSubtitle(tr.index)}
                        className="w-full px-2.5 py-1.5 text-left text-xs hover:bg-white/10 flex items-center justify-between text-zinc-200 cursor-pointer"
                      >
                        <span>{tr.label}</span>
                        {selectedSubtitle === tr.index && <Check className="w-3.5 h-3.5 text-[#53FC18]" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Playback Speed Dropdown */}
            <div className="relative">
              <button
                onClick={() => setOpenMenu((m) => (m === 'speed' ? null : 'speed'))}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-mono cursor-pointer transition-colors ${
                  openMenu === 'speed' ? 'bg-white/25 text-white' : 'bg-white/10 hover:bg-white/20 text-zinc-200'
                }`}
                title="Playback speed"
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
                      {rate === opt && <Check className="w-3.5 h-3.5 text-[#53FC18]" />}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Quality Dropdown */}
            {levels.length > 0 && (
              <div className="relative">
                <button
                  onClick={() => setOpenMenu((m) => (m === 'quality' ? null : 'quality'))}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] cursor-pointer transition-colors ${
                    openMenu === 'quality' ? 'bg-white/25 text-white' : 'bg-white/10 hover:bg-white/20 text-zinc-200'
                  }`}
                  title="Video quality"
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
                      {selectedLevel === -1 && <Check className="w-3.5 h-3.5 text-[#53FC18]" />}
                    </button>
                    {levels.map((lvl) => (
                      <button
                        key={lvl.index}
                        onClick={() => selectQuality(lvl.index)}
                        className="w-full px-2.5 py-1.5 text-left text-xs hover:bg-white/10 flex items-center justify-between text-zinc-200 cursor-pointer"
                      >
                        <span>{lvl.label}</span>
                        {selectedLevel === lvl.index && <Check className="w-3.5 h-3.5 text-[#53FC18]" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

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
    </div>
  );
});
