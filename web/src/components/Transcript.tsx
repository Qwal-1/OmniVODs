import { PlaybackFollow, usePlaybackFollow } from './PlaybackFollow';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import { formatHMS } from '../lib/format';
import { activeCue, parseTranscript, type Cue } from '../lib/transcript';

async function lookup(id: string, signal: AbortSignal) {
  const response = await fetch(`/api/vods/${encodeURIComponent(id)}/transcript`, { signal, cache: 'no-store' });
  if (response.status !== 200) return null;
  return (await response.json()).url as string;
}

// Keep only the current video's captions, including while another tab is open.
export function useTranscript(id: string, open: boolean) {
  const [track, setTrack] = useState<{ id: string; url: string; cues?: Cue[] }>();
  const current = track?.id === id ? track : undefined;
  useEffect(() => {
    setTrack(undefined);
    if (!id) return;
    const controller = new AbortController();
    const { signal } = controller;
    lookup(id, signal).then(url => {
      if (url && !signal.aborted) setTrack({ id, url });
    }).catch(() => {}); // Optional metadata must never interrupt playback.
    return () => controller.abort();
  }, [id]);

  useEffect(() => {
    if (!open || !current || current.cues) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load(url: string) {
      // Refresh the signed URL once if the viewer opened the tab hours later.
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const response = await fetch(url + '&fmt=json3', {
            signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]), cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
          });
          if (response.ok) {
            const cues = parseTranscript(await response.json());
            if (signal.aborted) return;
            if (cues.length) {
              setTrack({ id, url, cues });
              return;
            }
          }
        } catch {
          if (signal.aborted) return;
        }
        if (attempt === 0) url = await lookup(id, signal).catch(() => null) ?? '';
        if (!url) break;
      }
      if (!signal.aborted) setTrack(undefined);
    }
    void load(current.url);
    return () => controller.abort();
  }, [id, open, current]);
  return current;
}

