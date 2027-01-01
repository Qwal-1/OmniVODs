import { useCallback, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { AlignCenter, AlignJustify, AlignLeft, AlignRight, PanelTopClose, PanelTopOpen } from 'lucide-react';
import { useDismiss } from '../../hooks/useDismiss';
import { formatClock, formatClockUTC } from '../../lib/format';
import { Menu } from '../Appear';
import { PlayEye } from '../Eye';
import { Icon } from '../Icon';
import '../player/player-panel.css';
import './chat-only.css';
import { formatLocalShortTz } from './ChatDateTimePicker';

export const SPEED_OPTIONS = [0.5, 1, 1.25, 1.5, 2, 3, 4];
const JUMPS = [
  { sec: -60, icon: 'back60', label: 'Back 1 minute', keys: 'Shift + Left arrow' },
  { sec: -10, icon: 'back10', label: 'Back 10 seconds', keys: 'Left arrow' },
  { sec: 10, icon: 'forward10', label: 'Forward 10 seconds', keys: 'Right arrow' },
  { sec: 60, icon: 'forward60', label: 'Forward 1 minute', keys: 'Shift + Right arrow' },
] as const;

export type ChatAlign = 'left' | 'center' | 'right' | 'full';
const ALIGNMENTS = [
  { value: 'left', title: 'Align chat left', icon: AlignLeft },
  { value: 'center', title: 'Center chat', icon: AlignCenter },
  { value: 'right', title: 'Align chat right', icon: AlignRight },
  { value: 'full', title: 'Full width', icon: AlignJustify },
] as const;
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
  playheadMs, playing, playbackRate, align, topHidden, settingsOpen, settingsBtnRef, onTogglePlay, onSkip, onSeek, onPickTime, onSpeed, onAlign, onToggleTop, onToggleSettings,
}: {
  playheadMs: number;
  playing: boolean;
  playbackRate: number;
  align: ChatAlign;
  topHidden: boolean;
  settingsOpen: boolean;
  settingsBtnRef: RefObject<HTMLButtonElement | null>;
  onTogglePlay: () => void;
  onSkip: (deltaSec: number) => void;
  onSeek: (ms: number) => void;
  onPickTime: () => void;
  onSpeed: (rate: number) => void;
  onAlign: (align: ChatAlign) => void;
  onToggleTop: () => void;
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

  const TopIcon = topHidden ? PanelTopOpen : PanelTopClose;
  const jumpButton = ({ sec, icon, label, keys }: (typeof JUMPS)[number]) => (
    <button key={sec} type="button" className="player-button" onClick={() => onSkip(sec)} title={`${label} (${keys})`} aria-label={label}>
      <Icon name={icon} className="w-7 h-7" />
    </button>
  );

  return (
    <div className="chat-only-bar">
      <div className="chat-only-rows">
        <div className="chat-only-group chat-only-play">
          {JUMPS.slice(0, 2).map(jumpButton)}
          <button
            type="button"
            className="player-eye"
            onClick={onTogglePlay}
            title={playing ? 'Pause chat replay (Space)' : 'Play chat replay (Space)'}
            aria-label={playing ? 'Pause chat replay' : 'Play chat replay'}
          >
            <PlayEye playing={playing} className="w-full h-full" />
          </button>
          {JUMPS.slice(2).map(jumpButton)}
        </div>
        <div className="chat-only-group chat-only-align" role="group" aria-label="Chat alignment">
          {ALIGNMENTS.map(({ value, title, icon: AlignIcon }) => (
            <button key={value} type="button" className="player-button" onClick={() => onAlign(value)} aria-pressed={align === value} title={title} aria-label={title}>
              <AlignIcon className="w-[21px] h-[21px]" />
            </button>
          ))}
        </div>
        <div className="chat-only-group chat-only-tools">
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
              <Menu className="watch-menu chat-only-speeds" role="group" aria-label="Replay speed">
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
              </Menu>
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
        <button
          type="button"
          className="player-button chat-only-hide"
          onClick={onToggleTop}
          title={topHidden ? 'Show top bar' : 'Hide top bar'}
          aria-label={topHidden ? 'Show top bar' : 'Hide top bar'}
        >
          <TopIcon className="w-[21px] h-[21px]" />
        </button>
        <button type="button" className="chat-only-time" onClick={onPickTime} title="Jump to another date and time">
          <b>{formatClock(shownMs)}<span> {formatLocalShortTz(shownMs)}</span></b>
          <small>{date}<span> · {formatClockUTC(shownMs)} UTC</span></small>
        </button>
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
      </div>
    </div>
  );
}
