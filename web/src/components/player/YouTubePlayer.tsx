import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Check, Gauge, Maximize, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import type { Chapter } from '../../api/client';
import { formatHMS, subjectColor } from '../../lib/format';
import { findActiveChapterIndex } from '../chapters/ChapterPanel';
import type { PlayerHandle, PlayerProps } from './types';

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
  getVideoLoadedFraction?: () => number;
  mute?: () => void;
  unMute?: () => void;
  isMuted?: () => boolean;
  setVolume?: (volume: number) => void;
  getVolume?: () => number;
  setPlaybackRate?: (rate: number) => void;
  getPlaybackRate?: () => number;
  getAvailablePlaybackRates?: () => number[];
  destroy: () => void;
}

interface YouTubePlayerProps extends PlayerProps {
  chapters?: Chapter[];
  customControls?: boolean;
}

const DEFAULT_SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

let ytApiPromise: Promise<void> | null = null;

function loadYouTubeAPI(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve();
  if (ytApiPromise) return ytApiPromise;
  ytApiPromise = new Promise<void>((resolve) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve();
    };
    const tag = document.createElement('script');
    tag.src = 'https://www.youtube.com/iframe_api';
    document.head.appendChild(tag);
  });
  return ytApiPromise;
}

export const YouTubePlayer = forwardRef<PlayerHandle, YouTubePlayerProps>(function YouTubePlayer(
  { externalId, initialTimeSec = 0, chapters = [], customControls = false, onTimeUpdate, onDuration },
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
  const [rate, setRate] = useState(1);
  const [speedOptions, setSpeedOptions] = useState<number[]>(DEFAULT_SPEED_OPTIONS);
  const [openMenu, setOpenMenu] = useState<'speed' | null>(null);
  const [hoverPct, setHoverPct] = useState<number | null>(null);
  const [controlsVisible, setControlsVisible] = useState(true);
  const hideTimerRef = useRef<number | null>(null);

  useImperativeHandle(ref, () => ({
    seekTo(seconds: number) {
      playerRef.current?.seekTo(seconds, true);
      setCurrentTime(seconds);
      const isPlaying = playerRef.current?.getPlayerState?.() === 1;
      timeCbRef.current(seconds, isPlaying);
    },
    getCurrentTime() {
      return playerRef.current?.getCurrentTime?.() ?? 0;
    },
  }));

  useEffect(() => {
    let cancelled = false;
    let pollTimer: number | null = null;

    loadYouTubeAPI().then(() => {
      if (cancelled || !iframeHostRef.current || !window.YT?.Player) return;

      iframeHostRef.current.innerHTML = '';
      const mount = document.createElement('div');
      iframeHostRef.current.appendChild(mount);

      const playerVars: Record<string, string | number> = {
        autoplay: 1,
        rel: 0,
        modestbranding: 1,
        start: Math.floor(initialTimeSec),
        origin: window.location.origin,
      };
      if (customControls) {
        playerVars.controls = 0;
        playerVars.disablekb = 1;
        playerVars.fs = 0;
        playerVars.iv_load_policy = 3;
      }

      const player = new window.YT.Player(mount, {
        videoId: externalId,
        playerVars,
        events: {
          onReady: (e) => {
            if (cancelled) return;
            const dur = e.target.getDuration?.() ?? 0;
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
            if (typeof e.target.getPlaybackRate === 'function') {
              setRate(e.target.getPlaybackRate() || 1);
            }
            const avail = e.target.getAvailablePlaybackRates?.();
            if (avail && avail.length > 0) {
              setSpeedOptions(avail);
            }
            if (initialTimeSec > 0) {
              setCurrentTime(initialTimeSec);
              timeCbRef.current(initialTimeSec, false);
            }
          },
          onStateChange: (e) => {
            if (cancelled) return;
            const isPlaying = e.data === 1;
            setPlaying(isPlaying);
            const cur = e.target.getCurrentTime?.() ?? 0;
            setCurrentTime(cur);
            timeCbRef.current(cur, isPlaying);
            const dur = e.target.getDuration?.() ?? 0;
            if (dur > 0) {
              setDuration(dur);
              durCbRef.current?.(dur);
            }
          },
        },
      });

      playerRef.current = player;

      pollTimer = window.setInterval(() => {
        if (!playerRef.current) return;
        const cur = playerRef.current.getCurrentTime?.();
        const state = playerRef.current.getPlayerState?.();
        const isPlaying = state === 1;
        if (typeof cur === 'number' && !Number.isNaN(cur)) {
          if (!draggingRef.current) {
            setCurrentTime(cur);
          }
          timeCbRef.current(cur, isPlaying);
        }
        const frac = playerRef.current.getVideoLoadedFraction?.();
        if (typeof frac === 'number' && !Number.isNaN(frac)) {
          setBufferedPct(Math.min(100, Math.max(0, frac * 100)));
        }
      }, 250);
    });

    return () => {
      cancelled = true;
      if (pollTimer !== null) window.clearInterval(pollTimer);
      playerRef.current?.destroy?.();
      playerRef.current = null;
    };
  }, [externalId, initialTimeSec, customControls]);

  const bumpControlsVisibility = useCallback(() => {
    setControlsVisible(true);
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
    }
    hideTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false);
    }, 2500);
  }, []);

  useEffect(() => {
    return () => {
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
      }
    };
  }, []);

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

  const toggleFullscreen = useCallback(() => {
    if (!wrapperRef.current) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void wrapperRef.current.requestFullscreen();
    }
  }, []);

  const seekBy = useCallback(
    (deltaSec: number) => {
      const p = playerRef.current;
      if (!p) return;
      const cur = p.getCurrentTime?.() ?? currentTime;
      const next = Math.min(duration > 0 ? duration : Infinity, Math.max(0, cur + deltaSec));
      p.seekTo(next, true);
      setCurrentTime(next);
      timeCbRef.current(next, p.getPlayerState?.() === 1);
    },
    [currentTime, duration]
  );

  // Keyboard shortcuts only when Beta customControls is enabled
  useEffect(() => {
    if (!customControls) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (!playerRef.current) return;

      switch (e.key.toLowerCase()) {
        case ' ':
        case 'k':
          e.preventDefault();
          togglePlay();
          bumpControlsVisibility();
          break;
        case 'arrowleft':
          e.preventDefault();
          seekBy(-5);
          bumpControlsVisibility();
          break;
        case 'arrowright':
          e.preventDefault();
          seekBy(5);
          bumpControlsVisibility();
          break;
        case 'j':
          e.preventDefault();
          seekBy(-10);
          bumpControlsVisibility();
          break;
        case 'l':
          e.preventDefault();
          seekBy(10);
          bumpControlsVisibility();
          break;
        case 'm':
          e.preventDefault();
          toggleMute();
          bumpControlsVisibility();
          break;
        case 'f':
          e.preventDefault();
          toggleFullscreen();
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [customControls, togglePlay, toggleMute, toggleFullscreen, seekBy, bumpControlsVisibility]);

  const seekFromClientX = useCallback(
    (clientX: number, commit: boolean) => {
      const bar = seekbarRef.current;
      const p = playerRef.current;
      if (!bar || !p || duration <= 0) return;
      const rect = bar.getBoundingClientRect();
      const pct = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      const sec = pct * duration;
      setCurrentTime(sec);
      p.seekTo(sec, commit);
      timeCbRef.current(sec, p.getPlayerState?.() === 1);
    },
    [duration]
  );

  useEffect(() => {
    if (!customControls) return;
    const onMove = (e: MouseEvent) => {
      if (draggingRef.current) seekFromClientX(e.clientX, false);
    };
    const onUp = (e: MouseEvent) => {
      if (draggingRef.current) {
        draggingRef.current = false;
        seekFromClientX(e.clientX, true);
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [customControls, seekFromClientX]);

  const selectSpeed = (nextRate: number) => {
    playerRef.current?.setPlaybackRate?.(nextRate);
    setRate(nextRate);
    setOpenMenu(null);
  };

  const hoverTimeSec = hoverPct !== null && duration > 0 ? hoverPct * duration : null;
  const hoverChapter = useMemo(() => {
    if (hoverTimeSec === null || chapters.length === 0) return null;
    const idx = findActiveChapterIndex(chapters, hoverTimeSec);
    return idx >= 0 ? chapters[idx] : null;
  }, [hoverTimeSec, chapters]);

  const playedPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const showOverlayBar = !playing || openMenu !== null || controlsVisible || hoverPct !== null;

  return (
    <div
      ref={wrapperRef}
      onMouseMove={customControls ? bumpControlsVisibility : undefined}
      onClick={() => {
        if (openMenu) setOpenMenu(null);
      }}
      className="relative w-full h-full bg-black select-none overflow-hidden"
    >
      <div
        ref={iframeHostRef}
        className={`w-full h-full bg-black [&>iframe]:w-full [&>iframe]:h-full ${
          customControls ? 'pointer-events-none' : ''
        }`}
      />

      {customControls && (
        <>
          {/* Click / Double-click surface over iframe */}
          <div
            onClick={(e) => {
              e.stopPropagation();
              if (openMenu) {
                setOpenMenu(null);
              } else {
                togglePlay();
                bumpControlsVisibility();
              }
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
              toggleFullscreen();
            }}
            className="absolute inset-0 z-10 cursor-pointer"
          />

          {/* Custom Controls Overlay */}
          <div
            onClick={(e) => e.stopPropagation()}
            className={`absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/95 via-black/65 to-transparent px-3.5 pb-3 pt-10 transition-opacity duration-200 ${
              showOverlayBar ? 'opacity-100' : 'opacity-0 pointer-events-none'
            }`}
          >
            {/* Interactive Chapter-Segmented Seekbar */}
            <div
              ref={seekbarRef}
              onMouseMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                if (rect.width > 0) {
                  setHoverPct(Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)));
                }
              }}
              onMouseLeave={() => setHoverPct(null)}
              onMouseDown={(e) => {
                draggingRef.current = true;
                seekFromClientX(e.clientX, false);
              }}
              className="relative py-2.5 mb-1 cursor-pointer group/bar"
            >
              {/* Floating Chapter + Timestamp Tooltip */}
              {hoverPct !== null && hoverTimeSec !== null && (
                <div
                  style={{
                    left: `${Math.min(90, Math.max(10, hoverPct * 100))}%`,
                  }}
                  className="pointer-events-none absolute bottom-7 -translate-x-1/2 z-30 flex flex-col items-center"
                >
                  <div className="max-w-[260px] rounded-lg bg-[#111318]/95 border border-zinc-700/90 px-2.5 py-1.5 shadow-xl text-center backdrop-blur">
                    {hoverChapter && (
                      <div className="mb-1 space-y-0.5">
                        {hoverChapter.subject && (
                          <span
                            className={`inline-block px-1.5 py-0 rounded border text-[10px] font-medium ${subjectColor(
                              hoverChapter.subject
                            )}`}
                          >
                            {hoverChapter.subject}
                          </span>
                        )}
                        <p className="text-[11px] font-medium text-white leading-snug line-clamp-2">
                          {hoverChapter.topic}
                        </p>
                      </div>
                    )}
                    <span className="font-mono text-[11px] text-zinc-200 font-semibold">
                      {formatHMS(hoverTimeSec)}
                    </span>
                  </div>
                </div>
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
                  className="absolute inset-y-0 left-0 bg-[#FF0000]"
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
                className="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-[#FF0000] shadow-[0_0_8px_rgba(255,0,0,0.8)] scale-0 group-hover/bar:scale-100 transition-transform"
              />
            </div>

            {/* Bottom Controls Row */}
            <div className="flex items-center justify-between text-xs text-zinc-200">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={togglePlay}
                  className="hover:text-white cursor-pointer"
                  title="Play/Pause (Space)"
                >
                  {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                </button>

                <div className="flex items-center gap-1.5 group/vol">
                  <button
                    type="button"
                    onClick={toggleMute}
                    className="hover:text-white cursor-pointer"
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
                    className="w-16 accent-[#FF0000] h-1 cursor-pointer hidden sm:block"
                  />
                </div>

                <span className="font-mono text-[11px] text-zinc-300">
                  {formatHMS(currentTime)} / {formatHMS(duration)}
                </span>
              </div>

              <div className="flex items-center gap-2 relative">
                {/* Playback Speed Dropdown */}
                <div className="relative">
                  <button
                    type="button"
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
                      {speedOptions.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => selectSpeed(opt)}
                          className="w-full px-2.5 py-1.5 text-left text-xs hover:bg-white/10 flex items-center justify-between text-zinc-200 cursor-pointer"
                        >
                          <span>{opt === 1 ? '1x (Normal)' : `${opt}x`}</span>
                          {rate === opt && <Check className="w-3.5 h-3.5 text-[#FF0000]" />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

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
        </>
      )}
    </div>
  );
});
