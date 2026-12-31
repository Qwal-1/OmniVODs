import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ExternalLink, RotateCcw } from 'lucide-react';
import { api, type VODDetail } from '../api/client';
import { ChatReplay } from '../components/chat/ChatReplay';
import { findActiveChapterIndex } from '../components/chapters/ChapterPanel';
import { ClipDialog, ClipStage } from '../components/clip/ClipDialog';
import { ClipPlayer } from '../components/clip/ClipPlayer';
import type { PlayerHandle } from '../components/player/types';
import { readTvChatLayout } from '../components/tv/TvWatchOverlay';
import { WatchSidebar } from '../components/watch/WatchSidebar';
import { WatchSkeleton } from '../components/watch/WatchSkeleton';
import { WatchTopBar } from '../components/watch/WatchTopBar';
import { useAuth } from '../context/AuthContext';
import { useTvMode } from '../context/TvModeContext';
import { MIN_CLIP_SEC, parseClip, SEEK_SETTLE_MS, type Clip } from '../lib/clip';
import { buildVodPath } from '../lib/customVodUrl';
import { formatHMS } from '../lib/format';
import { findChatTimeGaps, kickPartOffsetSec, resolvePlaybackSource } from '../lib/playbackSource';

const noop = () => undefined;
const noSync = async () => undefined;

/** Opens a clip link: the clip in a window over its VOD page. Watching it never saves progress. */
export function ClipPage() {
  const { source, externalId } = useParams();
  const [searchParams] = useSearchParams();
  const { preferences } = useAuth();
  const clip = useMemo(() => parseClip(source, externalId, searchParams), [source, externalId, searchParams]);
  const [loaded, setLoaded] = useState<{ id: string; vod?: VODDetail; error?: string } | null>(null);
  const vodId = clip?.vodId;

  useEffect(() => {
    if (!vodId) return;
    const controller = new AbortController();
    // Without the account, because the viewer's own chat timing must not change what the maker saw.
    api
      .getVOD(vodId, { anonymous: true, signal: controller.signal })
      .then((vod) => setLoaded({ id: vodId, vod }))
      .catch((e) => {
        if (controller.signal.aborted) return;
        setLoaded({ id: vodId, error: e instanceof Error ? e.message : 'Failed to load the clip' });
      });
    return () => controller.abort();
  }, [vodId]);

  const current = loaded?.id === vodId ? loaded : null;
  if (clip && !current) return <WatchSkeleton theaterMode={false} chatSide={preferences.chatSide === 'left' ? 'left' : 'right'} />;
  if (!clip || !current?.vod) {
    return (
      <div className="h-dvh bg-zinc-50 dark:bg-[#0b0c0e] text-zinc-700 dark:text-zinc-300 flex flex-col items-center justify-center gap-3 px-4 text-center">
        <p className="text-red-600 dark:text-red-400">{clip ? current?.error : 'This clip link is incomplete or damaged'}</p>
        <Link to="/" className="text-sky-600 dark:text-sky-400 hover:underline text-sm">
          Back to library
        </Link>
      </div>
    );
  }
  return <ClipViewer key={`${source}/${externalId}?${searchParams}`} vod={current.vod} clip={clip} />;
}

