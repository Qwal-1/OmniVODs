import { useCallback, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { useDismiss } from '../../hooks/useDismiss';
import { formatClock, formatClockUTC } from '../../lib/format';
import { PlayEye } from '../Eye';
import { Icon } from '../Icon';
import '../player/player-panel.css';
import './chat-only.css';
import { formatLocalShortTz } from './ChatDateTimePicker';

export const SPEED_OPTIONS = [0.5, 1, 1.25, 1.5, 2, 3, 4];
/** Skips further than the round buttons do. */
export const LONG_SKIPS = [
  { sec: -300, label: '−5m', title: 'Back 5 minutes' },
  { sec: -30, label: '−30s', title: 'Back 30 seconds' },
  { sec: 30, label: '+30s', title: 'Forward 30 seconds' },
  { sec: 300, label: '+5m', title: 'Forward 5 minutes' },
];
/** The line moves in steps of this many seconds. */
const LINE_STEP_SEC = 10;

/** The day the playhead is in, on the viewer's clock, but never past now. */
function dayAround(ms: number) {
  const start = new Date(ms).setHours(0, 0, 0, 0);
  const next = new Date(start);
  next.setDate(next.getDate() + 1);
  return { start, end: Math.max(ms, Math.min(next.getTime(), Date.now())) };
}

export function ChatOnlyBar({
  playheadMs, playing, playbackRate, settingsOpen, settingsBtnRef, onTogglePlay, onSkip, onSeek, onPickTime, onSpeed, onToggleSettings,
}: {
  playheadMs: number;
  playing: boolean;
  playbackRate: number;
  settingsOpen: boolean;
  settingsBtnRef: RefObject<HTMLButtonElement | null>;
  onTogglePlay: () => void;
  onSkip: (deltaSec: number) => void;
  onSeek: (ms: number) => void;
  onPickTime: () => void;
  onSpeed: (rate: number) => void;
  onToggleSettings: () => void;
}) {
  const [speedOpen, setSpeedOpen] = useState(false);
  const speedRef = useRef<HTMLSpanElement | null>(null);
  const speedBtnRef = useRef<HTMLButtonElement | null>(null);
  const closeSpeed = useCallback(() => setSpeedOpen(false), []);
  useDismiss(speedOpen, closeSpeed, speedRef, speedBtnRef);

  // Chat only loads once the line has been let go.
  const [draftMs, setDraftMs] = useState<number | null>(null);
  const shownMs = draftMs ?? playheadMs;
  const day = dayAround(playheadMs);
  const daySec = Math.max(1, Math.ceil((day.end - day.start) / 1000));
  const shownSec = (shownMs - day.start) / 1000;
  const commit = () => {
    if (draftMs === null) return;
    setDraftMs(null);
    onSeek(draftMs);
  };
  const date = new Date(shownMs).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });

  return (
    <div className="chat-only-bar">
      <input
        type="range"
        className="chat-only-line"
        aria-label="Time of day"
        aria-valuetext={`${date}, ${formatClock(shownMs)}`}
        title="Drag to another time on this day"
        min={0}
        max={daySec}
        step={LINE_STEP_SEC}
        value={Math.round(shownSec / LINE_STEP_SEC) * LINE_STEP_SEC}
        style={{ '--done': `${Math.min(100, (shownSec / daySec) * 100)}%` } as CSSProperties}
        onChange={(e) => setDraftMs(day.start + Number(e.target.value) * 1000)}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
      <div className="chat-only-controls">
        <button
          type="button"
          className="player-eye"
          onClick={onTogglePlay}
          title={playing ? 'Pause chat replay (Space)' : 'Play chat replay (Space)'}
          aria-label={playing ? 'Pause chat replay' : 'Play chat replay'}
        >
          <PlayEye playing={playing} className="w-full h-full" />
        </button>
        <button type="button" className="player-button" onClick={() => onSkip(-10)} title="Back 10 seconds (Left arrow)" aria-label="Back 10 seconds">
          <Icon name="back10" className="w-7 h-7" />
        </button>
        <button type="button" className="player-button" onClick={() => onSkip(10)} title="Forward 10 seconds (Right arrow)" aria-label="Forward 10 seconds">
          <Icon name="forward10" className="w-7 h-7" />
        </button>
        <span className="chat-only-skips">
          {LONG_SKIPS.map((skip) => (
            <button key={skip.sec} type="button" className="player-button" onClick={() => onSkip(skip.sec)} title={skip.title} aria-label={skip.title}>
              {skip.label}
            </button>
          ))}
        </span>
        <button type="button" className="chat-only-time" onClick={onPickTime} title="Jump to another date and time">
          <b>{formatClock(shownMs)}<span> {formatLocalShortTz(shownMs)}</span></b>
          <small>{date}<span> · {formatClockUTC(shownMs)} UTC</span></small>
        </button>
        <span ref={speedRef} className="relative">
          <button
            ref={speedBtnRef}
            type="button"
            className="player-button"
            onClick={() => setSpeedOpen(!speedOpen)}
            aria-expanded={speedOpen}
            aria-label={`Replay speed ${playbackRate}x`}
            title="Replay speed"
            data-active={playbackRate !== 1 || undefined}
          >
            <span className="player-speed">{playbackRate}x</span>
          </button>
          {speedOpen && (
            <div className="watch-menu chat-only-speeds" role="group" aria-label="Replay speed">
              {SPEED_OPTIONS.map((rate) => (
                <button
                  key={rate}
                  type="button"
                  aria-pressed={rate === playbackRate}
                  onClick={() => {
                    onSpeed(rate);
                    setSpeedOpen(false);
                  }}
                >
                  {rate === 1 ? '1x (Normal)' : `${rate}x`}
                  {rate === playbackRate && <Icon name="check" className="ml-auto" />}
                </button>
              ))}
            </div>
          )}
        </span>
        <button
          ref={settingsBtnRef}
          type="button"
          className="player-button"
          onClick={onToggleSettings}
          aria-expanded={settingsOpen}
          title="Chat settings"
          aria-label="Chat settings"
        >
          <Icon name="chatSettings" />
        </button>
      </div>
    </div>
  );
}
