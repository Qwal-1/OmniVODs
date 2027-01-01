import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ExternalLink, Link as LinkIcon, Play } from 'lucide-react';
import type { VODDetail } from '../../api/client';
import {
  clipPath, defaultClipRange, MAX_CLIP_TITLE, SEEK_SETTLE_MS, setClipEdge, type ClipRange,
} from '../../lib/clip';
import { copyText } from '../../lib/copyText';
import { ChatReplay, type ChatTimeGap } from '../chat/ChatReplay';
import type { ThumbnailSources } from '../player/thumbnailSprites';
import type { PlayerHandle } from '../player/types';
import { ClipDialog, ClipStage } from './ClipDialog';
import { clipButton, clipSoftButton } from './clipStyles';
import { ClipPlayer } from './ClipPlayer';
import { ClipShutter } from './ClipShutter';
import { ClipTrimBar } from './ClipTrimBar';
import { TimeField } from './TimeField';

const noSync = async () => undefined;
/** After the end moves, play this much before it, so the maker hears how the clip ends. */
const END_PREVIEW_SEC = 3;
/** Holding an arrow changes the time quickly. The video follows once it stops. */
const PREVIEW_DELAY_MS = 250;

export function ClipEditor({ vod, preferKick, atSec, durationSec, chatTimeGaps, thumbnails, closing = false, onClose, onClosed }: {
  vod: VODDetail;
  preferKick: boolean;
  /** Where the viewer was when they pressed Clip. */
  atSec: number;
  durationSec: number;
  chatTimeGaps?: ChatTimeGap[];
  thumbnails: ThumbnailSources;
  /** The window is on its way out. */
  closing?: boolean;
  onClose: () => void;
  onClosed: () => void;
}) {
  const [range, setRange] = useState(() => defaultClipRange(atSec, durationSec));
  const [initialTimeSec] = useState(range.start);
  const [currentSec, setCurrentSec] = useState(range.start);
  const [playing, setPlaying] = useState(false);
  const [title, setTitle] = useState('');
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  // Every copy blinks the picture once, like the shutter of a camera.
  const [shots, setShots] = useState(0);
  const playerRef = useRef<PlayerHandle | null>(null);
  const rangeRef = useRef(range);
  rangeRef.current = range;
  // Repeats the clip until the maker goes somewhere outside it.
  const loopingRef = useRef(true);
  const settleUntilRef = useRef(0);

  const seek = useCallback((sec: number) => {
    loopingRef.current = sec >= rangeRef.current.start && sec < rangeRef.current.end;
    settleUntilRef.current = Date.now() + SEEK_SETTLE_MS;
    setCurrentSec(sec);
    playerRef.current?.seekTo(sec);
  }, []);

  const handleTimeUpdate = useCallback((sec: number, isPlaying: boolean) => {
    setPlaying(isPlaying);
    setCurrentSec(sec);
    const { start, end } = rangeRef.current;
    if (isPlaying && loopingRef.current && sec >= end && Date.now() > settleUntilRef.current) seek(start);
  }, [seek]);

  const close = () => {
    playerRef.current?.pause?.();
    onClose();
  };

  const playFrom = (sec: number) => {
    seek(sec);
    playerRef.current?.play?.();
  };

  const commit = (next: ClipRange, edge: 'start' | 'end') => {
    rangeRef.current = next;
    setRange(next);
    seek(edge === 'start' ? next.start : Math.max(next.start, next.end - END_PREVIEW_SEC));
  };

  const previewTimerRef = useRef(0);
  useEffect(() => () => window.clearTimeout(previewTimerRef.current), []);
  const changeTime = (edge: 'start' | 'end', sec: number) => {
    const next = setClipEdge(rangeRef.current, edge, sec, durationSec);
    rangeRef.current = next;
    setRange(next);
    window.clearTimeout(previewTimerRef.current);
    previewTimerRef.current = window.setTimeout(() => commit(rangeRef.current, edge), PREVIEW_DELAY_MS);
  };

  const path = clipPath({
    vodId: vod.id,
    ...range,
    preferKick,
    title,
    chatStartMs: vod.hasPersonalSync ? vod.chatStartMs : undefined,
  });
  const copied = copiedPath === path;

  const edgeControls = (edge: 'start' | 'end', label: string) => (
    <div className="flex max-lg:portrait:flex-col max-lg:portrait:items-start items-center gap-x-2.5 gap-y-1">
      <div className="flex lg:flex-col max-lg:portrait:w-full items-center lg:items-start justify-between gap-x-2 text-sm">
        <span>{label}</span>
        <button
          type="button"
          onClick={() => {
            const next = setClipEdge(range, edge, currentSec, durationSec);
            rangeRef.current = next;
            setRange(next);
            loopingRef.current = true;
          }}
          aria-label={`Set ${label.toLowerCase()} to the current moment`}
          title="Use the moment the video is at now"
          className="py-0.5 pointer-coarse:py-2.5 font-semibold text-(--menu-accent) hover:underline cursor-pointer whitespace-nowrap"
        >
          Set here
        </button>
      </div>
      <TimeField
        label={label}
        sec={range[edge]}
        showHours={!durationSec || durationSec >= 3600}
        onChange={(sec) => changeTime(edge, sec)}
      />
    </div>
  );

  return (
    <ClipDialog
      label="Create a clip"
      barsPx={236}
      closeLabel="Close the clip editor"
      onClose={close}
      closing={closing}
      onClosed={onClosed}
      growsOutOf=".watch-video"
      header={<h2 className="flex-1 text-xl max-lg:text-lg font-bold">Create a clip</h2>}
    >
      <ClipStage
        player={<>
          <ClipPlayer
            ref={playerRef}
            vod={vod}
            preferKick={preferKick}
            initialTimeSec={initialTimeSec}
            hideTimeline
            shortcutsDisabled={closing}
            onTimeUpdate={handleTimeUpdate}
          />
          {shots > 0 && <ClipShutter key={shots} />}
        </>}
        chat={
          <ChatReplay
            vodId={vod.id}
            vodDate={vod.date}
            chatStartMs={vod.chatStartMs}
            startTimeSource={vod.startTimeSource}
            manualOffsetSec={vod.manualOffsetSec}
            hasPersonalSync={Boolean(vod.hasPersonalSync)}
            currentTimeSec={currentSec}
            timeGaps={chatTimeGaps}
            isPlaying={playing}
            hideInternalSettingsButton
            hideSyncControls
            onSaveSync={noSync}
          />
        }
      />
      {/* The player listens for keys on the whole page. Keep the ones pressed on these controls here. */}
      <div
        onKeyDown={(e) => {
          if (e.key !== 'Escape') e.stopPropagation();
        }}
        className="shrink-0 px-4 max-lg:px-2 pt-3 pb-3 max-lg:landscape:py-1.5 flex flex-col gap-2 max-lg:landscape:gap-1"
      >
        <ClipTrimBar
          range={range}
          durationSec={durationSec}
          currentSec={currentSec}
          thumbnails={thumbnails}
          onChange={(next) => {
            rangeRef.current = next;
            setRange(next);
          }}
          onCommit={commit}
          onPlayFrom={playFrom}
        />
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center justify-around gap-x-5 lg:mr-3 max-lg:portrait:w-full max-lg:portrait:pb-1">
            {edgeControls('start', 'Start')}
            {edgeControls('end', 'End')}
          </div>
          <input
            type="text"
            value={title}
            maxLength={MAX_CLIP_TITLE}
            onChange={(e) => setTitle(e.target.value)}
            aria-label="Clip title"
            placeholder="Title (optional)"
            className="flex-1 basis-44 max-lg:landscape:basis-16 max-sm:basis-full min-w-0 h-10 px-3.5 rounded-xl bg-white/80 dark:bg-black/25 text-[15px] max-lg:text-base placeholder:text-(--menu-ink) placeholder:opacity-75 focus:outline-2 focus:outline-go"
          />
          <button
            type="button"
            onClick={() => playFrom(range.start)}
            className={`${clipSoftButton} max-sm:flex-1`}
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span className="max-lg:landscape:sr-only">Play clip</span>
          </button>
          <button
            type="button"
            onClick={() => void copyText(window.location.origin + path).then(() => {
              setCopiedPath(path);
              setShots((n) => n + 1);
            })}
            aria-label={copied ? 'Link copied' : 'Copy clip link'}
            className={`${clipButton} max-sm:flex-1`}
          >
            {copied ? <Check className="w-4 h-4" /> : <LinkIcon className="w-4 h-4" />}
            {copied ? 'Link copied' : <>Copy <span className="max-lg:landscape:hidden">clip </span>link</>}
          </button>
          <span role="status" className="sr-only">{copied ? 'Link copied' : ''}</span>
          {copied && (
            <a href={path} target="_blank" rel="noreferrer" className={clipSoftButton}>
              <ExternalLink className="w-3.5 h-3.5" />
              Open clip
            </a>
          )}
        </div>
      </div>
    </ClipDialog>
  );
}
