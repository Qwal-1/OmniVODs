import { useCallback, useRef, useState } from 'react';
import { Check, ExternalLink, Link as LinkIcon, Play } from 'lucide-react';
import type { VODDetail } from '../../api/client';
import {
  clipPath, defaultClipRange, MAX_CLIP_TITLE, moveClipEdge, SEEK_SETTLE_MS, setClipEdge, type ClipRange,
} from '../../lib/clip';
import { copyText } from '../../lib/copyText';
import { formatHMS } from '../../lib/format';
import { ChatReplay, type ChatTimeGap } from '../chat/ChatReplay';
import type { ThumbnailSources } from '../player/thumbnailSprites';
import type { PlayerHandle } from '../player/types';
import { ClipDialog, ClipStage } from './ClipDialog';
import { ClipPlayer } from './ClipPlayer';
import { ClipTrimBar } from './ClipTrimBar';

const noSync = async () => undefined;
/** After the end moves, play this much before it, so the maker hears how the clip ends. */
const END_PREVIEW_SEC = 3;

export function ClipEditor({ vod, preferKick, atSec, durationSec, chatTimeGaps, thumbnails, onClose }: {
  vod: VODDetail;
  preferKick: boolean;
  /** Where the viewer was when they pressed Clip. */
  atSec: number;
  durationSec: number;
  chatTimeGaps?: ChatTimeGap[];
  thumbnails: ThumbnailSources;
  onClose: () => void;
}) {
  const [range, setRange] = useState(() => defaultClipRange(atSec, durationSec));
  const [initialTimeSec] = useState(range.start);
  const [currentSec, setCurrentSec] = useState(range.start);
  const [playing, setPlaying] = useState(false);
  const [title, setTitle] = useState('');
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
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

  const commit = (next: ClipRange, edge: 'start' | 'end') => {
    rangeRef.current = next;
    setRange(next);
    seek(edge === 'start' ? next.start : Math.max(next.start, next.end - END_PREVIEW_SEC));
  };

  const path = clipPath({
    vodId: vod.id,
    ...range,
    preferKick,
    title,
    chatStartMs: vod.hasPersonalSync ? vod.chatStartMs : undefined,
  });
  const copied = copiedPath === path;

  const buttonClass =
    'inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-md text-[13px] cursor-pointer bg-zinc-200 hover:bg-zinc-300 text-zinc-800 dark:bg-zinc-800 dark:hover:bg-zinc-700 dark:text-zinc-100';
  const edgeControls = (edge: 'start' | 'end', label: string) => (
    <div className="flex items-center gap-1">
      <span className="w-8 text-xs text-zinc-500 dark:text-zinc-400">{label}</span>
      {[-1, 1].map((step) => (
        <button
          key={step}
          type="button"
          onClick={() => commit(moveClipEdge(range, edge, range[edge] + step, durationSec), edge)}
          aria-label={`${label} one second ${step < 0 ? 'earlier' : 'later'}`}
          className={`${buttonClass} w-9 px-0 text-xs ${step < 0 ? 'order-1' : 'order-3'}`}
        >
          {step < 0 ? '−1' : '+1'}
        </button>
      ))}
      <span className="order-2 min-w-[62px] text-center text-sm font-semibold tabular-nums">{formatHMS(range[edge])}</span>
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
        className="order-4 h-9 px-2 text-xs text-sky-700 hover:text-sky-900 dark:text-sky-300 dark:hover:text-sky-100 cursor-pointer whitespace-nowrap"
      >
        Set here
      </button>
    </div>
  );

  return (
    <ClipDialog
      label="Create a clip"
      closeLabel="Close the clip editor"
      onClose={onClose}
      header={<h2 className="flex-1 text-[15px] font-semibold">Create a clip</h2>}
    >
      <ClipStage
        player={
          <ClipPlayer
            ref={playerRef}
            vod={vod}
            preferKick={preferKick}
            initialTimeSec={initialTimeSec}
            hideTimeline
            onTimeUpdate={handleTimeUpdate}
          />
        }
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
        className="shrink-0 px-4 max-lg:px-2 pt-3 pb-3 max-lg:landscape:py-1.5 flex flex-col gap-2 max-lg:landscape:gap-1 border-t border-zinc-200 dark:border-zinc-800"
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
          onSeek={seek}
        />
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
          {edgeControls('start', 'Start')}
          {edgeControls('end', 'End')}
          <span className="text-[13px] font-semibold tabular-nums">{formatHMS(range.end - range.start)} long</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={title}
            maxLength={MAX_CLIP_TITLE}
            onChange={(e) => setTitle(e.target.value)}
            aria-label="Clip title"
            placeholder="Title (optional)"
            className="flex-1 basis-44 max-sm:basis-full min-w-0 h-9 px-2.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#0b0c0e] text-sm max-lg:text-base"
          />
          <button
            type="button"
            onClick={() => {
              seek(range.start);
              playerRef.current?.play?.();
            }}
            className={`${buttonClass} max-sm:flex-1`}
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            Play clip
          </button>
          <button
            type="button"
            onClick={() => void copyText(window.location.origin + path).then(() => setCopiedPath(path))}
            className="max-sm:flex-1 inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-md text-[13px] font-semibold cursor-pointer bg-sky-400 hover:bg-sky-300 text-sky-950"
          >
            {copied ? <Check className="w-4 h-4" /> : <LinkIcon className="w-4 h-4" />}
            {copied ? 'Link copied' : 'Copy clip link'}
          </button>
          <span role="status" className="sr-only">{copied ? 'Link copied' : ''}</span>
          {copied && (
            <a href={path} target="_blank" rel="noreferrer" className={buttonClass}>
              <ExternalLink className="w-3.5 h-3.5" />
              Open clip
            </a>
          )}
        </div>
      </div>
    </ClipDialog>
  );
}
