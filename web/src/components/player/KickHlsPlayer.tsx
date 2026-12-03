import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import { Check, Gauge, Maximize, Pause, Play, Settings, Volume2, VolumeX } from 'lucide-react';
import type { Chapter } from '../../api/client';
import { formatHMS, subjectColor } from '../../lib/format';
import { findActiveChapterIndex } from '../chapters/ChapterPanel';
import type { PlayerHandle, PlayerProps } from './types';

interface KickHlsProps extends PlayerProps {
  chapters?: Chapter[];
}

interface QualityLevel {
  index: number;
  label: string;
  height: number;
  bitrate: number;
}

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

export const KickHlsPlayer = forwardRef<PlayerHandle, KickHlsProps>(function KickHlsPlayer(
  { playbackUrl, initialTimeSec = 0, chapters = [], onTimeUpdate, onDuration },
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

  // Menus
  const [openMenu, setOpenMenu] = useState<'quality' | 'speed' | null>(null);

  // Seekbar hover state
  const [hoverPct, setHoverPct] = useState<number | null>(null);
  const [hlsError, setHlsError] = useState<string | null>(null);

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
  }));

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !playbackUrl) return;

    let hls: Hls | null = null;
    setLevels([]);
    setSelectedLevel(-1);
    setActiveAutoLevel(-1);
    setHlsError(null);

    if (Hls.isSupported()) {
      hls = new Hls({ enableWorker: true });
      hlsRef.current = hls;
      hls.loadSource(playbackUrl);
      hls.attachMedia(video);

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
        if (initialTimeSec > 0) video.currentTime = initialTimeSec;
        void video.play().catch(() => undefined);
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
  }, [playbackUrl, initialTimeSec]);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      void v.play();
    } else {
      v.pause();
    }
  }, []);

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
          v.currentTime = Math.max(0, v.currentTime - 5);
          break;
        case 'arrowright':
          e.preventDefault();
          v.currentTime = Math.min(v.duration || Infinity, v.currentTime + 5);
          break;
        case 'j':
          e.preventDefault();
          v.currentTime = Math.max(0, v.currentTime - 10);
          break;
        case 'l':
          e.preventDefault();
          v.currentTime = Math.min(v.duration || Infinity, v.currentTime + 10);
          break;
        case 'm':
          e.preventDefault();
          toggleMute();
          break;
        case 'f':
          e.preventDefault();
          toggleFullscreen();
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePlay, toggleMute, toggleFullscreen]);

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

  const playedPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const bufferedPct = duration > 0 ? Math.min(100, (bufferedEnd / duration) * 100) : 0;

  return (
    <div
      ref={containerRef}
      className="relative w-full h-full bg-black group select-none"
      onClick={() => {
        if (openMenu) setOpenMenu(null);
      }}
    >
      <video
        ref={videoRef}
        playsInline
        className="w-full h-full object-contain cursor-pointer"
        onClick={(e) => {
          e.stopPropagation();
          if (openMenu) {
            setOpenMenu(null);
          } else {
            togglePlay();
          }
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d)) {
            setDuration(d);
            onDuration?.(d);
          }
        }}
        onProgress={(e) => {
          const v = e.currentTarget;
          if (v.buffered.length > 0) {
            setBufferedEnd(v.buffered.end(v.buffered.length - 1));
          }
        }}
        onTimeUpdate={(e) => {
          const t = e.currentTarget.currentTime;
          setCurrentTime(t);
          onTimeUpdate(t, !e.currentTarget.paused);
        }}
      />

      {/* Centered Play Button when paused (essential for mobile tap-to-play) */}
      {!playing && !hlsError && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            togglePlay();
          }}
          aria-label="Play video"
          className="absolute inset-0 m-auto w-14 h-14 rounded-full bg-black/65 hover:bg-black/80 border border-[#53FC18]/60 text-[#53FC18] flex items-center justify-center shadow-2xl backdrop-blur-sm transition-transform hover:scale-105 cursor-pointer z-10"
        >
          <Play className="w-6 h-6 ml-0.5 fill-current" />
        </button>
      )}

      {hlsError && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/80 p-4 text-center">
          <p className="text-xs text-red-300">{hlsError}</p>
        </div>
      )}

      {/* YouTube-like overlay control bar */}
      <div
        onClick={(e) => e.stopPropagation()}
        className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/95 via-black/60 to-transparent px-3.5 pb-3 pt-10 transition-opacity duration-200 ${
          openMenu || !playing ? 'opacity-100' : 'opacity-100 sm:opacity-0 sm:group-hover:opacity-100'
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
            className="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-[#53FC18] shadow-[0_0_8px_rgba(83,252,24,0.8)] scale-0 group-hover/bar:scale-100 transition-transform"
          />
        </div>

        {/* Bottom Controls Row */}
        <div className="flex items-center justify-between text-xs text-zinc-200">
          <div className="flex items-center gap-3">
            <button onClick={togglePlay} className="hover:text-white cursor-pointer" title="Play/Pause (Space)">
              {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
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

            <span className="font-mono text-[11px] text-zinc-300">
              {formatHMS(currentTime)} / {formatHMS(duration)}
            </span>
          </div>

          <div className="flex items-center gap-2 relative">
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
