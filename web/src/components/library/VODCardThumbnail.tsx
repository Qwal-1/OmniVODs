import { useEffect, useState, type ImgHTMLAttributes } from 'react';
import { Link } from 'react-router-dom';
import { Tv } from 'lucide-react';
import type { VODListItem } from '../../api/client';
import { buildVodPath } from '../../lib/customVodUrl';
import { formatHMS } from '../../lib/format';
import { progressPercent, runtimeSec } from '../../lib/libraryProgress';
import { PlatformLink } from './PlatformLink';
import { SplitThumbnail } from './SplitThumbnail';

export function VODCardThumbnail({ vod, index, watched }: { vod: VODListItem; index: number; watched: boolean }) {
  const [ytThumbBroken, setYtThumbBroken] = useState(false);

  useEffect(() => {
    setYtThumbBroken(false);
  }, [vod.id, vod.thumbnailUrl]);

  const preferKickThumbForYt =
    vod.source === 'youtube' &&
    Boolean(vod.linkedKick?.thumbnailUrl) &&
    (ytThumbBroken || (!vod.fromYoutubeRss && !vod.isLive));
  const ytThumb = preferKickThumbForYt ? (vod.linkedKick?.thumbnailUrl || vod.thumbnailUrl) : vod.thumbnailUrl;
  const handleYtImgError = () => {
    if (vod.linkedKick?.thumbnailUrl && !ytThumbBroken) setYtThumbBroken(true);
  };
  const handleYtImgLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    if (
      vod.linkedKick?.thumbnailUrl &&
      !ytThumbBroken &&
      e.currentTarget.naturalWidth === 120 &&
      e.currentTarget.naturalHeight === 90
    ) {
      setYtThumbBroken(true);
    }
  };
  const hasSplit = vod.source === 'youtube' && Boolean(vod.linkedKick);
  const watchBase = buildVodPath(vod);
  const imgLoading = index < 6 ? 'eager' : 'lazy';
  const imgFetchPriority = index < 3 ? 'high' : undefined;

  const progressBar =
    !watched && vod.watchedSec > 0 ? (
      <div
        className="pointer-events-none absolute inset-x-0 bottom-0 z-30 h-1.5 bg-black/70"
        title={`Watched ${formatHMS(vod.watchedSec)}${runtimeSec(vod) > 0 ? ` / ${formatHMS(runtimeSec(vod))}` : ''}`}
      >
        <div
          className="h-full bg-progress transition-all"
          style={{ width: progressPercent(vod) + '%' }}
        />
      </div>
    ) : null;

  if (!hasSplit) {
    const externalHref =
      vod.source === 'youtube'
        ? `https://youtu.be/${encodeURIComponent(vod.externalId)}`
        : !vod.externalId.startsWith('hls-')
          ? `https://kick.com/destiny/videos/${encodeURIComponent(vod.externalId)}`
          : null;

    return (
      <div className="relative aspect-video rounded-xl bg-black overflow-hidden">
        <Link to={watchBase} className="block w-full h-full after:absolute after:inset-0 after:bg-linear-135 after:from-black/60 after:to-30%">
          {vod.thumbnailUrl ? (
            <img
              src={vod.thumbnailUrl}
              alt={vod.title}
              className="w-full h-full object-cover group-hover:scale-[1.02] transition-all duration-300"
              loading={imgLoading}
              decoding="async"
              fetchPriority={imgFetchPriority}
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-zinc-600">
              <Tv className="w-10 h-10" />
            </div>
          )}
        </Link>

        <PlatformLink
          platform={vod.source === 'youtube' ? 'youtube' : 'kick'}
          href={externalHref}
          className="absolute top-2 left-2 z-30"
        />

        {vod.isLive && (
          <span className="pointer-events-none absolute bottom-2 right-2 z-20 inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-red-600 text-[11px] font-bold tracking-wide text-white ">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-white" />
            </span>
            LIVE
          </span>
        )}
        {progressBar}
      </div>
    );
  }

  const kickThumb = vod.linkedKick?.thumbnailUrl || vod.thumbnailUrl;
  const ytExternalUrl = `https://youtu.be/${encodeURIComponent(vod.externalId)}`;
  const kickExternalUrl = `https://kick.com/${encodeURIComponent(vod.linkedKick?.slug || 'destiny')}/videos/${encodeURIComponent(vod.linkedKick!.uuid)}`;
  const image = (src: string, alt: string, extra?: ImgHTMLAttributes<HTMLImageElement>) =>
    src ? (
      <img
        src={src}
        alt={alt}
        className="w-full h-full object-cover"
        loading={imgLoading}
        decoding="async"
        {...extra}
      />
    ) : (
      <div className="w-full h-full bg-zinc-900" />
    );

  return (
    <SplitThumbnail
      youtube={{
        to: watchBase,
        externalHref: ytExternalUrl,
        image: image(ytThumb, `${vod.title} (YouTube)`, {
          fetchPriority: imgFetchPriority,
          onError: handleYtImgError,
          onLoad: handleYtImgLoad,
        }),
      }}
      kick={{
        to: buildVodPath(vod, true),
        externalHref: kickExternalUrl,
        image: image(kickThumb, `${vod.title} (Kick)`),
      }}
    >
      {/* Live badge in the bottom left, so it never overlaps the Kick logo */}
      {vod.isLive && (
        <span className="pointer-events-none absolute bottom-2 left-2 z-30 inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-red-600 text-[11px] font-bold tracking-wide text-white ">
          <span className="relative flex h-2 w-2">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75" />
            <span className="relative inline-flex rounded-full h-2 w-2 bg-white" />
          </span>
          LIVE
        </span>
      )}

      {progressBar}
    </SplitThumbnail>
  );
}