export function Transcript({ cues, time, onSeek }: {
  cues: Cue[]; time: number; onSeek: (seconds: number) => void;
}) {
  const [search, setSearch] = useState('');
  const [result, setResult] = useState(0);
  const { following, setFollowing, scrollHandlers } = usePlaybackFollow();
  const list = useRef<HTMLDivElement>(null);
  const query = search.trim().toLowerCase();
  const matches = useMemo(() => query
    ? cues.filter(cue => cue.text.toLowerCase().includes(query)) : cues, [cues, query]);
  const active = activeCue(cues, time);
  const rows = useVirtualizer({
    count: matches.length, getScrollElement: () => list.current,
    estimateSize: () => 56, overscan: 8,
  });

  useEffect(() => {
    rows.measure();
  }, [matches, rows]);
  const index = query ? result : following ? active : -1;
  useEffect(() => {
    const panel = list.current;
    if (!panel || index < 0 || index >= matches.length) return;
    const from = panel.scrollTop;
    const target = rows.getOffsetForIndex(index, 'center')?.[0];
    // Search and long seeks can cross thousands of unmeasured rows.
    if (query || target == null || Math.abs(target - from) > panel.clientHeight ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      rows.scrollToIndex(index, { align: 'center' });
      return;
    }
    if (Math.abs(target - from) < 1) return;

    // Ease nearby lines into place. Recheck the center as wrapped rows are
    // measured, and let a new cue or manual scroll interrupt immediately.
    let start: number | undefined;
    let frame: number;
    function advance(now: number) {
      start ??= now;
      const t = Math.min(1, (now - start) / 420);
      const eased = t * t * (3 - 2 * t);
      const center = rows.getOffsetForIndex(index, 'center')?.[0];
      if (!panel || center == null) return;
      panel.scrollTop = from + (center - from) * eased;
      if (t < 1) frame = requestAnimationFrame(advance);
    }
    frame = requestAnimationFrame(advance);
    return () => cancelAnimationFrame(frame);
  }, [index, matches, query, rows]);

  function move(step: number) {
    if (matches.length) setResult(i => (i + step + matches.length) % matches.length);
  }
  function clear() {
    setSearch('');
    setResult(0);
  }

  return (
    <section className="@container flex flex-col h-full bg-zinc-50 dark:bg-[#111214]" aria-label="YouTube transcript">
      <div className="flex flex-wrap items-center gap-1.5 p-2.5 max-lg:p-1.5 border-b border-zinc-200 dark:border-zinc-800/90 shrink-0">
        <div className="relative flex-1 min-w-20">
          <Search className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            className="w-full bg-white dark:bg-[#1a1c22] border border-zinc-300 dark:border-zinc-800 rounded px-2.5 pl-8 py-1.5 max-lg:landscape:py-1 text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-sky-500"
            value={search}
            aria-label="Search transcript"
            placeholder="Search transcript..."
            onChange={e => { setSearch(e.target.value); setResult(0); }}
            onKeyDown={e => {
              e.stopPropagation();
              if (e.key === 'Escape') clear();
              if (e.key === 'Enter') move(e.shiftKey ? -1 : 1);
            }}
          />
        </div>
        {query ? (
          <div className="flex items-center gap-1 ml-auto text-[11px] text-zinc-600 dark:text-zinc-400 [&>button]:p-1.5 [&>button]:rounded [&>button]:cursor-pointer [&>button:hover]:bg-zinc-200 dark:[&>button:hover]:bg-zinc-800">
            <span aria-live="polite" className="tabular-nums">{matches.length ? result + 1 : 0}/{matches.length}</span>
            <button aria-label="Previous match" disabled={!matches.length} onClick={() => move(-1)}><ChevronUp size={14} /></button>
            <button aria-label="Next match" disabled={!matches.length} onClick={() => move(1)}><ChevronDown size={14} /></button>
            <button aria-label="Clear search" onClick={clear}><X size={14} /></button>
          </div>
        ) : (
          <PlaybackFollow following={following} onChange={setFollowing} />
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain dgg-scroll" ref={list} {...scrollHandlers}>
        {!matches.length && <p className="p-4 text-center text-xs text-zinc-500">No matches</p>}
        <div className="relative" style={{ height: rows.getTotalSize() }}>
          {rows.getVirtualItems().map(row => {
            const cue = matches[row.index];
            const playing = cue === cues[active];
            const selected = query ? row.index === result : playing;
            const pos = query ? cue.text.toLowerCase().indexOf(query) : -1;
            return (
              <button key={row.key} ref={rows.measureElement} data-index={row.index}
                aria-current={playing ? 'time' : undefined}
                style={{ transform: `translateY(${row.start}px)` }}
                className={`absolute top-0 inset-x-0 w-full text-left px-3 py-2.5 max-lg:landscape:px-2 max-lg:landscape:py-1.5 transition-colors flex items-start gap-2.5 max-lg:landscape:gap-2 cursor-pointer border-b border-zinc-200 dark:border-zinc-800/50 motion-reduce:transition-none ${
                  selected ? 'bg-sky-500/15 shadow-[inset_2px_0_0_0_var(--color-sky-500)]' : 'hover:bg-zinc-100 dark:hover:bg-zinc-800/50'
                }`}
                onClick={() => { setResult(row.index); onSeek(cue.start); }}>
                <span className="font-mono text-[11px] text-sky-600 dark:text-sky-400 shrink-0 mt-0.5">{formatHMS(cue.start)}</span>
                <span className={`break-words min-w-0 flex-1 text-xs leading-snug ${selected ? 'text-zinc-950 dark:text-white' : 'text-zinc-700 dark:text-zinc-300'}`}>{pos < 0 ? cue.text : <>
                  {cue.text.slice(0, pos)}<mark className="rounded-sm bg-amber-300/40 dark:bg-amber-400/25 text-inherit">{cue.text.slice(pos, pos + query.length)}</mark>{cue.text.slice(pos + query.length)}
                </>}</span>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
