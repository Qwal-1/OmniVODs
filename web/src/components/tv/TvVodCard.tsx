import { useEffect, useRef, useState } from 'react';
import type { VODListItem } from '../../api/client';
import { formatDay, formatDuration } from '../../lib/format';
import { isVodWatched, progressPercent, runtimeSec } from '../../lib/libraryProgress';
import { Eye } from '../Eye';
import { PlatformLogo } from '../library/PlatformLogo';
import { below, stroke } from '../library/splitCurve';

// The line of the website's cards at rest. It doesn't move here, so the TV has nothing to animate.
const KICK_SIDE = { clipPath: below('7') };
const SEAM = { clipPath: stroke('7', 0.55) };

/** A VOD in the TV library, in the look of the website's cards. */
export function TvVodCard({ vod, focused, onOpen }: { vod: VODListItem; focused: boolean; onOpen: () => void }) {
  const ref = useRef<HTMLButtonElement | null>(null);
  const [thumbBroken, setThumbBroken] = useState(false);
  const watched = isVodWatched(vod);
  const pct = watched ? 0 : progressPercent(vod);
  const kickThumb = vod.linkedKick?.thumbnailUrl;
  const split = vod.source === 'youtube' && Boolean(vod.linkedKick);
  const thumb = kickThumb && (thumbBroken || (vod.source === 'youtube' && !vod.fromYoutubeRss && !vod.isLive))
    ? kickThumb
    : vod.thumbnailUrl || kickThumb;
  const secondThumb = split && kickThumb && kickThumb !== thumb ? kickThumb : null;

  // At once, so the page keeps up with a held key.
  useEffect(() => {
    if (focused) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [focused]);

  return (
    <button
      ref={ref}
      type="button"
      onClick={onOpen}
      className={`tv-card text-left flex flex-col p-2.5 rounded-3xl cursor-pointer scroll-my-4 ${
        focused ? 'bg-(--lid-surface) ring-4 ring-go' : ''
      }`}
    >
      <div className="relative aspect-video w-full rounded-2xl bg-black overflow-hidden">
        {thumb && (
          <img
            src={thumb}
            alt=""
            loading="lazy"
            decoding="async"
            className="w-full h-full object-cover"
            onError={() => setThumbBroken(true)}
            onLoad={(e) => {
              // YouTube sends this small grey picture for videos it no longer shows.
              if (e.currentTarget.naturalWidth === 120 && e.currentTarget.naturalHeight === 90) setThumbBroken(true);
            }}
          />
        )}
        {secondThumb && (
          <img
            src={secondThumb}
            alt=""
            loading="lazy"
            decoding="async"
            className="absolute inset-0 w-full h-full object-cover"
            style={KICK_SIDE}
          />
        )}
        <div className="absolute inset-0 bg-linear-135 from-black/60 via-transparent via-30% to-transparent" />
        {split && <div className="absolute inset-0 bg-page" style={SEAM} />}
        <PlatformLogo platform={vod.source === 'kick' ? 'kick' : 'youtube'} className="absolute top-2 left-2" />
        {split && <PlatformLogo platform="kick" className="absolute bottom-2 right-2" />}
        {vod.isLive && (
          <span className="absolute bottom-3 left-3 px-2.5 py-0.5 rounded-full bg-red-600 text-sm font-bold text-white">LIVE</span>
        )}
        {pct > 0 && (
          <div className="absolute inset-x-0 bottom-0 h-1.5 bg-black/70">
            <div className="h-full bg-progress" style={{ width: `${pct}%` }} />
          </div>
        )}
      </div>

      <div className="pt-2.5 px-1 flex items-start gap-2.5">
        {!vod.isLive && (
          <span className="shrink-0 text-zinc-400">
            <Eye state={watched ? 'shut' : vod.watchedSec > 0 ? 'half' : 'open'} className="w-[42px] h-[30px]" />
            {watched && <span className="sr-only">Watched</span>}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="text-lg font-bold leading-snug line-clamp-2 text-white">{vod.title}</div>
          <div className="mt-0.5 flex flex-wrap gap-x-3 text-sm text-zinc-300">
            <span>{vod.date ? formatDay(vod.date) : 'Unknown date'}</span>
            {vod.chapterCount > 0 && <span>{vod.chapterCount} {vod.chapterCount === 1 ? 'chapter' : 'chapters'}</span>}
            {!vod.isLive && runtimeSec(vod) > 0 && <span>{formatDuration(runtimeSec(vod))}</span>}
          </div>
        </div>
      </div>
    </button>
  );
}
