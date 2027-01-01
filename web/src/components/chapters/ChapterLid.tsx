import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Chapter } from '../../api/client';
import { formatHMS, formatDuration } from '../../lib/format';
import { LEAVE, SLIDE, standsStill } from '../../lib/motion';
import { Icon } from '../Icon';
import { ChapterTag } from './ChapterTag';
import { chapterStatus, type IncompleteLwodInfo } from './ChapterPanel';
import './chapter-lid.css';

/** A shut eye that stretches its lashes under the mouse and opens with the list. */
function LidEye() {
  return (
    <svg viewBox="0 0 34 24" fill="none" className="lid-eye" aria-hidden="true">
      <g className="lid-parts">
        <g className="lid-inner">
          <circle className="lid-iris" cx="17" cy="12" r="5.6" />
          <circle className="lid-pupil" cx="17" cy="12" r="2.2" />
        </g>
        <g className="lid-lashes">
          <path d="M8.5 18 6.5 21" />
          <path d="M17 20v3.2" />
          <path d="M25.5 18l2 3" />
        </g>
        <path d="M3 12Q17 25 31 12" />
        <path className="lid-upper" d="M3 12Q17 -4 31 12" />
      </g>
    </svg>
  );
}

/** The name of the chapter that plays. The next one pushes it out. */
function RollingName({ id, name }: { id: number | undefined; name: string }) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const lastRef = useRef({ id, name });
  useLayoutEffect(() => {
    const last = lastRef.current;
    lastRef.current = { id, name };
    const el = ref.current;
    if (!el?.parentElement || last.id === id || last.id === undefined || id === undefined || standsStill()) return;
    const old = document.createElement('span');
    old.className = 'lid-old-name';
    old.textContent = last.name;
    old.ariaHidden = 'true';
    el.parentElement.append(old);
    const options = { duration: 320, easing: SLIDE, fill: 'forwards' } as const;
    const out = old.animate([{}, { transform: 'translateY(-100%)' }], options);
    const into = el.animate([{ transform: 'translateY(100%)' }, { transform: 'none' }], { ...options, fill: 'none' });
    out.onfinish = () => old.remove();
    return () => {
      old.remove();
      into.cancel();
    };
  }, [id, name]);
  return <span className="lid-name"><span ref={ref}>{name}</span></span>;
}

/** Slides the list down from behind the lid and back. Turning around halfway starts from there. */
function useSlidingList(open: boolean, onShut: () => void) {
  const ref = useRef<HTMLDivElement | null>(null);
  const slideRef = useRef<Animation | null>(null);
  const shutRef = useRef(onShut);
  shutRef.current = onShut;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (standsStill()) {
      slideRef.current?.cancel();
      slideRef.current = null;
      if (!open) shutRef.current();
      return;
    }
    const away = 'translateY(calc(-100% - var(--lid-depth) - 4px))';
    const from = slideRef.current || !open ? getComputedStyle(el).transform : away;
    slideRef.current?.cancel();
    const slide = el.animate([{ transform: from }, { transform: open ? 'none' : away }],
      { duration: open ? 340 : 280, easing: open ? SLIDE : LEAVE, fill: open ? 'none' : 'forwards' });
    slideRef.current = slide;
    slide.onfinish = () => {
      slideRef.current = null;
      if (!open) shutRef.current();
    };
  }, [open]);
  return ref;
}

/**
 * The current chapter as an eyelid over the chat. Opening it slides the lid down with all chapters on it.
 */