/** The VOD page behind the window, blurred and standing still at the start of the clip. */
const WatchPageBehind = memo(function WatchPageBehind({ vod, atSec, useKickPlayer }: {
  vod: VODDetail;
  atSec: number;
  useKickPlayer: boolean;
}) {
  const { preferences, defaults } = useAuth();
  const chatSide = preferences.chatSide === 'left' ? 'left' : 'right';
  const settingsBtnRef = useRef<HTMLButtonElement | null>(null);
  const { kickUUID, kickParts } = resolvePlaybackSource(vod, useKickPlayer);
  const poster = vod.thumbnailUrl || vod.linkedKick?.thumbnailUrl;
  return (
    <div inert aria-hidden="true" className="flex-1 min-h-0 flex flex-col blur-[3px]">
      <WatchTopBar
        vod={vod}
        isCustomVod={false}
        theaterMode={false}
        currentTimeSec={atSec}
        copiedAtSec={null}
        handleShareAtTimestamp={noop}
        useKickPlayer={useKickPlayer}
        kickUUID={kickUUID}
        preferKick={useKickPlayer}
        switchPlayer={noop}
        hasPlayerBar
        theaterToggle={null}
      />
      <div
        className={`flex-1 min-h-0 flex flex-col ${
          chatSide === 'left'
            ? 'max-lg:landscape:flex-row-reverse lg:flex-row-reverse'
            : 'max-lg:landscape:flex-row lg:flex-row'
        }`}
      >
        <div className="relative flex-1 min-w-0 max-lg:portrait:flex-none max-lg:portrait:aspect-video overflow-hidden bg-zinc-900">
          {/* The poster is small, so blur it more than the page around it. */}
          {poster && <img src={poster} alt="" className="w-full h-full object-cover scale-110 blur-lg" />}
        </div>
        <WatchSidebar
          vod={vod}
          isCustomVod={false}
          isAdmin={false}
          isTvMode={false}
          theaterMode={false}
          tvChatLayout={readTvChatLayout()}
          tvChatEditing={false}
          chatWidth={preferences.chatWidth || null}
          chatSide={chatSide}
          toggleChatSide={noop}
          chapterBarPos={(preferences.chapterBarPos ?? defaults.chapterBarPos) === 'video' ? 'video' : 'sidebar'}
          toggleChapterBarPos={noop}
          rightTab="chat"
          setRightTab={noop}
          chatSettingsOpen={false}
          setChatSettingsOpen={noop}
          chatSettingsBtnRef={settingsBtnRef}
          vodChapters={vod.chapters}
          activeChapterIdx={findActiveChapterIndex(vod.chapters, atSec)}
          wholeTimeSec={atSec}
          currentTimeSec={atSec}
          effectiveDurationSec={vod.durationSec}
          incompleteLwod={null}
          syncingChapters={false}
          isPlaying={false}
          chatTimeGaps={findChatTimeGaps(kickParts)}
          setReplayOrigin={noop}
          handleSeek={noop}
          handleChapterSeek={noop}
          handleSaveSync={noSync}
        />
      </div>
    </div>
  );
});

