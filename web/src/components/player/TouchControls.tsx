import { useEffect, type RefObject } from 'react';
import { PlayEye } from '../Eye';
import { Icon } from '../Icon';
import { DozingPlayEye } from './DozingPlayEye';
import { formatSkipDelta, SEEK_STEP_SEC } from './usePendingSkip';

interface TouchControlsProps {
  /** YouTube's click surface is z-10, so its buttons sit above that. */
  layer: 'z-10' | 'z-15';
  /** True after a tap. Otherwise the buttons only show while paused on small screens. */
  visible: boolean;
  playing: boolean;
  /** The video has played to its end. */
  ended: boolean;
  justPausedRef: RefObject<boolean>;
  pendingSkipSec: number;
  lastPointerTypeRef: RefObject<string>;
  onTogglePlay: () => void;
  onSkip: (deltaSec: number) => void;
  onShow: () => void;
  onHide: () => void;
}

/** The large skip and play buttons over the video on touch screens, and the play eye over a paused video elsewhere. */
export function TouchControls({
  layer, visible, playing, ended, justPausedRef, pendingSkipSec, lastPointerTypeRef, onTogglePlay, onSkip, onShow, onHide,
}: TouchControlsProps) {
  // The large touch button blinks from pause to play by itself.
  useEffect(() => {
    if (visible && !playing) justPausedRef.current = false;
  }, [visible, playing, justPausedRef]);

  return (
    <div
      data-tv-hide
      onClick={(e) => {
        e.stopPropagation();
        if (visible && playing) {
          onHide();
        }
      }}
      className={`absolute inset-0 ${layer} flex items-center justify-center transition-opacity ${
        visible
          ? 'bg-black/35'
          : 'pointer-events-none bg-transparent'
      }`}
    >
      <div
        className={`${
          visible ? 'flex' : 'flex lg:hidden'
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
              onSkip(-SEEK_STEP_SEC);
              onShow();
            }}
            aria-label={`Back ${SEEK_STEP_SEC} seconds`}
            className="w-11 h-11 rounded-full bg-[#08162c]/60 hover:bg-[#08162c]/80 active:scale-95 text-white flex items-center justify-center shadow-xl backdrop-blur-sm transition-transform cursor-pointer"
          >
            <Icon name="back10" className="w-7 h-7" />
          </button>
        </div>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onTogglePlay();
            // Whoever starts the video wants to see it, so the buttons go at once.
            if (lastPointerTypeRef.current === 'touch') (playing ? onShow : onHide)();
          }}
          aria-label={playing ? 'Pause video' : 'Play video'}
          className="w-24 h-[68px] active:scale-95 transition-transform cursor-pointer drop-shadow-lg"
        >
          <PlayEye playing={playing} className="w-full h-full" />
        </button>

        <div className="relative flex items-center">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSkip(SEEK_STEP_SEC);
              onShow();
            }}
            aria-label={`Forward ${SEEK_STEP_SEC} seconds`}
            className="w-11 h-11 rounded-full bg-[#08162c]/60 hover:bg-[#08162c]/80 active:scale-95 text-white flex items-center justify-center shadow-xl backdrop-blur-sm transition-transform cursor-pointer"
          >
            <Icon name="forward10" className="w-7 h-7" />
          </button>
          {pendingSkipSec > 0 && (
            <span className="pointer-events-none absolute left-full ml-2.5 px-2 py-0.5 rounded-full bg-black/80 border border-white/20 text-white text-xs font-semibold tabular-nums whitespace-nowrap shadow-lg">
              {formatSkipDelta(pendingSkipSec)}
            </span>
          )}
        </div>
      </div>
      {!visible && !playing && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onTogglePlay();
          }}
          aria-label="Play video"
          className="hidden lg:block pointer-events-auto w-28 h-20 transition-transform hover:scale-105 cursor-pointer drop-shadow-lg"
        >
          <DozingPlayEye ended={ended} justPausedRef={justPausedRef} />
        </button>
      )}
    </div>
  );
}
