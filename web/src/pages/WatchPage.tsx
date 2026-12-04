import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { ExternalLink, FileSpreadsheet, ListVideo, MessageSquare, SlidersHorizontal } from 'lucide-react';
import { api, type VODDetail } from '../api/client';
import { KickLogo, OmniVodsLogo, YouTubeLogo } from '../components/BrandLogos';
import { ActiveChapterBar, ChapterList } from '../components/chapters/ChapterPanel';
import { ChatReplay } from '../components/chat/ChatReplay';
import { KickHlsPlayer } from '../components/player/KickHlsPlayer';
import { preloadThumbnailSheet, resolveKickSpriteUrl } from '../components/player/SeekbarTooltip';
import type { PlayerHandle } from '../components/player/types';
import { YouTubePlayer } from '../components/player/YouTubePlayer';

const LS_YT_CUSTOM_PLAYER = 'omnivods:yt-custom-player';
const LS_CHAPTER_BAR_POS = 'omnivods:chapter-bar-pos';

function readStoredYtCustomPlayer(): boolean {
  try {
    return window.localStorage.getItem(LS_YT_CUSTOM_PLAYER) === 'true';
  } catch {
    return false;
  }
}

function readStoredChapterBarPos(): 'video' | 'sidebar' {
  try {
    return window.localStorage.getItem(LS_CHAPTER_BAR_POS) === 'sidebar' ? 'sidebar' : 'video';
  } catch {
    return 'video';
  }
}

