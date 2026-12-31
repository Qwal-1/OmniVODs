import {
  createContext,
  useId,
  useLayoutEffect,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useAuth } from '../../context/AuthContext';
import { ChartNoAxesColumn, X } from 'lucide-react';
import { ensureEmotesStylesheet } from '../chat/dggAssets';
import {
  columns,
  wave,
  hour,
  mapBins,
  markerX,
  peaks,
  type Gap,
  type Interval,
  type Reaction,
  type Bin,
} from './activity';
import './activity.css';

type Page = {
  intervals: Interval[];
  available: string[];
  reactionsPending: number[];
  pending: boolean;
  generate: boolean;
  automatic: boolean;
  covered: number[];
};
type Props = {
  live?: boolean;
  player: 'youtube' | 'kick';
  currentTime: number;
  id: string;
  origin: number;
  duration: number;
  gaps?: Gap[];
  seek: (t: number) => void;
};
const emptyGaps: Gap[] = [];
/** A random wait of 3 to 15 seconds, doubling with every failure in a row up to 2 to 10 minutes. */
const reconnectDelay = (failures: number) =>
  Math.min(2 ** failures, 40) * (3000 + Math.random() * 12_000);
const stamp = (t: number) =>
  [Math.floor(t / 3600), Math.floor(t / 60) % 60, Math.floor(t) % 60]
    .map((x) => String(x).padStart(2, '0'))
    .join(':');

