import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import type { Chapter } from '../../api/client';
import { formatHMS, subjectColor } from '../../lib/format';
import { Icon } from '../Icon';
import { usePlaybackFollow } from '../PlaybackFollow';
import { ChapterTag } from './ChapterTag';
import { formatApproxDuration, type IncompleteLwodInfo } from './ChapterPanel';

/** Categories shown before "N more". */
const TOP_SUBJECTS = 5;

/** All chapters, with a search field and the categories. The list follows playback until the viewer scrolls. */
export const ChapterList = memo(function ChapterList({ chapters, activeIdx, incompleteLwod, isLive, lwodUrl, onSeek }: {
  chapters: Chapter[];
  activeIdx: number;
  incompleteLwod: IncompleteLwodInfo | null;
  isLive: boolean;
  lwodUrl?: string;
  onSeek: (sec: number) => void;
}) {
  const location = useLocation();
  const [filter, setFilter] = useState('');
  const [subject, setSubject] = useState('');
  const [allSubjects, setAllSubjects] = useState(false);
  const activeItemRef = useRef<HTMLAnchorElement | null>(null);
  const { following, setFollowing, scrollHandlers } = usePlaybackFollow();

  const subjects = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of chapters) {
      if (c.subject) counts.set(c.subject, (counts.get(c.subject) ?? 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1]);
  }, [chapters]);

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return chapters
      .map((c, idx) => ({ c, idx }))
      .filter(({ c }) =>
        (!subject || c.subject === subject) &&
        (c.topic.toLowerCase().includes(q) || c.subject.toLowerCase().includes(q)));
  }, [chapters, filter, subject]);

  const filtering = Boolean(filter.trim() || subject);
  const currentHidden = activeIdx >= 0 && !shown.some(({ idx }) => idx === activeIdx);

  useEffect(() => {
    if (!following || activeIdx < 0) return;
    const raf = requestAnimationFrame(() => {
      activeItemRef.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
    });
    return () => cancelAnimationFrame(raf);
  }, [following, activeIdx, shown]);

  if (chapters.length === 0) {
    return <p className="chapter-empty">No chapters indexed for this VOD yet.</p>;
  }

  const chips = allSubjects || subjects.length <= TOP_SUBJECTS + 1
    ? subjects
    : subjects.filter(([name], i) => i < TOP_SUBJECTS || name === subject);
  const more = subjects.length - chips.length;

  return (
    <div className="chapter-list">
      <label className="chapter-find">
        <Icon name="find" className="w-5 h-5" />
        <input
          type="text"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Find a chapter"
          aria-label="Find a chapter"
        />
      </label>

      {subjects.length > 1 && (
        <div className="chapter-chips">
          <button type="button" aria-pressed={!subject} onClick={() => setSubject('')}>
            All <span>{chapters.length}</span>
          </button>
          {chips.map(([name, count]) => (
            <button key={name} type="button" aria-pressed={subject === name} onClick={() => setSubject(subject === name ? '' : name)}>
              <i className={subjectColor(name)} />
              {name} <span>{count}</span>
            </button>
          ))}
          {more > 0 && <button type="button" onClick={() => setAllSubjects(true)}>{more} more</button>}
        </div>
      )}

      <div {...scrollHandlers} className="chapter-rows dgg-scroll">
        {shown.map(({ c, idx }) => {
          const isActive = idx === activeIdx;
          const params = new URLSearchParams(location.search);
          params.set('t', String(Math.max(0, Math.floor(c.startSec))));
          return (
            <a
              key={c.id || `${c.startSec}-${idx}`}
              ref={isActive ? activeItemRef : undefined}
              href={`${location.pathname}?${params.toString()}`}
              aria-current={isActive || undefined}
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                e.preventDefault();
                setFollowing(true);
                onSeek(c.startSec);
              }}
              className="chapter-row"
            >
              <time>{formatHMS(c.startSec)}</time>
              <div>
                <p>{c.topic}</p>
                {c.subject && <ChapterTag subject={c.subject} />}
                {c.lengthLabel && <small>{c.lengthLabel}</small>}
              </div>
            </a>
          );
        })}
        {shown.length === 0 && <p className="chapter-empty">No chapter matches.</p>}

        {incompleteLwod && !filtering && (
          <div className="chapter-row chapter-unlogged">
            <time>{formatHMS(incompleteLwod.coveredUntilSec)}</time>
            <div>
              <p>
                {isLive
                  ? 'LWOD in progress. Chapters refresh every 5 min.'
                  : 'The rest of this VOD has not been logged on LWOD yet.'}
              </p>
              <span className="chapter-tag">
                <Icon name="clock" className="w-4 h-4" />
                {isLive ? 'In progress' : 'Unlogged'}
              </span>
              {incompleteLwod.missingSec > 0 && <small>{formatApproxDuration(incompleteLwod.missingSec)}</small>}
              {lwodUrl && (
                <a href={lwodUrl} target="_blank" rel="noreferrer">
                  LWOD sheet
                </a>
              )}
            </div>
          </div>
        )}
      </div>

      {activeIdx >= 0 && (!following || currentHidden) && (
        <button
          type="button"
          className="chapter-current"
          onClick={() => {
            setFilter('');
            setSubject('');
            setFollowing(true);
          }}
        >
          Current chapter
        </button>
      )}
    </div>
  );
});
