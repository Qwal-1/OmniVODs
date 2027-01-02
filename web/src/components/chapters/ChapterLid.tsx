import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Chapter } from '../../api/client';
import { formatHMS, formatDurationShort } from '../../lib/format';
import { LEAVE, SLIDE, standsStill } from '../../lib/motion';
import { Icon } from '../Icon';
import { ChapterRibbon } from './ChapterRibbon';
import { ChapterTag } from './ChapterTag';
import { useChapterPinned } from './chapterPin';
import { chapterStatus, type IncompleteLwodInfo } from './ChapterPanel';
import './chapter-lid.css';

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
 * Unpinned, it only shows together with the list. Over the chat, only the bookmark is left.
 */
export function ChapterLid({
  chapters, activeIdx, currentTimeSec, durationSec, incompleteLwod, isLive, syncing, open, onToggle, onUnpin, onSeek, buttons, list, children,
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
  onUnpin: () => void;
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
  const empty = chapters.length === 0;
  const [pinned, setPinned] = useChapterPinned();
  const away = !pinned && !open;
  const title = current?.topic || current?.subject || 'Chapter';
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
        data-away={away}
        onClick={(e) => {
          if (!(e.target as Element).closest('.lid-buttons')) onToggle();
        }}
      >
        <div className="lid-fold" inert={away}>
          <div>
            <div className="lid-row">
              {empty ? (
                <button
                  type="button"
                  className="lid-empty"
                  aria-expanded={open}
                  title={open ? 'Back to chat' : 'Show all chapters'}
                >
                  {syncing ? 'Looking for chapters…' : 'No chapters yet'}
                </button>
              ) : (
                <span className="lid-about">
                  {current?.subject && <ChapterTag subject={current.subject} />}
                  {unlogged ? (
                    <span className="lid-left" title={incompleteNote}><span>{isLive ? 'In progress' : 'Unlogged'}</span></span>
                  ) : remainingSec !== null && (
                    <span className="lid-left" title="Time left in this chapter">
                      <span>
                        <Icon name="hourglass" />
                        {remainingSec < 60 ? `${remainingSec}s` : formatDurationShort(remainingSec)}
                      </span>
                      {' left'}
                    </span>
                  )}
                </span>
              )}
              <span className="lid-buttons">
                {!empty && (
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
                <button
                  type="button"
                  className="lid-pin"
                  data-pinned={pinned}
                  onClick={() => {
                    setPinned(!pinned);
                    if (pinned) onUnpin();
                  }}
                  title={pinned ? 'Unpin chapter from chat' : 'Pin chapter above chat'}
                  aria-label={pinned ? 'Unpin chapter from chat' : 'Pin chapter above chat'}
                >
                  <Icon name="pin" />
                </button>
              </span>
            </div>
            {!empty && (
              <button
                type="button"
                className="lid-title"
                aria-expanded={open}
                aria-label={`Chapters (${chapters.length}), now: ${title}`}
                title={open ? 'Back to chat' : 'Show all chapters'}
              >
                <RollingName id={current?.id} name={title} />
              </button>
            )}
          </div>
        </div>
        <ChapterRibbon
          count={chapters.length}
          note={syncing ? 'Checking LWOD archive for chapters…' : incompleteLwod && incompleteNote}
          busy={syncing}
        />
        {away && <button type="button" className="lid-show" title="Show all chapters" aria-label={`Chapters (${chapters.length})`} />}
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
