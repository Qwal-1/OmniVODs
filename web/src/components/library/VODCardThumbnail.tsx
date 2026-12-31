import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink, Tv } from 'lucide-react';
import type { VODListItem } from '../../api/client';
import { buildVodPath } from '../../lib/customVodUrl';
import { formatHMS } from '../../lib/format';
import { progressPercent, runtimeSec } from '../../lib/libraryProgress';
import { KickLogo, YouTubeLogo } from '../BrandLogos';

export function VODCardThumbnail({ vod, index, watched }: { vod: VODListItem; index: number; watched: boolean }) {
  const [hovered, setHovered] = useState<'youtube' | 'kick' | null>(null);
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
  const [topLayer, setTopLayer] = useState<'youtube' | 'kick'>('kick');
  const hoveredRef = useRef<'youtube' | 'kick' | null>(null);
  const rectRef = useRef<DOMRect | null>(null);
  const hasSplit = vod.source === 'youtube' && Boolean(vod.linkedKick);
  const watchBase = buildVodPath(vod);
  const kickWatchPath = buildVodPath(vod, true);
  const imgLoading = index < 6 ? 'eager' : 'lazy';
  const imgFetchPriority = index < 3 ? 'high' : undefined;

  const progressBar =
    !watched && vod.watchedSec > 0 ? (
      <div
        className="pointer-events-none absolute inset-x-0 bottom-0 z-30 h-1 bg-zinc-800/90"
        title={`Watched ${formatHMS(vod.watchedSec)}${runtimeSec(vod) > 0 ? ` / ${formatHMS(runtimeSec(vod))}` : ''}`}
      >
        <div
          className="h-full bg-red-500 transition-all"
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

    const badgeClasses = `inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold tracking-tight backdrop-blur-md shadow-lg border transition-transform duration-200 ${
      vod.source === 'youtube'
        ? 'bg-black/75 border-red-500/40 text-white hover:scale-105 hover:border-red-500 hover:bg-black/90'
        : 'bg-black/80 border-[#53FC18]/45 text-[#53FC18] hover:scale-105 hover:border-[#53FC18] hover:bg-black/95'
    }`;

    const badgeInner = (
      <>
        {vod.source === 'youtube' ? (
          <YouTubeLogo className="w-5 h-3.5 shrink-0" />
        ) : (
          <KickLogo className="w-4 h-4 shrink-0" />
        )}
        {vod.source === 'youtube' ? 'YouTube' : 'Kick'}
      </>
    );

    return (
      <div className="relative aspect-video bg-black overflow-hidden">
        <Link to={watchBase} className="block w-full h-full">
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

        <div className="absolute top-2.5 left-2.5 z-30 flex items-center gap-1.5">
          {externalHref ? (
            <a
              href={externalHref}
              target="_blank"
              rel="noreferrer"
              className={`group/badge ${badgeClasses}`}
              title={vod.source === 'youtube' ? 'Open VOD on YouTube' : 'Open VOD on Kick'}
            >
              {badgeInner}
              <ExternalLink className="w-0 h-3 opacity-0 group-hover/badge:w-3 group-hover/badge:opacity-90 transition-all duration-200 shrink-0" />
            </a>
          ) : (
            <span className={badgeClasses}>{badgeInner}</span>
          )}
        </div>

        {vod.isLive ? (
          <span className="pointer-events-none absolute bottom-2 right-2 z-20 inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-red-600 text-[11px] font-bold tracking-wide text-white shadow-lg">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-white" />
            </span>
            LIVE
          </span>
        ) : (
          vod.durationSec > 0 && (
            <span className="pointer-events-none absolute bottom-2 right-2 z-20 px-1.5 py-0.5 rounded bg-black/80 text-[11px] font-mono text-white">
              {formatHMS(vod.durationSec)}
            </span>
          )
        )}
        <div
          className={`pointer-events-none absolute inset-0 z-20 rounded-t-[11px] transition-all duration-[450ms] ${
            vod.source === 'youtube'
              ? 'group-hover:ring-2 group-hover:ring-inset group-hover:ring-[#FF0000] group-hover:shadow-[inset_0_0_18px_rgba(255,0,0,0.4)]'
              : 'group-hover:ring-2 group-hover:ring-inset group-hover:ring-[#53FC18] group-hover:shadow-[inset_0_0_18px_rgba(83,252,24,0.35)]'
          }`}
        />
        {progressBar}
      </div>
    );
  }

  const kickThumb = vod.linkedKick?.thumbnailUrl || vod.thumbnailUrl;
  const ytExternalUrl = `https://youtu.be/${encodeURIComponent(vod.externalId)}`;
  const kickExternalUrl = `https://kick.com/${encodeURIComponent(vod.linkedKick?.slug || 'destiny')}/videos/${encodeURIComponent(vod.linkedKick!.uuid)}`;
  const ytClip =
    hovered === 'youtube'
      ? 'polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%)'
      : 'polygon(0% 0%, 100% 0%, 0% 100%, 0% 100%)';
  const kickClip =
    hovered === 'kick'
      ? 'polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%)'
      : 'polygon(100% 0%, 100% 0%, 100% 100%, 0% 100%)';

  const handleMouseEnter = (e: React.MouseEvent<HTMLDivElement>) => {
    rectRef.current = e.currentTarget.getBoundingClientRect();
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = rectRef.current ?? e.currentTarget.getBoundingClientRect();
    rectRef.current = rect;
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    const side: 'youtube' | 'kick' = nx + ny < 1 ? 'youtube' : 'kick';
    if (hoveredRef.current !== side) {
      hoveredRef.current = side;
      setHovered(side);
      setTopLayer(side);
    }
  };

  const handleMouseLeave = () => {
    rectRef.current = null;
    if (hoveredRef.current !== null) {
      hoveredRef.current = null;
      setHovered(null);
    }
  };

  return (
    <div
      className="relative aspect-video bg-black overflow-hidden select-none"
      onMouseEnter={handleMouseEnter}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
    >
      {/* Top-Left Triangle: YouTube */}
      <Link
        to={watchBase}
        style={{ clipPath: ytClip }}
        className={`absolute inset-0 block transition-[clip-path] duration-[450ms] ease-out ${
          topLayer === 'youtube' ? 'z-20' : 'z-10'
        }`}
        title="Watch on YouTube (OmniBased)"
      >
        {ytThumb ? (
          <img
            src={ytThumb}
            alt={`${vod.title} (YouTube)`}
            className="w-full h-full object-cover"
            loading={imgLoading}
            decoding="async"
            fetchPriority={imgFetchPriority}
            onError={handleYtImgError}
            onLoad={handleYtImgLoad}
          />
        ) : (
          <div className="w-full h-full bg-zinc-900" />
        )}
        <div
          className={`absolute inset-0 transition-opacity duration-300 ${
            hovered === 'youtube'
              ? 'bg-gradient-to-br from-red-950/35 via-transparent to-black/40'
              : 'bg-gradient-to-br from-black/35 via-transparent to-transparent'
          }`}
        />
      </Link>

      {/* Bottom-Right Triangle: Kick */}
      <Link
        to={kickWatchPath}
        style={{ clipPath: kickClip }}
        className={`absolute inset-0 block transition-[clip-path] duration-[450ms] ease-out ${
          topLayer === 'kick' ? 'z-20' : 'z-10'
        }`}
        title="Watch on Kick"
      >
        {kickThumb ? (
          <img
            src={kickThumb}
            alt={`${vod.title} (Kick)`}
            className="w-full h-full object-cover"
            loading={imgLoading}
            decoding="async"
          />
        ) : (
          <div className="w-full h-full bg-zinc-900" />
        )}
        <div
          className={`absolute inset-0 transition-opacity duration-300 ${
            hovered === 'kick'
              ? 'bg-gradient-to-tl from-[#53FC18]/20 via-transparent to-black/45'
              : 'bg-gradient-to-tl from-black/50 via-transparent to-transparent'
          }`}
        />
      </Link>

      {/* External platform links (clickable badges) */}
      <a
        href={ytExternalUrl}
        target="_blank"
        rel="noreferrer"
        title="Open VOD on YouTube"
        className={`group/badge absolute top-2.5 left-2.5 z-30 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold tracking-tight bg-black/80 border border-red-500/50 text-white backdrop-blur-md shadow-[0_4px_16px_rgba(0,0,0,0.65)] transition-all duration-300 hover:bg-black ${
          hovered === 'kick'
            ? 'opacity-0 pointer-events-none'
            : hovered === 'youtube'
              ? 'opacity-100 scale-110 border-red-500 shadow-[0_0_18px_rgba(255,0,0,0.45)]'
              : 'opacity-100'
        }`}
      >
        <YouTubeLogo className="w-5 h-3.5 shrink-0" />
        YouTube
        <ExternalLink className="w-0 h-3 opacity-0 group-hover/badge:w-3 group-hover/badge:opacity-90 transition-all duration-200 shrink-0" />
      </a>

      <a
        href={kickExternalUrl}
        target="_blank"
        rel="noreferrer"
        title="Open VOD on Kick"
        className={`group/badge absolute bottom-3 right-2.5 z-30 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold tracking-tight bg-black/85 border border-[#53FC18]/50 text-[#53FC18] backdrop-blur-md shadow-[0_4px_16px_rgba(0,0,0,0.65)] transition-all duration-300 hover:bg-black ${
          hovered === 'youtube'
            ? 'opacity-0 pointer-events-none'
            : hovered === 'kick'
              ? 'opacity-100 scale-110 border-[#53FC18] shadow-[0_0_18px_rgba(83,252,24,0.4)]'
              : 'opacity-100'
        }`}
      >
        <KickLogo className="w-4 h-4 shrink-0" />
        Kick
        <ExternalLink className="w-0 h-3 opacity-0 group-hover/badge:w-3 group-hover/badge:opacity-90 transition-all duration-200 shrink-0" />
      </a>

      {/* Crisp Diagonal Seam */}
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className={`pointer-events-none absolute inset-0 z-20 w-full h-full transition-opacity ease-out ${
          hovered ? 'opacity-0 duration-100 delay-0' : 'opacity-100 duration-300 delay-[220ms]'
        }`}
      >
        <line x1="100" y1="0" x2="0" y2="100" stroke="rgba(255,255,255,0.55)" strokeWidth="0.9" />
      </svg>

      {/* Live badge or duration badge in bottom-left when split so it never overlaps Kick badge */}
      {vod.isLive ? (
        <span className="pointer-events-none absolute bottom-2.5 left-2 z-30 inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-red-600 text-[11px] font-bold tracking-wide text-white shadow-lg">
          <span className="relative flex h-2 w-2">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75" />
            <span className="relative inline-flex rounded-full h-2 w-2 bg-white" />
          </span>
          LIVE
        </span>
      ) : (
        vod.durationSec > 0 && (
          <span className="pointer-events-none absolute bottom-2.5 left-2 z-30 px-1.5 py-0.5 rounded bg-black/80 text-[11px] font-mono text-white">
            {formatHMS(vod.durationSec)}
          </span>
        )
      )}

      {/* Corner-Originating Animated Outline: Red from top-left, Neon Green from bottom-right */}
      <div
        aria-hidden="true"
        style={{
          clipPath:
            hovered === 'youtube'
              ? 'polygon(0% 0%, 200% 0%, 0% 200%)'
              : 'polygon(0% 0%, 0% 0%, 0% 0%)',
        }}
        className="pointer-events-none absolute inset-0 z-30 rounded-t-[11px] border-2 border-[#FF0000] transition-[clip-path] duration-[450ms] ease-out"
      />
      <div
        aria-hidden="true"
        style={{
          clipPath:
            hovered === 'kick'
              ? 'polygon(100% 100%, -100% 100%, 100% -100%)'
              : 'polygon(100% 100%, 100% 100%, 100% 100%)',
        }}
        className="pointer-events-none absolute inset-0 z-30 rounded-t-[11px] border-2 border-[#53FC18] transition-[clip-path] duration-[450ms] ease-out"
      />

      {progressBar}
    </div>
  );
}
