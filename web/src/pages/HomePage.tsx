import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ChevronDown, Clock, ExternalLink, FileSpreadsheet, ListVideo, Plus, RefreshCw, Search, Smile, Tv } from 'lucide-react';
import { api, type VODListItem } from '../api/client';
import { KickLogo, OmniVodsLogo, YouTubeLogo } from '../components/BrandLogos';
import { resetDggAssetsCache } from '../components/chat/dggAssets';
import { formatHMS, subjectColor } from '../lib/format';

export function HomePage() {
  const navigate = useNavigate();
  const [items, setItems] = useState<VODListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [query, setQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [syncingTarget, setSyncingTarget] = useState<string | null>(null);
  const [syncMenuOpen, setSyncMenuOpen] = useState(false);
  const [syncToast, setSyncToast] = useState<string | null>(null);
  const [showCustomModal, setShowCustomModal] = useState(false);

  const loadVODs = async (q = query, src = sourceFilter) => {
    setLoading(true);
    try {
      const res = await api.listVODs({ q, source: src, limit: 60 });
      setItems(res.items);
      setTotal(res.total);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadVODs(query, sourceFilter);
    }, 200);
    return () => window.clearTimeout(t);
  }, [query, sourceFilter]);

  const handleSync = async (target: 'all' | 'sheets' | 'youtube' | 'kick' | 'assets' = 'all') => {
    setSyncMenuOpen(false);
    setSyncingTarget(target);
    setSyncToast(null);
    try {
      const res = await api.triggerSync(target);
      if (target === 'all' || target === 'assets') {
        resetDggAssetsCache();
      }
      if (target !== 'assets') {
        await loadVODs(query, sourceFilter);
      }
      if (target === 'assets') {
        setSyncToast('DGG emotes & flairs refreshed');
      } else if (target === 'sheets') {
        setSyncToast(`Synced ${res.stats.sheetsVods} sheet VODs`);
      } else if (target === 'youtube') {
        setSyncToast(`Synced ${res.stats.youtubeVods} YouTube VODs`);
      } else if (target === 'kick') {
        setSyncToast(`Synced ${res.stats.kickVods} Kick VODs`);
      } else {
        setSyncToast(
          `Synced ${res.stats.youtubeVods} YouTube, ${res.stats.kickVods} Kick, ${res.stats.sheetsVods} sheet VODs`
        );
      }
      window.setTimeout(() => setSyncToast(null), 3500);
    } finally {
      setSyncingTarget(null);
    }
  };

  return (
    <div className="min-h-screen bg-[#0b0c0e] text-[#e4e6eb]">
      <header className="sticky top-0 z-40 bg-[#111216]/95 backdrop-blur border-b border-zinc-800/90">
        <div className="max-w-7xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <Link to="/" className="flex items-center gap-2.5 group">
            <OmniVodsLogo className="w-8 h-8 shrink-0 transition-transform duration-200 group-hover:scale-105" />
            <span className="font-bold text-lg tracking-tight text-white">
              Omni<span className="text-sky-400">VODs</span>
            </span>
          </Link>

          <div className="flex-1 max-w-xl relative">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search VOD titles, topics, guests, chapters..."
              className="w-full bg-[#181a20] border border-zinc-800 rounded-lg pl-9 pr-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-sky-500"
            />
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowCustomModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-100 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Custom URL
            </button>
            <div className="relative inline-flex items-stretch h-8">
              <button
                onClick={() => handleSync('all')}
                disabled={Boolean(syncingTarget)}
                className="inline-flex items-center gap-1.5 px-3 rounded-l-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-xs font-medium text-white cursor-pointer"
                title="Sync Google Sheets, Kick VODs, and DGG Emotes/Flairs"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingTarget ? 'animate-spin' : ''}`} />
                {syncingTarget ? `Syncing...` : 'Sync'}
              </button>
              <button
                onClick={() => setSyncMenuOpen((o) => !o)}
                disabled={Boolean(syncingTarget)}
                className="inline-flex items-center justify-center px-2 rounded-r-lg bg-sky-600 hover:bg-sky-500 border-l border-sky-500/60 disabled:opacity-60 text-white cursor-pointer"
                title="Sync individual sources"
              >
                <ChevronDown className="w-3.5 h-3.5" />
              </button>

              {syncMenuOpen && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setSyncMenuOpen(false)} />
                  <div className="absolute right-0 top-10 z-40 w-56 rounded-lg bg-[#161920] border border-zinc-700/90 py-1 shadow-2xl text-xs">
                    <button
                      onClick={() => handleSync('all')}
                      className="w-full px-3 py-2 text-left hover:bg-white/10 flex items-center gap-2 text-zinc-100 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5 text-sky-400" />
                      Sync All
                    </button>
                    <div className="my-1 border-t border-zinc-800" />
                    <button
                      onClick={() => handleSync('sheets')}
                      className="w-full px-3 py-2 text-left hover:bg-white/10 flex items-center gap-2 text-zinc-200 cursor-pointer"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
                      Sync Google Sheets (Chapters)
                    </button>
                    <button
                      onClick={() => handleSync('youtube')}
                      className="w-full px-3 py-2 text-left hover:bg-white/10 flex items-center gap-2 text-zinc-200 cursor-pointer"
                    >
                      <YouTubeLogo className="w-4 h-3 shrink-0" />
                      Sync YouTube VODs
                    </button>
                    <button
                      onClick={() => handleSync('kick')}
                      className="w-full px-3 py-2 text-left hover:bg-white/10 flex items-center gap-2 text-zinc-200 cursor-pointer"
                    >
                      <KickLogo className="w-3.5 h-3.5" />
                      Sync Kick VODs
                    </button>
                    <button
                      onClick={() => handleSync('assets')}
                      className="w-full px-3 py-2 text-left hover:bg-white/10 flex items-center gap-2 text-zinc-200 cursor-pointer"
                    >
                      <Smile className="w-3.5 h-3.5 text-amber-400" />
                      Sync DGG Emotes &amp; Flairs
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-6">
        <div className="flex items-center justify-between gap-3 mb-5">
          <div className="flex items-center gap-1.5 text-xs">
            {[
              { id: '', label: 'All Sources' },
              { id: 'youtube', label: 'YouTube (OmniBased)' },
              { id: 'kick', label: 'Kick' },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setSourceFilter(tab.id)}
                className={`px-3 py-1.5 rounded-lg border font-medium cursor-pointer ${
                  sourceFilter === tab.id
                    ? 'bg-sky-500/20 text-sky-300 border-sky-500/40'
                    : 'bg-[#14161b] text-zinc-400 border-zinc-800 hover:text-zinc-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-3 text-xs">
            {syncToast && <span className="text-emerald-400 font-medium">{syncToast}</span>}
            <span className="text-zinc-500">{total} VODs indexed</span>
          </div>
        </div>

        {loading && items.length === 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-64 rounded-xl bg-[#14161b] border border-zinc-800/70 animate-pulse" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="text-center py-20 text-zinc-500">
            <p className="text-base mb-2">No VODs matched your search.</p>
            <p className="text-xs">Try clearing filters or clicking Sync to refresh from the Google Sheet &amp; Kick.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {items.map((vod) => (
              <div
                key={vod.id}
                className="group rounded-xl bg-[#14161b] border border-zinc-800/80 hover:border-zinc-700 overflow-hidden flex flex-col transition-colors"
              >
                <VODCardThumbnail vod={vod} />

                <div className="p-3.5 flex-1 flex flex-col">
                  <Link
                    to={`/watch/${encodeURIComponent(vod.id)}`}
                    className="font-semibold text-sm text-zinc-100 group-hover:text-sky-400 line-clamp-2 mb-1.5"
                  >
                    {vod.title}
                  </Link>
                  <div className="flex items-center gap-3 text-[11px] text-zinc-400 mt-auto">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" /> {vod.date || 'Unknown date'}
                    </span>
                    {vod.chapterCount > 0 && (
                      <span className="inline-flex items-center gap-1">
                        <ListVideo className="w-3 h-3" /> {vod.chapterCount} chapters
                      </span>
                    )}
                  </div>

                  {vod.matchedChapters && vod.matchedChapters.length > 0 && (
                    <div className="mt-2.5 pt-2.5 border-t border-zinc-800/80 space-y-1">
                      {vod.matchedChapters.map((ch) => (
                        <button
                          key={ch.id}
                          onClick={() => navigate(`/watch/${encodeURIComponent(vod.id)}?t=${ch.startSec}`)}
                          className="w-full text-left flex items-center gap-1.5 text-[11px] hover:bg-zinc-800/70 rounded px-1.5 py-1 cursor-pointer"
                        >
                          <span className="font-mono text-sky-400 shrink-0">{formatHMS(ch.startSec)}</span>
                          {ch.subject && (
                            <span className={`px-1 rounded border text-[10px] shrink-0 ${subjectColor(ch.subject)}`}>
                              {ch.subject}
                            </span>
                          )}
                          <span className="text-zinc-300 truncate">{ch.topic}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      {showCustomModal && (
        <CustomVODModal
          onClose={() => setShowCustomModal(false)}
          onCreated={(vodId) => {
            setShowCustomModal(false);
            navigate(`/watch/${encodeURIComponent(vodId)}`);
          }}
        />
      )}
    </div>
  );
}

function VODCardThumbnail({ vod }: { vod: VODListItem }) {
  const [hovered, setHovered] = useState<'youtube' | 'kick' | null>(null);
  const hasSplit = vod.source === 'youtube' && Boolean(vod.linkedKick);
  const watchBase = `/watch/${encodeURIComponent(vod.id)}`;

  const progressBar =
    vod.watchedSec > 0 ? (
      <div
        className="pointer-events-none absolute inset-x-0 bottom-0 z-30 h-1 bg-zinc-800/90"
        title={`Watched ${formatHMS(vod.watchedSec)}${vod.durationSec > 0 ? ` / ${formatHMS(vod.durationSec)}` : ''}`}
      >
        <div
          className="h-full bg-red-500 transition-all"
          style={{
            width: `${
              vod.durationSec > 0
                ? Math.min(100, Math.max(2, (vod.watchedSec / vod.durationSec) * 100))
                : 10
            }%`,
          }}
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
              className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
              loading="lazy"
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

        {vod.durationSec > 0 && (
          <span className="pointer-events-none absolute bottom-2 right-2 z-20 px-1.5 py-0.5 rounded bg-black/80 text-[11px] font-mono text-white">
            {formatHMS(vod.durationSec)}
          </span>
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

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    setHovered(nx + ny < 1 ? 'youtube' : 'kick');
  };

  return (
    <div
      className="relative aspect-video bg-black overflow-hidden select-none"
      onMouseMove={handleMouseMove}
      onMouseLeave={() => setHovered(null)}
    >
      {/* Top-Left Triangle: YouTube */}
      <Link
        to={watchBase}
        style={{ clipPath: ytClip }}
        className={`absolute inset-0 block transition-[clip-path] duration-[450ms] ease-out ${
          hovered === 'youtube' ? 'z-20' : 'z-10'
        }`}
        title="Watch on YouTube (OmniBased)"
      >
        {vod.thumbnailUrl ? (
          <img
            src={vod.thumbnailUrl}
            alt={`${vod.title} (YouTube)`}
            className="w-full h-full object-cover"
            loading="lazy"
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
        to={`${watchBase}?player=kick`}
        style={{ clipPath: kickClip }}
        className={`absolute inset-0 block transition-[clip-path] duration-[450ms] ease-out ${
          hovered === 'kick' ? 'z-20' : 'z-10'
        }`}
        title="Watch on Kick"
      >
        {kickThumb ? (
          <img
            src={kickThumb}
            alt={`${vod.title} (Kick)`}
            className="w-full h-full object-cover"
            loading="lazy"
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
        className={`pointer-events-none absolute inset-0 z-20 w-full h-full transition-opacity duration-200 ${
          hovered ? 'opacity-0' : 'opacity-100'
        }`}
      >
        <line x1="100" y1="0" x2="0" y2="100" stroke="rgba(255,255,255,0.55)" strokeWidth="0.9" />
      </svg>

      {/* Duration badge in bottom-left when split so it never overlaps Kick badge */}
      {vod.durationSec > 0 && (
        <span className="pointer-events-none absolute bottom-2.5 left-2 z-30 px-1.5 py-0.5 rounded bg-black/80 text-[11px] font-mono text-white">
          {formatHMS(vod.durationSec)}
        </span>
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

function CustomVODModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (vodId: string) => void;
}) {
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [startIso, setStartIso] = useState('');
  const [playbackUrl, setPlaybackUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErr(null);
    try {
      const startMs = startIso.trim() ? Date.parse(startIso.trim()) : undefined;
      if (startIso.trim() && Number.isNaN(startMs)) {
        throw new Error('Invalid ISO timestamp (example: 2026-12-01T17:50:00Z)');
      }
      const vod = await api.createCustomVOD({
        url: url.trim(),
        title: title.trim() || undefined,
        startMs,
        playbackUrl: playbackUrl.trim() || undefined,
      });
      onCreated(vod.id);
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to create VOD');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-xl bg-[#14161b] border border-zinc-800 p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold text-white">Watch Custom YouTube / Kick / HLS URL</h2>
          <button onClick={onClose} className="text-zinc-400 hover:text-white text-sm cursor-pointer">
            Close
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          <div>
            <label className="block text-zinc-400 mb-1">Video URL (YouTube, Kick VOD, or .m3u8)</label>
            <input
              required
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://youtu.be/... or https://kick.com/destiny/videos/..."
              className="w-full bg-[#0b0c0e] border border-zinc-700 rounded px-3 py-2 text-zinc-100"
            />
          </div>
          <div>
            <label className="block text-zinc-400 mb-1">Title (optional)</label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Stream title"
              className="w-full bg-[#0b0c0e] border border-zinc-700 rounded px-3 py-2 text-zinc-100"
            />
          </div>
          <div>
            <label className="block text-zinc-400 mb-1">Stream Start UTC ISO (optional, for chat sync)</label>
            <input
              value={startIso}
              onChange={(e) => setStartIso(e.target.value)}
              placeholder="2026-12-01T17:50:00Z"
              className="w-full bg-[#0b0c0e] border border-zinc-700 rounded px-3 py-2 font-mono text-zinc-100"
            />
          </div>
          <div>
            <label className="block text-zinc-400 mb-1">Direct .m3u8 HLS URL (optional, for Kick HLS player)</label>
            <input
              value={playbackUrl}
              onChange={(e) => setPlaybackUrl(e.target.value)}
              placeholder="https://stream.kick.com/.../master.m3u8"
              className="w-full bg-[#0b0c0e] border border-zinc-700 rounded px-3 py-2 text-zinc-100"
            />
          </div>

          {err && <p className="text-red-400">{err}</p>}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-3 py-1.5 rounded bg-sky-600 hover:bg-sky-500 text-white font-medium cursor-pointer"
            >
              {submitting ? 'Loading...' : 'Open Player'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