export function WatchPage() {
  const { id } = useParams<{ id: string }>();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const hasExplicitTime = searchParams.has('t');
  const querySec = Number(searchParams.get('t') || '0') || 0;
  const preferKick = searchParams.get('player') === 'kick';
  const customUrl = searchParams.get('url');
  const customStartMsRaw = searchParams.get('startMs');
  const isCustomVod = id === 'custom' && Boolean(customUrl);

  const [vod, setVod] = useState<VODDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [startSec, setStartSec] = useState(querySec);
  const [currentTimeSec, setCurrentTimeSec] = useState(querySec);
  const [rightTab, setRightTab] = useState<'chat' | 'chapters'>('chat');
  const [ytCustomPlayer, setYtCustomPlayer] = useState<boolean>(readStoredYtCustomPlayer);
  const [chapterBarPos, setChapterBarPos] = useState<'video' | 'sidebar'>(readStoredChapterBarPos);
  const [kickThumbTemplate, setKickThumbTemplate] = useState<string | undefined>(undefined);
  const [kickThumbDurationSec, setKickThumbDurationSec] = useState<number | undefined>(undefined);

  const playerRef = useRef<PlayerHandle | null>(null);
  const durationRef = useRef<number>(0);
  const lastSavedSecRef = useRef<number>(0);
  const lastSaveTimeRef = useRef<number>(0);
  const latestSecRef = useRef<number>(0);
  const dirtyProgressRef = useRef<boolean>(false);

  useEffect(() => {
    if (!id) return;
    setLoading(true);
    setError(null);

    const applyDetail = (detail: VODDetail) => {
      setVod(detail);
      durationRef.current = detail.durationSec || 0;
      const canResume =
        !isCustomVod &&
        !hasExplicitTime &&
        detail.watchedSec > 5 &&
        (detail.durationSec <= 0 || detail.watchedSec < detail.durationSec - 30);
      const resumeAt = canResume ? detail.watchedSec : querySec;
      setStartSec(resumeAt);
      setCurrentTimeSec(resumeAt);
      latestSecRef.current = resumeAt;
      lastSavedSecRef.current = resumeAt;
      dirtyProgressRef.current = false;
    };

    if (isCustomVod && customUrl) {
      const preloaded = (location.state as { customVod?: VODDetail } | null)?.customVod;
      if (preloaded) {
        applyDetail(preloaded);
        setLoading(false);
        return;
      }
      const parsedStartMs = customStartMsRaw ? Number(customStartMsRaw) : undefined;
      api
        .resolveCustomVOD({
          url: customUrl,
          startMs: parsedStartMs && Number.isFinite(parsedStartMs) ? parsedStartMs : undefined,
        })
        .then(applyDetail)
        .catch((e) => setError(e instanceof Error ? e.message : 'Failed to load custom URL'))
        .finally(() => setLoading(false));
      return;
    }

    api
      .getVOD(id)
      .then(applyDetail)
      .catch((e) => setError(e instanceof Error ? e.message : 'Failed to load VOD'))
      .finally(() => setLoading(false));
  }, [id, isCustomVod, customUrl, customStartMsRaw, location.state, hasExplicitTime, querySec]);

  // Update browser tab title to match the current VOD
  useEffect(() => {
    if (vod?.title) {
      document.title = vod.date
        ? `${vod.title} (${vod.date}) — OmniVODs`
        : `${vod.title} — OmniVODs`;
    } else {
      document.title = 'OmniVODs';
    }
    return () => {
      document.title = 'OmniVODs';
    };
  }, [vod?.title, vod?.date]);

  const persistProgress = useCallback(
    (sec: number, force = false) => {
      if (!vod || isCustomVod || sec < 3) return;
      const now = Date.now();
      if (!force && (now - lastSaveTimeRef.current < 5000 || Math.abs(sec - lastSavedSecRef.current) < 3)) {
        return;
      }
      lastSaveTimeRef.current = now;
      lastSavedSecRef.current = sec;
      dirtyProgressRef.current = false;
      void api.updateVODProgress(vod.id, sec, durationRef.current);
    },
    [vod, isCustomVod]
  );

  // Flush final watch position on unmount or tab close only if local playback has unsaved progress.
  // A paused tab that already saved its position must not overwrite newer progress from another device.
  useEffect(() => {
    if (!vod || isCustomVod) return;
    const onHide = () => {
      if (
        dirtyProgressRef.current &&
        latestSecRef.current >= 3 &&
        Math.abs(latestSecRef.current - lastSavedSecRef.current) >= 1
      ) {
        dirtyProgressRef.current = false;
        lastSavedSecRef.current = latestSecRef.current;
        void api.updateVODProgress(vod.id, latestSecRef.current, durationRef.current);
      }
    };
    window.addEventListener('pagehide', onHide);
    return () => {
      window.removeEventListener('pagehide', onHide);
      onHide();
    };
  }, [vod]);

  const handleTimeUpdate = useCallback(
    (sec: number, playing: boolean) => {
      setCurrentTimeSec(sec);
      latestSecRef.current = sec;
      const delta = Math.abs(sec - lastSavedSecRef.current);
      if (playing) {
        if (delta >= 1) {
          dirtyProgressRef.current = true;
        }
        persistProgress(sec, false);
      } else if (dirtyProgressRef.current || delta >= 3) {
        persistProgress(sec, true);
      }
    },
    [persistProgress]
  );

  const handleDuration = useCallback((dur: number) => {
    if (dur > 0) durationRef.current = Math.floor(dur);
  }, []);

  const handleSeek = useCallback(
    (sec: number) => {
      playerRef.current?.seekTo(sec);
      setCurrentTimeSec(sec);
      latestSecRef.current = sec;
      persistProgress(sec, true);
    },
    [persistProgress]
  );

  const handleSaveSync = useCallback(
    async (payload: { manualOffsetSec?: number; manualStartMs?: number; clearManual?: boolean }) => {
      if (!vod) return;
      if (isCustomVod) {
        setVod((prev) => {
          if (!prev) return prev;
          const nextManualStart = payload.clearManual
            ? undefined
            : payload.manualStartMs !== undefined
              ? payload.manualStartMs
              : prev.manualStartMs;
          const nextOffset =
            payload.manualOffsetSec !== undefined ? payload.manualOffsetSec : prev.manualOffsetSec;
          const base = nextManualStart ?? prev.kickStartMs ?? prev.sheetStartMs;
          const startTimeSource: VODDetail['startTimeSource'] =
            nextManualStart !== undefined
              ? 'manual'
              : prev.kickStartMs !== undefined
                ? 'kick'
                : prev.sheetStartMs !== undefined
                  ? 'sheet'
                  : 'none';
          return {
            ...prev,
            manualStartMs: nextManualStart,
            manualOffsetSec: nextOffset,
            chatStartMs: base !== undefined ? base + nextOffset * 1000 : undefined,
            startTimeSource,
          };
        });
        return;
      }
      const updated = await api.updateVODSync(vod.id, payload);
      setVod(updated);
    },
    [vod, isCustomVod]
  );

  const toggleChapterBarPos = useCallback(() => {
    setChapterBarPos((prev) => {
      const next = prev === 'video' ? 'sidebar' : 'video';
      try {
        window.localStorage.setItem(LS_CHAPTER_BAR_POS, next);
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const useKickPlayer = Boolean(vod && (vod.source === 'kick' || (preferKick && vod.linkedKick)));
  const kickUUID = vod ? (vod.source === 'kick' ? vod.externalId : vod.linkedKick?.uuid ?? '') : '';
  const staticKickUrl = vod ? (vod.source === 'kick' ? vod.playbackUrl : vod.linkedKick?.sourceUrl) : undefined;
  const kickPlaybackUrl =
    staticKickUrl ||
    (useKickPlayer && kickUUID ? `/api/kick/${encodeURIComponent(kickUUID)}/manifest.m3u8` : undefined);
  const needsSeekbarThumbnails = Boolean(
    kickUUID && !kickUUID.startsWith('hls-') && (useKickPlayer || ytCustomPlayer)
  );

  useEffect(() => {
    setKickThumbTemplate(undefined);
    setKickThumbDurationSec(undefined);
    if (!needsSeekbarThumbnails || !kickUUID) return;

    let cancelled = false;
    api
      .getKickPlayback(kickUUID)
      .then((info) => {
        if (cancelled) return;
        if (info.thumbnailTemplate) {
          setKickThumbTemplate(info.thumbnailTemplate);
          setKickThumbDurationSec(info.durationSec || vod?.linkedKick?.durationSec || vod?.durationSec);
          preloadThumbnailSheet(resolveKickSpriteUrl(info.thumbnailTemplate, 0));
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [kickUUID, needsSeekbarThumbnails, vod?.linkedKick?.durationSec, vod?.durationSec]);

  if (loading) {
    return (
      <div className="h-screen bg-[#0b0c0e] text-zinc-400 flex items-center justify-center text-sm">
        Loading VOD...
      </div>
    );
  }

  if (error || !vod) {
    return (
      <div className="h-screen bg-[#0b0c0e] text-zinc-300 flex flex-col items-center justify-center gap-3">
        <p className="text-red-400">{error || 'VOD not found'}</p>
        <Link to="/" className="text-sky-400 hover:underline text-sm">
          Back to library
        </Link>
      </div>
    );
  }

  return (
    <div className="h-screen flex flex-col bg-[#0b0c0e] text-[#e4e6eb] overflow-hidden">
      {/* Compact Top Bar */}
      <header className="h-11 shrink-0 bg-[#111216] border-b border-zinc-800/90 px-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <Link
            to="/"
            className="inline-flex items-center gap-2 text-xs text-zinc-300 hover:text-white shrink-0 group"
            title="Back to OmniVODs library"
          >
            <OmniVodsLogo className="w-6 h-6 shrink-0 transition-transform duration-200 group-hover:scale-105" />
            <span className="hidden sm:inline font-semibold tracking-tight">
              Omni<span className="text-sky-400">VODs</span>
            </span>
          </Link>
          <span className="text-zinc-700">/</span>
          <h1 className="text-sm font-semibold text-zinc-100 truncate">{vod.title}</h1>
          {vod.date && <span className="text-xs text-zinc-500 shrink-0 hidden md:inline">{vod.date}</span>}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!isCustomVod && (
            <a
              href={vod.sheetUrl || 'https://drive.google.com/drive/folders/1aRv251i5bZIk223SDssmdvksKvrEYHdK'}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-zinc-800/80 hover:bg-zinc-700 text-xs text-zinc-200"
              title={vod.sheetUrl ? 'Open this VOD section in the LWOD Google Sheet' : 'Open the LWOD Google Drive archive'}
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
              <span className="hidden sm:inline">LWOD</span>
            </a>
          )}
          {vod.source === 'youtube' && !useKickPlayer && (
            <button
              type="button"
              onClick={() => {
                setStartSec(latestSecRef.current);
                setYtCustomPlayer((prev) => {
                  const next = !prev;
                  try {
                    window.localStorage.setItem(LS_YT_CUSTOM_PLAYER, String(next));
                  } catch {
                    // ignore
                  }
                  return next;
                });
              }}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border text-xs transition-colors cursor-pointer ${
                ytCustomPlayer
                  ? 'bg-red-500/20 border-red-500/40 text-red-200 hover:bg-red-500/25'
                  : 'bg-zinc-800/80 border-transparent text-zinc-300 hover:bg-zinc-700'
              }`}
              title={
                ytCustomPlayer
                  ? 'Disable Beta custom YouTube controls (revert to default YouTube embed)'
                  : 'Enable Beta custom YouTube controls with chapter seekbar'
              }
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Custom Player</span>
              <span
                className={`px-1 py-0 rounded text-[9px] font-semibold uppercase tracking-wider ${
                  ytCustomPlayer ? 'bg-red-500/40 text-white' : 'bg-zinc-700 text-zinc-300'
                }`}
              >
                Beta
              </span>
            </button>
          )}
          {useKickPlayer && kickUUID && !kickUUID.startsWith('hls-') ? (
            <a
              href={`https://kick.com/${encodeURIComponent(vod.linkedKick?.slug || 'destiny')}/videos/${encodeURIComponent(kickUUID)}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-zinc-800/80 hover:bg-zinc-700 text-xs text-zinc-200"
              title="Open this VOD on Kick.com"
            >
              <ExternalLink className="w-3.5 h-3.5 text-zinc-400" />
              <span className="hidden sm:inline">Kick</span>
            </a>
          ) : (
            !useKickPlayer &&
            vod.source === 'youtube' && (
              <a
                href={`https://youtu.be/${encodeURIComponent(vod.externalId)}?t=${Math.floor(currentTimeSec)}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-zinc-800/80 hover:bg-zinc-700 text-xs text-zinc-200"
                title="Open this video on YouTube at the current timestamp"
              >
                <ExternalLink className="w-3.5 h-3.5 text-zinc-400" />
                <span className="hidden sm:inline">YouTube</span>
              </a>
            )
          )}
          {vod.source === 'youtube' && vod.linkedKick && (
            <button
              onClick={() => {
                setStartSec(latestSecRef.current);
                setSearchParams(
                  (prev) => {
                    const next = new URLSearchParams(prev);
                    if (preferKick) {
                      next.delete('player');
                    } else {
                      next.set('player', 'kick');
                    }
                    return next;
                  },
                  { replace: true }
                );
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 cursor-pointer"
              title="Toggle between OmniBased YouTube and matched Kick VOD"
            >
              {preferKick ? (
                <YouTubeLogo className="w-4 h-3 shrink-0" />
              ) : (
                <KickLogo className="w-3.5 h-3.5 shrink-0" />
              )}
              {preferKick ? 'Switch to YouTube' : 'Switch to Kick'}
            </button>
          )}
        </div>
      </header>

      {/* Main Theater Split */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0">
        {/* Left: Player + Active Chapter Bar */}
        <div className="flex-1 flex flex-col min-w-0 bg-black">
          <div className="flex-1 min-h-[240px] relative">
            {!useKickPlayer ? (
              <YouTubePlayer
                ref={playerRef}
                externalId={vod.externalId}
                initialTimeSec={startSec}
                chapters={isCustomVod ? [] : vod.chapters}
                customControls={ytCustomPlayer}
                thumbnailTemplate={kickThumbTemplate}
                thumbnailDurationSec={kickThumbDurationSec}
                onTimeUpdate={handleTimeUpdate}
                onDuration={handleDuration}
              />
            ) : kickPlaybackUrl ? (
              <KickHlsPlayer
                ref={playerRef}
                externalId={kickUUID}
                playbackUrl={kickPlaybackUrl}
                initialTimeSec={startSec}
                chapters={isCustomVod ? [] : vod.chapters}
                thumbnailTemplate={kickThumbTemplate}
                thumbnailDurationSec={kickThumbDurationSec}
                onTimeUpdate={handleTimeUpdate}
                onDuration={handleDuration}
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center gap-3 p-6 text-center text-sm text-zinc-300">
                <p className="text-zinc-400">Could not resolve Kick HLS playback URL.</p>
                <a
                  href={`https://kick.com/destiny/videos/${encodeURIComponent(kickUUID)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#53FC18] text-black font-semibold text-xs hover:opacity-90"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Open VOD on Kick.com
                </a>
              </div>
            )}
          </div>

          {!isCustomVod && chapterBarPos === 'video' && (
            <ActiveChapterBar
              chapters={vod.chapters}
              currentTimeSec={currentTimeSec}
              durationSec={vod.durationSec || kickThumbDurationSec || 0}
              onTogglePosition={toggleChapterBarPos}
              onSeek={handleSeek}
            />
          )}
        </div>

        {/* Right: DGG Chat Replay + Chapters Tabs */}
        <aside className="w-full lg:w-[370px] xl:w-[400px] h-[45vh] lg:h-auto shrink-0 border-t lg:border-t-0 lg:border-l border-zinc-800/90 flex flex-col min-h-0 bg-[#0e0f12]">
          {!isCustomVod && chapterBarPos === 'sidebar' && (
            <ActiveChapterBar
              chapters={vod.chapters}
              currentTimeSec={currentTimeSec}
              durationSec={vod.durationSec || kickThumbDurationSec || 0}
              compact
              onTogglePosition={toggleChapterBarPos}
              onSeek={handleSeek}
            />
          )}
          {!isCustomVod && (
            <div className="flex border-b border-zinc-800/90 bg-[#13151a] shrink-0 text-xs font-medium">
              <button
                onClick={() => setRightTab('chat')}
                className={`flex-1 py-2.5 inline-flex items-center justify-center gap-1.5 border-b-2 transition-colors cursor-pointer ${
                  rightTab === 'chat'
                    ? 'border-sky-400 text-white'
                    : 'border-transparent text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" />
                DGG Chat
              </button>
              <button
                onClick={() => setRightTab('chapters')}
                className={`flex-1 py-2.5 inline-flex items-center justify-center gap-1.5 border-b-2 transition-colors cursor-pointer ${
                  rightTab === 'chapters'
                    ? 'border-sky-400 text-white'
                    : 'border-transparent text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <ListVideo className="w-3.5 h-3.5" />
                Chapters ({vod.chapters.length})
              </button>
            </div>
          )}

          <div className="flex-1 min-h-0">
            <div className={isCustomVod || rightTab === 'chat' ? 'h-full' : 'hidden'}>
              <ChatReplay
                vodId={vod.id}
                vodDate={vod.date}
                chatStartMs={vod.chatStartMs}
                startTimeSource={vod.startTimeSource}
                manualOffsetSec={vod.manualOffsetSec}
                currentTimeSec={currentTimeSec}
                onSeekToTime={handleSeek}
                onSaveSync={handleSaveSync}
              />
            </div>
            {!isCustomVod && (
              <div className={rightTab === 'chapters' ? 'h-full' : 'hidden'}>
                <ChapterList
                  chapters={vod.chapters}
                  currentTimeSec={currentTimeSec}
                  isOpen={rightTab === 'chapters'}
                  onSeek={(sec) => {
                    handleSeek(sec);
                  }}
                />
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