function ClipViewer({ vod, clip }: { vod: VODDetail; clip: Clip }) {
  const navigate = useNavigate();
  const { isTvMode } = useTvMode();
  // A link to one part of a split Kick recording counts from that part, not from the joined video.
  const offsetSec = kickPartOffsetSec(vod, clip.vodId);
  const start = offsetSec + clip.start;
  const [durationSec, setDurationSec] = useState(0);
  const linkedEnd = offsetSec + clip.end;
  const end = durationSec >= start + MIN_CLIP_SEC ? Math.min(linkedEnd, Math.floor(durationSec)) : linkedEnd;
  const range = useMemo(() => ({ start, end }), [start, end]);

  const [preferKick, setPreferKick] = useState(clip.preferKick);
  const [switched, setSwitched] = useState(false);
  const { useKickPlayer, kickUUID, kickParts } = resolvePlaybackSource(vod, preferKick);
  const chatTimeGaps = useMemo(() => findChatTimeGaps(kickParts), [kickParts]);
  const [currentSec, setCurrentSec] = useState(start);
  const [playing, setPlaying] = useState(false);
  const [ended, setEnded] = useState(false);
  const playerRef = useRef<PlayerHandle | null>(null);
  // Set at the end, cleared once the player reports that it stopped.
  const stoppingRef = useRef(false);
  const settleUntilRef = useRef(0);

  const title = clip.title || vod.title;
  const vodPath = `${buildVodPath(vod, useKickPlayer)}?t=${Math.floor(currentSec)}`;

  useEffect(() => {
    document.title = `${title} — OmniVODs clip`;
    return () => {
      document.title = 'OmniVODs';
    };
  }, [title]);

  const canSwitch = vod.source === 'youtube' && Boolean(vod.linkedKick);
  const switchPlayer = useCallback(() => {
    if (!canSwitch || switched) return;
    setSwitched(true);
    setPreferKick(!useKickPlayer);
  }, [canSwitch, switched, useKickPlayer]);

  // The player itself takes several tries before it gives up on a deleted Kick recording.
  useEffect(() => {
    if (!useKickPlayer || !canSwitch || !kickUUID) return;
    let cancelled = false;
    api.getKickPlayback(kickUUID).catch(() => {
      if (!cancelled) switchPlayer();
    });
    return () => {
      cancelled = true;
    };
  }, [useKickPlayer, canSwitch, kickUUID, switchPlayer]);

  const replay = useCallback(() => {
    stoppingRef.current = false;
    setEnded(false);
    settleUntilRef.current = Date.now() + SEEK_SETTLE_MS;
    playerRef.current?.seekTo(start);
    playerRef.current?.play?.();
  }, [start]);

  const handleTimeUpdate = useCallback(
    (sec: number, isPlaying: boolean) => {
      if (sec >= end) {
        if (Date.now() < settleUntilRef.current) return;
        if (isPlaying && !stoppingRef.current && ended) {
          // Play was pressed on a finished clip.
          replay();
          return;
        }
        if (isPlaying) {
          stoppingRef.current = true;
          playerRef.current?.pause?.();
        } else {
          stoppingRef.current = false;
        }
        setEnded(true);
        setCurrentSec(end);
        setPlaying(false);
        return;
      }
      setEnded(false);
      setCurrentSec(sec);
      setPlaying(isPlaying);
    },
    [end, ended, replay]
  );

  if (isTvMode) return <Navigate to={`${buildVodPath(vod, clip.preferKick)}?t=${start}`} replace />;

  const openVod = () => navigate(vodPath);
  const buttonClass =
    'inline-flex items-center justify-center gap-2 h-10 px-4 rounded-md text-[13px] font-semibold cursor-pointer';

  return (
    <div className="h-dvh flex flex-col bg-zinc-50 text-zinc-900 dark:bg-[#0b0c0e] dark:text-[#e4e6eb] overflow-hidden">
      <WatchPageBehind vod={vod} atSec={start} useKickPlayer={useKickPlayer} />

      <ClipDialog
        label={`Clip: ${title}`}
        closeLabel="Close the clip and show the full VOD"
        onClose={openVod}
        header={
          <>
            <div className="flex-1 min-w-0">
              <h1 className="text-[15px] font-semibold truncate">{title}</h1>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                {clip.title && <>From “{vod.title}”, </>}
                {vod.date} at {formatHMS(start)}
              </p>
            </div>
            <Link to={vodPath} className={`${buttonClass} shrink-0 bg-sky-400 hover:bg-sky-300 text-sky-950`}>
              <ExternalLink className="w-4 h-4" />
              <span className="max-sm:hidden">Watch full VOD</span>
              <span className="sm:hidden">Full VOD</span>
            </Link>
          </>
        }
      >
        {switched && (
          <p role="status" className="shrink-0 px-4 pb-2 text-xs text-zinc-500 dark:text-zinc-400">
            The {useKickPlayer ? 'YouTube' : 'Kick'} recording isn’t available, so this plays from{' '}
            {useKickPlayer ? 'Kick' : 'YouTube'}.
          </p>
        )}
        <ClipStage
          player={
            <>
              <ClipPlayer
                key={useKickPlayer ? 'kick' : 'youtube'}
                ref={playerRef}
                vod={vod}
                preferKick={preferKick}
                initialTimeSec={start}
                range={range}
                onTimeUpdate={handleTimeUpdate}
                onDuration={setDurationSec}
                onUnavailable={switchPlayer}
              />
              {ended && (
                <div className="absolute inset-0 z-30 flex flex-wrap items-center content-center justify-center gap-2.5 bg-black/75 p-4">
                  <button type="button" onClick={replay} className={`${buttonClass} bg-zinc-800 hover:bg-zinc-700 text-zinc-100`}>
                    <RotateCcw className="w-4 h-4" />
                    Replay clip
                  </button>
                  <button type="button" onClick={openVod} className={`${buttonClass} bg-sky-400 hover:bg-sky-300 text-sky-950`}>
                    Keep watching from here
                  </button>
                </div>
              )}
            </>
          }
          chat={
            <ChatReplay
              vodId={vod.id}
              vodDate={vod.date}
              chatStartMs={clip.chatStartMs ?? vod.chatStartMs}
              startTimeSource={clip.chatStartMs ? 'manual' : vod.startTimeSource}
              manualOffsetSec={clip.chatStartMs ? 0 : vod.manualOffsetSec}
              hasPersonalSync={Boolean(clip.chatStartMs || vod.hasPersonalSync)}
              currentTimeSec={currentSec}
              timeGaps={chatTimeGaps}
              isPlaying={playing}
              hideInternalSettingsButton
              hideSyncControls
              onSaveSync={noSync}
            />
          }
        />
      </ClipDialog>
    </div>
  );
}
