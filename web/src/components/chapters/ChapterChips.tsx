import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { subjectColor } from '../../lib/format';
import { standsStill } from '../../lib/motion';
import { Icon } from '../Icon';
import './chapter-chips.css';

/** What the fade and the arrow cover at an edge, as in the CSS. */
const EDGE_PX = 52;

/**
 * The categories of the chapters. They wrap on a wide screen. On a phone they are one line that scrolls sideways,
 * with a fade and an arrow at each edge that hides more of them.
 */
export function ChapterChips({ subjects, total, subject, onChoose }: {
  /** Names with their number of chapters. */
  subjects: [string, number][];
  total: number;
  /** '' for all. */
  subject: string;
  onChoose: (subject: string) => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [more, setMore] = useState({ left: false, right: false });

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const left = el.scrollLeft > 1;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setMore((last) => (last.left === left && last.right === right ? last : { left, right }));
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    measure();
    // The buttons as well, because they get wider when the font arrives.
    const observer = new ResizeObserver(measure);
    for (const item of [el, ...el.children]) observer.observe(item);
    return () => observer.disconnect();
  }, [measure, subjects]);

  const scrollTo = (left: number) => ref.current?.scrollTo({ left, behavior: standsStill() ? 'instant' : 'smooth' });

  useEffect(() => {
    const el = ref.current;
    const chosen = subject && el?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!el || !chosen) return;
    const start = chosen.offsetLeft - EDGE_PX;
    const end = chosen.offsetLeft + chosen.offsetWidth + EDGE_PX - el.clientWidth;
    if (el.scrollLeft > start) scrollTo(start);
    else if (el.scrollLeft < end) scrollTo(end);
  }, [subject]);

  const page = (direction: 1 | -1) => {
    const el = ref.current;
    if (el) scrollTo(el.scrollLeft + direction * (el.clientWidth - 2 * EDGE_PX));
  };

  return (
    <div className="chapter-categories" data-more-left={more.left || undefined} data-more-right={more.right || undefined}>
      <div ref={ref} className="chapter-chips" role="group" aria-label="Categories" onScroll={measure}>
        <button type="button" aria-pressed={!subject} onClick={() => onChoose('')}>
          All <span>{total}</span>
        </button>
        {subjects.map(([name, count]) => (
          <button key={name} type="button" aria-pressed={subject === name} onClick={() => onChoose(subject === name ? '' : name)}>
            <i className={subjectColor(name)} />
            {name} <span>{count}</span>
          </button>
        ))}
      </div>
      <button type="button" className="chips-arrow chips-left" aria-label="Previous categories" onClick={() => page(-1)}>
        <Icon name="previous" />
      </button>
      <button type="button" className="chips-arrow chips-right" aria-label="More categories" onClick={() => page(1)}>
        <Icon name="next" />
      </button>
    </div>
  );
}
