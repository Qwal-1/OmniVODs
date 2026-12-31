import { Pause, Play } from 'lucide-react';
import type { ReactNode, RefObject } from 'react';
import { ACCENT, type PlayerAccent } from './playerAccent';
import { SeekBack10Icon, SeekForward10Icon } from './PlayerIcons';
import { formatSkipDelta, SEEK_STEP_SEC } from './usePendingSkip';

interface TouchControlsProps {
  accent: PlayerAccent;
  /** YouTube's click surface is z-10, so its buttons sit above that. */
  layer: 'z-10' | 'z-15';
  /** True after a tap. Otherwise the buttons only show while paused on small screens. */
  visible: boolean;
  playing: boolean;
  pendingSkipSec: number;
  lastPointerTypeRef: RefObject<string>;
  onTogglePlay: () => void;
  onSkip: (deltaSec: number) => void;
  onShow: () => void;
  onHide: () => void;
  children?: ReactNode;
}

/** The large skip and play buttons over the video on touch screens. */
export function TouchControls({
  accent, layer, visible, playing, pendingSkipSec, lastPointerTypeRef, onTogglePlay, onSkip, onShow, onHide, children,
}: TouchControlsProps) {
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
            className="w-11 h-11 rounded-full bg-black/60 hover:bg-black/80 active:scale-95 border border-white/20 text-white flex items-center justify-center shadow-xl backdrop-blur-sm transition-transform cursor-pointer"
          >
            <SeekBack10Icon className="w-6 h-6" />
          </button>
        </div>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onTogglePlay();
            if (lastPointerTypeRef.current === 'touch') {
              onShow();
            }
          }}
          aria-label={playing ? 'Pause video' : 'Play video'}
          className={`w-14 h-14 rounded-full bg-black/65 hover:bg-black/80 active:scale-95 border ${ACCENT[accent].playButton} flex items-center justify-center shadow-2xl backdrop-blur-sm transition-transform cursor-pointer`}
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
              onSkip(SEEK_STEP_SEC);
              onShow();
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
      {children}
    </div>
  );
}