export function ChapterLid({
  chapters, activeIdx, currentTimeSec, durationSec, incompleteLwod, isLive, syncing, open, onToggle, onSeek, buttons, list, children,
}: {
  chapters: Chapter[];
  activeIdx: number;
  currentTimeSec: number;
  durationSec: number;
  incompleteLwod: IncompleteLwodInfo | null;
  isLive: boolean;
  syncing: boolean;
  open: boolean;
  onToggle: () => void;
  onSeek: (sec: number) => void;
  /** Buttons that belong to the chat. */
  buttons: ReactNode;
  list: ReactNode;
  /** The chat under the lid. */
  children: ReactNode;
}) {
  // The list stays until the lid is up again.
  const [listMounted, setListMounted] = useState(open);
  if (open && !listMounted) setListMounted(true);
  const listRef = useSlidingList(open, () => setListMounted(false));

  const { current, prev, next, unlogged, endSec, remainingSec } =
    chapterStatus(chapters, activeIdx, currentTimeSec, durationSec, incompleteLwod);
  const played = current && endSec !== null && endSec > current.startSec
    ? Math.min(1, Math.max(0, (currentTimeSec - current.startSec) / (endSec - current.startSec)))
    : 0;
  const title = current?.topic || current?.subject || 'No chapters yet';
  const incompleteNote = isLive
    ? 'LWOD in progress. Chapters refresh every 5 min.'
    : `LWOD chapters currently end at ${formatHMS(incompleteLwod?.coveredUntilSec ?? 0)}`;

  return (
    <>
      {/* A click anywhere on the lid works like its button, except on the buttons that do something else. */}
      <div
        data-tv-hide
        className="chapter-lid"
        data-open={open}
        onClick={(e) => {
          if (!(e.target as Element).closest('.lid-buttons')) onToggle();
        }}
      >
        <div className="lid-row">
          {current?.subject && <ChapterTag subject={current.subject} />}
          {unlogged ? (
            <span className="lid-left" title={incompleteNote}>{isLive ? 'In progress' : 'Unlogged'}</span>
          ) : remainingSec !== null && (
            <span className="lid-left" title="Time left in this chapter">
              {remainingSec < 60 ? `${remainingSec} s` : formatDuration(remainingSec)} left
            </span>
          )}
          <span className="lid-buttons">
            {chapters.length > 0 && (
              <>
                <button
                  type="button"
                  disabled={!prev}
                  onClick={() => prev && onSeek(prev.startSec)}
                  title={prev ? `Previous: ${prev.topic}` : 'No previous chapter'}
                  aria-label="Previous chapter"
                >
                  <Icon name="previous" />
                </button>
                <button
                  type="button"
                  disabled={!next}
                  onClick={() => next && onSeek(next.startSec)}
                  title={next ? `Next: ${next.topic}` : 'No next chapter'}
                  aria-label="Next chapter"
                >
                  <Icon name="next" />
                </button>
              </>
            )}
            {buttons}
          </span>
        </div>
        <button
          type="button"
          className="lid-title"
          aria-expanded={open}
          aria-label={`Chapters (${chapters.length}), now: ${title}`}
          title={open ? 'Back to chat' : 'Show all chapters'}
        >
          <RollingName id={current?.id} name={title} />
          <span className="lid-count">
            {syncing ? (
              <span title="Checking LWOD archive for chapters…">
                <Icon name="clock" className="w-[18px] h-[18px] animate-pulse" />
              </span>
            ) : incompleteLwod && (
              <span className="lid-incomplete" title={incompleteNote}>
                <Icon name="clock" className="w-[18px] h-[18px]" />
              </span>
            )}
            {chapters.length > 0 && (
              <span className="lid-total" title={`${chapters.length} ${chapters.length === 1 ? 'chapter' : 'chapters'}`}>
                <Icon name="list" className="w-5 h-5" />
                <span>{chapters.length}</span>
              </span>
            )}
          </span>
          <LidEye />
        </button>
        <svg viewBox="0 0 100 16" preserveAspectRatio="none" className="lid-edge" aria-hidden="true">
          <path className="lid-fill" d="M0 0Q50 32 100 0" />
          <path className="lid-track" d="M0 0Q50 32 100 0" />
          <path className="lid-played" d="M0 0Q50 32 100 0" style={{ clipPath: `inset(-99999px ${((1 - played) * 100).toFixed(2)}% -99999px 0)` }} />
        </svg>
      </div>
      <div className="lid-body">
        <div className="lid-chat" inert={open}>{children}</div>
        {listMounted && (
          <div className="lid-window">
            <div ref={listRef} className="lid-list" data-open={open}>
              {list}
              <svg viewBox="0 0 100 16" preserveAspectRatio="none" className="lid-list-edge" aria-hidden="true">
                <path d="M0 0Q50 32 100 0" />
              </svg>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