function useActivity({ live, currentTime, player, id, origin, duration, gaps = emptyGaps, seek }: Props) {
  const { preferences, updatePreferences, loading } = useAuth();
  const visible = preferences.heatmapVisible ?? true;
  const markers = preferences.heatmapMarkers ?? true;
  const emoteCount = preferences.heatmapEmoteCount ?? 5;
  const dotCount = preferences.heatmapDotCount ?? 8;
  const [selected, select] = useState<string[]>([]);
  useEffect(() => {
    select([]);
    setOptions([]);
  }, [id]);
  const [pages, setPages] = useState<Page[]>([]);
  const [options, setOptions] = useState<string[]>([]);
  const [reload, refresh] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const filter = selected.join(',');
  const enabled = !!id && !loading && visible && origin > 0 && Number.isFinite(duration) && duration > 0;
  const from = Math.floor(origin / hour) * hour;
  const to = Math.ceil((origin + duration * 1000 + (gaps.at(-1)?.extraMs ?? 0)) / hour) * hour;
  const urls = useMemo(() => {
    const list: string[] = [];
    if (enabled && Number.isSafeInteger(from) && Number.isSafeInteger(to))
      for (let h = from; h < to; h += 24 * hour) {
        list.push(
          '/api/vods/' +
            encodeURIComponent(id) +
            '/chat-activity?from=' +
            h +
            '&to=' +
            Math.min(to, h + 24 * hour)
        );
      }
    return list;
  }, [id, enabled, from, to]);
  useEffect(() => setPages([]), [id, enabled, from, filter]);
  useEffect(() => {
    if (!live || !enabled) return;
    let events: EventSource;
    let reconnect: number | undefined;
    let failures = 0;
    const connect = () => {
      events = new EventSource('/api/chat-activity/events');
      events.onopen = () => {
        failures = 0;
      };
      // Every connection starts with a message, so a new one also loads what was missed.
      events.onmessage = () => refresh((n) => n + 1);
      // The browser gives up when a restarting server answers with an error, and otherwise every
      // open page would return at the same moment. Reconnect here, spread out and ever more slowly.
      events.onerror = () => {
        events.close();
        reconnect = window.setTimeout(connect, reconnectDelay(failures++));
      };
    };
    connect();
    // Ask once per live player, independent of playback, filters and SSE updates.
    const controller = new AbortController();
    const recovery = window.setTimeout(() => {
      void fetch('/api/vods/' + encodeURIComponent(id) + '/chat-activity?recover=1', {
        method: 'POST',
        signal: controller.signal,
      }).catch(() => {}); // The worker also checks at every five-minute boundary.
    }, 250);
    return () => {
      window.clearTimeout(recovery);
      window.clearTimeout(reconnect);
      controller.abort();
      events.close();
    };
  }, [live, enabled, id]);
  useEffect(() => {
    setError('');
    if (!urls.length) {
      setBusy(false);
      return;
    }
    ensureEmotesStylesheet();
    const controller = new AbortController();
    const { signal } = controller;
    let delay = 2000;
    let completed = 0;
    const requested = new Set<string>();
    async function read() {
      try {
        const next: Page[] = [];
        for (const url of urls) {
          const res = await fetch(url + '&emotes=' + encodeURIComponent(filter), {
            signal,
            cache: 'no-cache',
          });
          if (!res.ok) throw Error();
          next.push(await res.json());
        }
        if (signal.aborted) return;
        setBusy(false);
        setPages(next);
        setOptions(next.flatMap((p) => p.available));
        let queued = false;
        for (const [i, page] of next.entries()) {
          const url = urls[i];
          if (!page.automatic || requested.has(url)) continue;
          setBusy(true);
          const res = await fetch(url + '&auto=1', { method: 'POST', signal });
          if (!res.ok) throw Error();
          requested.add(url);
          queued = true;
        }
        if (queued || next.some((p) => p.pending)) {
          const count = next.reduce((n, p) => n + p.covered.length, 0);
          if (count !== completed) delay = 2000;
          completed = count;
          timer = window.setTimeout(read, delay);
          delay = Math.min(delay * 2, 30000);
        }
      } catch {
        if (!signal.aborted) {
          setBusy(false);
          setError('Activity unavailable');
        }
      }
    }
    let timer = window.setTimeout(read, 250);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [urls, filter, reload]);
  const post = useRef<AbortController | null>(null);
  useEffect(() => () => post.current?.abort(), [urls]);
  async function generate() {
    const controller = new AbortController();
    post.current = controller;
    setBusy(true);
    try {
      for (const [i, url] of urls.entries()) {
        if (!pages[i]?.generate) continue;
        const res = await fetch(url, { method: 'POST', signal: controller.signal });
        if (!res.ok)
          throw Error(res.status === 422 ? 'Outside generation window' : 'Could not queue activity');
      }
      refresh((n) => n + 1);
    } catch (e) {
      if (!controller.signal.aborted) {
        setError((e as Error).message);
        setBusy(false);
      }
    }
  }
  const bins = useMemo(
    () =>
      mapBins(
        pages.flatMap((p) => p.intervals),
        origin,
        duration,
        gaps,
        pages.flatMap((p) => p.reactionsPending),
        !!filter
      ),
    [pages, origin, duration, gaps, filter]
  );
  const available = useMemo(() => [...new Set([...selected, ...options])].sort(), [options, selected]);
  const covered = useMemo(() => bins.reduce((n, b) => n + (b.value < 0 ? 0 : b.end - b.sec), 0), [bins]);
  const coverage = Math.round((100 * covered) / duration) || 0;
  const pending = busy || pages.some((p) => p.pending);
  const missing = covered < duration - 0.01 || pages.some((p) => p.reactionsPending.length);
  const status =
    error ||
    (!origin || !duration
      ? 'No replay timing'
      : !pages.length
        ? 'Loading…'
        : pending
          ? 'Generating…'
          : !covered
            ? ''
            : filter && !bins.some((b) => b.value > 0)
              ? 'No matches'
              : pages.some((p) => p.reactionsPending.length)
                ? 'Reactions pending'
                : '');
  return {
    currentTime,
    emoteCount,
    setEmoteCount: (heatmapEmoteCount: number) => updatePreferences({ heatmapEmoteCount }),
    dotCount,
    setDotCount: (heatmapDotCount: number) => updatePreferences({ heatmapDotCount }),
    color: player === 'kick' ? 'var(--color-kick-fill)' : 'var(--color-youtube-fill)',
    hasCoverage: covered > 0,
    visible,
    setVisible: (heatmapVisible: boolean) => updatePreferences({ heatmapVisible }),
    markers,
    setMarkers: (heatmapMarkers: boolean) => updatePreferences({ heatmapMarkers }),
    selected,
    select,
    bins,
    available,
    coverage,
    pending,
    status,
    duration,
    seek,
    generate: missing && pages.some((p) => p.generate) && !pending ? generate : undefined,
    retry: error ? () => refresh((n) => n + 1) : undefined,
  };
}
type State = ReturnType<typeof useActivity>;
const Context = createContext<State | null>(null);
export function ActivityProvider({ children, ...props }: Props & { children: ReactNode }) {
  const data = useActivity(props);
  return <Context.Provider value={props.id ? data : null}>{children}</Context.Provider>;
}

function Emote({ reaction: r }: { reaction: Reaction }) {
  return (
    <span className="whitespace-nowrap" aria-label={r.name + ' ×' + r.count}>
      <span className={'emote ' + r.name} aria-hidden="true">
        {r.name}
      </span>{' '}
      ×{r.count}
    </span>
  );
}

function Filters({ data: d }: { data: State }) {
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const term = query.trim().toLowerCase();
  const matches = term
    ? d.available.filter((name) => !d.selected.includes(name) && name.toLowerCase().includes(term))
    : [];
  const starts = (name: string) => name.toLowerCase().startsWith(term);
  const options = matches.sort((a, b) => Number(starts(b)) - Number(starts(a))).slice(0, 4);
  const active = Math.min(index, options.length - 1);
  const full = d.selected.length >= 5;

  function choose(name: string) {
    if (full) return;
    d.select([...d.selected, name].sort());
    setQuery('');
    setIndex(0);
    input.current?.focus();
  }
  useLayoutEffect(() => {
    if (term) {
      const menu = input.current?.closest('.activity-menu');
      if (menu) menu.scrollTop = menu.scrollHeight;
    }
  }, [term]);

  return (
    <div className="space-y-2 border-t border-zinc-200 dark:border-zinc-800 pt-3">
      <div className="flex items-center justify-between">
        <label className="font-medium" htmlFor={listId + '-input'}>
          Filter chat activity by emotes
        </label>
        {d.selected.length > 0 && (
          <button
            type="button"
            className="text-sky-600 dark:text-sky-300 hover:underline"
            onClick={() => {
              d.select([]);
              setQuery('');
            }}
          >
            Clear
          </button>
        )}
      </div>
      <p className="text-[11px] leading-4 text-zinc-500 dark:text-zinc-400">Choose up to 5 emotes.</p>
      {d.selected.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {d.selected.map((name) => (
            <button
              type="button"
              key={name}
              aria-label={'Remove ' + name}
              className="inline-flex max-w-full items-center gap-1 rounded bg-sky-100 dark:bg-sky-500/15 px-1.5 py-1 text-sky-800 dark:text-sky-200 hover:bg-sky-200 dark:hover:bg-sky-500/25"
              onClick={() => d.select(d.selected.filter((n) => n !== name))}
            >
              <span className={'emote ' + name} aria-hidden="true" />
              <span className="truncate" title={name}>
                {name}
              </span>
              <X className="shrink-0" size={12} />
            </button>
          ))}
        </div>
      )}
      <div className="relative">
        <input
          ref={input}
          id={listId + '-input'}
          role="combobox"
          autoComplete="off"
          spellCheck={false}
          aria-autocomplete="list"
          aria-expanded={!!options.length}
          aria-controls={options.length ? listId : undefined}
          aria-activedescendant={active >= 0 ? listId + '-' + active : undefined}
          className="w-full rounded-md border border-zinc-300 bg-zinc-50 px-2.5 py-2 outline-none focus:border-sky-500 dark:border-zinc-700 dark:bg-zinc-900"
          disabled={full}
          placeholder={full ? '5 emotes selected' : 'Type an emote name…'}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setIndex(0);
          }}
          onBlur={() => setQuery('')}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Escape' && query) {
              e.stopPropagation();
              setQuery('');
              return;
            }
            if (!options.length) return;
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setIndex((active + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              choose(options[active]);
            }
          }}
        />
        {term && (
          <div className="absolute z-10 bottom-full mb-1 inset-x-0 rounded-md border border-zinc-200 bg-white p-1 shadow-lg dark:border-zinc-700 dark:bg-menu">
            {options.length ? (
              <div id={listId} role="listbox" aria-label="Emote suggestions">
                {options.map((name, i) => (
                  <div
                    key={name}
                    role="option"
                    id={listId + '-' + i}
                    aria-selected={i === active}
                    onPointerDown={(e) => e.preventDefault()}
                    onMouseDown={(e) => e.preventDefault()}
                    onPointerMove={() => setIndex(i)}
                    onClick={() => choose(name)}
                    className={
                      'flex h-7 cursor-pointer items-center gap-2 rounded px-2 ' +
                      (i === active ? 'bg-sky-100 dark:bg-sky-500/20' : '')
                    }
                  >
                    <span className={'emote ' + name} aria-hidden="true" />
                    <span className="truncate" title={name}>
                      {name}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p role="status" className="p-2 text-zinc-500 dark:text-zinc-400">
                No matching emotes
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function HeatmapSwitch({
  label,
  checked,
  change,
}: {
  label: string;
  checked: boolean;
  change: (value: boolean) => void;
}) {
  return (
    <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
      <span>{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => change(!checked)}
        className={
          'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ' +
          (checked ? 'bg-go' : 'bg-zinc-300 dark:bg-zinc-700')
        }
      >
        <span
          className={
            'inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform ' +
            (checked ? 'translate-x-4.5' : 'translate-x-1')
          }
        />
      </button>
    </label>
  );
}

function MarkerCount({
  label,
  value,
  max,
  change,
}: {
  label: string;
  value: number;
  max: number;
  change: (n: number) => void;
}) {
  // Keep pointer drags local until release, avoiding a request per slider step.
  const [draft, setDraft] = useState<number>();
  const dragging = useRef(false);
  return (
    <label className="block space-y-1">
      <span className="flex justify-between">
        {label}
        <span aria-hidden="true" className="font-mono text-[11px] text-sky-600 dark:text-sky-300">
          {draft ?? value}
        </span>
      </span>
      <input
        type="range"
        min={0}
        max={max}
        value={draft ?? value}
        onPointerDown={(e) => {
          dragging.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onLostPointerCapture={(e) => {
          dragging.current = false;
          setDraft(undefined);
          if (e.currentTarget.valueAsNumber !== value) change(e.currentTarget.valueAsNumber);
        }}
        onChange={(e) =>
          dragging.current ? setDraft(e.target.valueAsNumber) : change(e.target.valueAsNumber)
        }
        className="block w-full cursor-pointer accent-sky-500"
      />
    </label>
  );
}

/** Chat activity per 15 seconds, or undefined where the heatmap is off. */
export function useActivityBins() {
  return useContext(Context)?.bins;
}

/** Hides the heatmap and its settings from the player inside. */
export function WithoutActivity({ children }: { children: ReactNode }) {
  return <Context.Provider value={null}>{children}</Context.Provider>;
}

export function useTimelineHover() {
  const [position, setPosition] = useState<{ fraction: number; peak?: Bin } | null>(null);
  const [width, setWidth] = useState(1);
  const hoverPct = position?.fraction ?? null;
  const clear = () => setPosition(null);
  const show = (fraction: number, peak?: Bin) =>
    setPosition({ fraction: Math.max(0, Math.min(1, fraction)), peak });
  return { hoverPct, peak: position?.peak, clear, show, width, setWidth };
}
type Hover = ReturnType<typeof useTimelineHover>;

export function ActivityPreview({ hover }: { hover: Hover }) {
  const d = useContext(Context);
  const bins = d?.bins;
  const duration = d?.duration;
  const { width, hoverPct, peak } = hover;
  const bars = useMemo(
    () => (bins && duration ? columns(bins, width, duration) : []),
    [bins, width, duration]
  );
  if (!d?.hasCoverage || !d.visible || hoverPct === null) return null;
  const active = peak ?? bars[Math.min(width - 1, Math.floor(hoverPct * width))];
  if (!active) return null;
  return (
    <div className="activity-preview text-[11px] text-zinc-200" role="status">
      <div className="activity-total">
        <span className="activity-start">{stamp(active.sec)} · </span>
        {active.messages} messages / 15s
      </div>
      {!active.reactions ? (
        'Reactions pending'
      ) : (
        <>
          {!!d.selected.length && <div>{active.selected} distinct chatters</div>}
          {!!active.top.length && (
            <div className="flex items-center justify-center gap-2">
              {active.top.slice(0, 3).map((r) => (
                <Emote key={r.name} reaction={r} />
              ))}
            </div>
          )}
        </>
      )}
      {peak && <div>Play setup at {stamp(Math.max(0, peak.sec - 15))}</div>}
    </div>
  );
}

function Graph({ data: d, hover }: { data: State; hover: Hover }) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  const { width, setWidth, peak, hoverPct } = hover;
  const preview = hoverPct === null ? undefined : hoverPct * d.duration;
  const setPreview = (seconds?: number) =>
    seconds === undefined ? hover.clear() : hover.show(seconds / d.duration);
  useEffect(() => {
    const observer = new ResizeObserver(([e]) => setWidth(Math.max(1, Math.floor(e.contentRect.width))));
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, [setWidth]);
  const { bins, duration, markers, emoteCount, dotCount } = d;
  const { bars, heights, path } = useMemo(() => wave(bins, width, duration), [bins, width, duration]);
  const points = useMemo(
    () => (markers ? peaks(bins, width, duration, emoteCount, dotCount) : []),
    [bins, width, duration, markers, emoteCount, dotCount]
  );
  // A scrub reveals the dot without snapping the playhead to its setup jump.
  const highlighted =
    peak ??
    (hoverPct === null
      ? undefined
      : points.find(
          ({ dot, bin }) => dot && Math.abs(markerX(bin.sec, width, duration) - hoverPct * width) <= 12
        )?.bin);
  // Anchor the shared card to the visible markers, excluding the settings row.
  useLayoutEffect(() => {
    const plot = ref.current!;
    const timeline = plot.closest<HTMLElement>('.player-timeline')!;
    const emotes = plot.querySelectorAll<HTMLElement>(
      '.activity-marker:not(.activity-dot) .emote, .activity-dot.is-active .emote'
    );
    function position() {
      const bounds = plot.getBoundingClientRect();
      let top = bounds.top;
      for (const emote of emotes) top = Math.min(top, emote.getBoundingClientRect().top);
      timeline.style.setProperty(
        '--preview-bottom',
        timeline.getBoundingClientRect().bottom - top + 4 + 'px'
      );
    }
    const observer = new ResizeObserver(position);
    observer.observe(timeline);
    observer.observe(plot);
    emotes.forEach((emote) => observer.observe(emote));
    position();
    return () => observer.disconnect();
  }, [points, highlighted]);
  const fraction = hoverPct ?? Math.min(1, Math.max(0, d.currentTime / duration));
  const index = Math.min(width - 1, Math.floor(width * fraction));
  const active = peak ?? bars[index];
  const jump = (p: Bin) => d.seek(Math.max(0, p.sec - 15));
  const label = (p: Bin) =>
    stamp(p.sec) + ' · ' + p.leader!.name + ' ×' + p.leader!.count + ' · Play setup';
  const timeAt = (clientX: number) => {
    const rect = ref.current!.getBoundingClientRect();
    return duration * Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };
  const height = 34;
  // A nearby spike can be taller than the center of the emote. Leave the
  // same clearance over the curve while keeping the marker's true timestamp.
  function markerBottom(bin: Bin) {
    const x = Math.floor(markerX(bin.sec, width, duration));
    const crest = Math.max(...heights.slice(Math.max(0, x - 14), x + 15));
    return `calc(5px + ${crest * 100}%)`;
  }
  return (
    <>
      <div
        ref={ref}
        className="activity-plot"
        style={{ height, marginTop: points.length ? 29 : 0, color: d.color }}
        onBlur={hover.clear}
      >
        <svg
          viewBox={'0 0 ' + width + ' 100'}
          preserveAspectRatio="none"
          width="100%"
          height="100%"
          aria-hidden
        >
          {['played', 'ahead'].map((side, i) => {
            const ink = i ? '#f4f6fb' : d.color;
            const name = id + side;
            return (
              <g key={side} className={'activity-' + side}>
                <defs>
                  <linearGradient id={name} x1="0" y1="0" x2="0" y2="1">
                    <stop stopColor={ink} stopOpacity={i ? 0.75 : 0.98} />
                    <stop offset=".52" stopColor={ink} stopOpacity={i ? 0.42 : 0.68} />
                    <stop offset="1" stopColor={ink} stopOpacity=".12" />
                  </linearGradient>
                  <clipPath id={name + 'Clip'}>
                    <rect
                      x={i ? fraction * width : 0}
                      width={width * (i ? 1 - fraction : fraction)}
                      height="100"
                    />
                  </clipPath>
                </defs>
                <path
                  clipPath={'url(#' + name + 'Clip)'}
                  d={path}
                  fill={'url(#' + name + ')'}
                  stroke={ink}
                  strokeOpacity=".7"
                  strokeWidth="1"
                  vectorEffect="non-scaling-stroke"
                  strokeLinejoin="round"
                />
              </g>
            );
          })}
          {hoverPct !== null && (
            <line
              x1={fraction * width}
              x2={fraction * width}
              y2="100"
              stroke="white"
              strokeOpacity=".8"
            />
          )}
        </svg>
        <div
          role="slider"
          tabIndex={0}
          className="activity-surface"
          aria-label="Seek using chat activity"
          aria-valuemin={0}
          aria-valuemax={duration}
          aria-valuenow={fraction * duration}
          aria-valuetext={
            stamp(fraction * duration) +
            (active && active.value >= 0 ? ' · ' + active.messages + ' messages' : '')
          }
          onPointerMove={(e) => setPreview(timeAt(e.clientX))}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setPreview(timeAt(e.clientX));
          }}
          onPointerCancel={hover.clear}
          onPointerUp={(e) => {
            if (e.button === 0) d.seek(timeAt(e.clientX));
            if (e.pointerType === 'touch') hover.clear();
          }}
          onFocus={(e) => {
            if (e.currentTarget.matches(':focus-visible')) setPreview(d.currentTime);
          }}
          onKeyDown={(e) => {
            const t = preview ?? d.currentTime;
            switch (e.key) {
              case 'ArrowLeft':
              case 'ArrowDown':
                setPreview(Math.max(0, t - 15));
                break;
              case 'ArrowRight':
              case 'ArrowUp':
                setPreview(Math.min(duration, t + 15));
                break;
              case 'Home':
                setPreview(0);
                break;
              case 'End':
                setPreview(duration);
                break;
              case 'Enter':
              case ' ':
                d.seek(t);
                break;
              case 'Escape':
                setPreview(undefined);
                break;
              default:
                return;
            }
            e.preventDefault();
          }}
        />
        {points.map(({ bin: p, dot }) => (
          <button
            className={
              'activity-marker' +
              (dot ? ' activity-dot' : '') +
              (highlighted === p ? ' is-active' : '') +
              (peak === p ? ' is-targeted' : '')
            }
            style={{
              left: markerX(p.sec, width, duration),
              bottom: markerBottom(p),
            }}
            key={p.start}
            aria-label={label(p)}
            onPointerEnter={() => hover.show(p.sec / duration, p)}
            onPointerLeave={hover.clear}
            onFocus={() => hover.show(p.sec / duration, p)}
            onClick={() => jump(p)}
          >
            <span className={'emote ' + p.leader!.name}>{p.leader!.name}</span>
          </button>
        ))}
      </div>
    </>
  );
}

export function ActivityControl({ hover, visible }: { hover: Hover; visible: boolean }) {
  const d = useContext(Context);
  const interacting = hover.hoverPct !== null;
  const [linger, setLinger] = useState(false);
  useEffect(() => {
    if (interacting) {
      setLinger(true);
      return;
    }
    if (!linger) return;
    const timer = window.setTimeout(() => setLinger(false), 3000);
    return () => clearTimeout(timer);
  }, [interacting, linger]);
  if (!d) return null;
  return (
    <div
      className="activity-control"
      data-expanded={visible || interacting || linger}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {d.hasCoverage && d.visible && <Graph hover={hover} data={d} />}
    </div>
  );
}

export function ActivitySettings() {
  const d = useContext(Context);
  const [open, toggle] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  function close() {
    toggle(false);
    trigger.current?.focus();
  }
  useEffect(() => {
    if (!open) return;
    function outside(event: Event) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) toggle(false);
    }
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
    };
  }, [open]);
  if (!d) return null;
  const active = d.visible && d.hasCoverage;
  return (
    <div
      ref={root}
      className="activity-settings"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') close();
      }}
    >
      <button
        type="button"
        ref={trigger}
        className="activity-toggle"
        style={{ color: active ? d.color : undefined }}
        aria-expanded={open}
        aria-label="Heatmap settings"
        title="Heatmap settings"
        onClick={() => toggle(!open)}
      >
        <ChartNoAxesColumn size={14} />
      </button>
      {open && (
        <section
          className="activity-menu dgg-scroll rounded-lg bg-white dark:bg-menu border border-zinc-200 dark:border-zinc-700/90 shadow-2xl p-3 space-y-3.5 text-xs text-zinc-700 dark:text-zinc-200"
          aria-label="Heatmap settings"
        >
          <div className="flex items-center justify-between border-b border-zinc-200 dark:border-zinc-800 pb-2">
            <span className="font-semibold text-zinc-900 dark:text-zinc-100">Heatmap Settings</span>
            <button
              type="button"
              aria-label="Close heatmap settings"
              onClick={close}
              className="p-0.5 rounded text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-zinc-800"
            >
              <X size={14} />
            </button>
          </div>
          <div className="space-y-3">
            <HeatmapSwitch label="Show heatmap" checked={d.visible} change={d.setVisible} />
            {d.visible && (
              <>
                <div className="space-y-1">
                  <HeatmapSwitch label="Show peak markers" checked={d.markers} change={d.setMarkers} />
                  {d.markers && (
                    <p className="text-[11px] leading-4 text-zinc-500 dark:text-zinc-400">
                      Select an emote or dot on the heatmap to start playback 15 seconds before that
                      peak.
                    </p>
                  )}
                </div>
                {d.markers && (
                  <div className="activity-counts">
                    <MarkerCount
                      label="Max emote peaks"
                      value={d.emoteCount}
                      max={10}
                      change={d.setEmoteCount}
                    />
                    <MarkerCount
                      label="Max white dots"
                      value={d.dotCount}
                      max={15}
                      change={d.setDotCount}
                    />
                  </div>
                )}
                <div
                  className="flex items-center justify-between gap-1 text-[11px] text-zinc-500 dark:text-zinc-400"
                  aria-live="polite"
                >
                  <span>
                    {d.status || (d.selected.length ? 'Distinct chatters / 15s' : 'Messages / 15s')}
                  </span>
                  <span>{d.coverage}% covered</span>
                </div>
                {d.generate && (
                  <button
                    className="text-sky-600 dark:text-sky-300 hover:underline"
                    onClick={d.generate}
                  >
                    Generate missing activity
                  </button>
                )}
                {d.retry && (
                  <button className="text-sky-600 dark:text-sky-300 hover:underline" onClick={d.retry}>
                    Retry
                  </button>
                )}
              </>
            )}
          </div>
          {d.visible && <Filters data={d} />}
        </section>
      )}
    </div>
  );
}
