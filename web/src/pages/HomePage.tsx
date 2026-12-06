import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { BarChart3, ChevronDown, ChevronLeft, ChevronRight, Clock, Database, ExternalLink, Eye, FileSpreadsheet, ListVideo, Play, RefreshCw, Search, Smile, Tv, X } from 'lucide-react';
import { api, type BackfillStatus, type SyncTarget, type VODDetail, type VODListItem } from '../api/client';
import { AdminStatsModal } from '../components/AdminStatsModal';
import { AuthMenu } from '../components/AuthMenu';
import { GitHubLogo, KickLogo, OmniVodsLogo, YouTubeLogo } from '../components/BrandLogos';
import { resetDggAssetsCache } from '../components/chat/dggAssets';
import { ThemeToggle } from '../components/ThemeToggle';
import { useAuth } from '../context/AuthContext';
import { formatHMS, subjectColor } from '../lib/format';
import { localStore } from '../lib/localStore';

const PAGE_SIZE = 30;

function getPaginationPages(current: number, totalPages: number): (number | 'ellipsis')[] {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages: (number | 'ellipsis')[] = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(totalPages - 1, current + 1);
  if (start > 2) pages.push('ellipsis');
  for (let p = start; p <= end; p++) pages.push(p);
  if (end < totalPages - 1) pages.push('ellipsis');
  pages.push(totalPages);
  return pages;
}

export function HomePage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, progressVersion, siteContact, siteContactUrl } = useAuth();
  const safeContactUrl = /^(https?:\/\/|mailto:)/i.test(siteContactUrl) ? siteContactUrl : '';
  const repoUrl = import.meta.env.VITE_APP_REPO_URL || 'https://github.com/Qwal-1/OmniVODs';
  const [items, setItems] = useState<VODListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [query, setQuery] = useState(() => searchParams.get('q') ?? '');
  const [page, setPage] = useState(() => {
    const raw = Number.parseInt(searchParams.get('page') ?? '1', 10);
    return Number.isFinite(raw) && raw >= 1 ? raw : 1;
  });
  const [loading, setLoading] = useState(true);
  const requestIdRef = useRef(0);
  const [syncingTarget, setSyncingTarget] = useState<string | null>(null);
  const [syncMenuOpen, setSyncMenuOpen] = useState(false);
  const syncMenuRef = useRef<HTMLDivElement | null>(null);
  const [syncToast, setSyncToast] = useState<string | null>(null);
  const [backfill, setBackfill] = useState<BackfillStatus | null>(null);
  const prevBackfillRunningRef = useRef(false);
  const [showCustomModal, setShowCustomModal] = useState(false);
  const [showStatsModal, setShowStatsModal] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!syncMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (syncMenuRef.current && !syncMenuRef.current.contains(e.target as Node)) {
        setSyncMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSyncMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [syncMenuOpen]);

  const loadVODs = async (q = query, targetPage = page) => {
    const reqId = ++requestIdRef.current;
    setLoading(true);
    try {
      const offset = (targetPage - 1) * PAGE_SIZE;
      const res = await api.listVODs({ q, limit: PAGE_SIZE, offset });
      if (reqId !== requestIdRef.current) return;
      const nextItems = user ? res.items : localStore.applyGuestProgressToList(res.items);
      setItems(nextItems);
      setTotal(res.total);
    } finally {
      if (reqId === requestIdRef.current) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    const next = new URLSearchParams();
    if (query.trim()) next.set('q', query.trim());
    if (page > 1) next.set('page', String(page));
    setSearchParams(next, { replace: true });
  }, [query, page, setSearchParams]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadVODs(query, page);
    }, 200);
    return () => window.clearTimeout(t);
  }, [query, page, user?.id, progressVersion]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  useEffect(() => {
    if (!loading && page > totalPages) {
      setPage(totalPages);
    }
  }, [loading, page, totalPages]);

  const goToPage = (nextPage: number) => {
    const clamped = Math.min(totalPages, Math.max(1, nextPage));
    if (clamped === page) return;
    setPage(clamped);
    if (window.scrollY > 120) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const renderPagination = (className: string) =>
    totalPages > 1 ? (
      <nav aria-label="VOD pagination" className={className}>
        <button
          type="button"
          onClick={() => goToPage(page - 1)}
          disabled={page <= 1 || loading}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white hover:bg-zinc-100 dark:bg-[#14161b] dark:hover:bg-zinc-800 border border-zinc-300 dark:border-zinc-700/80 text-zinc-700 dark:text-zinc-200 font-medium disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          Prev
        </button>

        {getPaginationPages(page, totalPages).map((entry, idx) =>
          entry === 'ellipsis' ? (
            <span key={`e-${idx}`} className="px-2 py-1.5 text-zinc-400 dark:text-zinc-500 select-none">
              …
            </span>
          ) : (
            <button
              key={entry}
              type="button"
              onClick={() => goToPage(entry)}
              disabled={loading}
              aria-current={entry === page ? 'page' : undefined}
              className={`min-w-8 px-2.5 py-1.5 rounded-lg border font-medium transition-colors cursor-pointer ${
                entry === page
                  ? 'bg-sky-600 border-sky-600 text-white'
                  : 'bg-white hover:bg-zinc-100 dark:bg-[#14161b] dark:hover:bg-zinc-800 border-zinc-300 dark:border-zinc-700/80 text-zinc-700 dark:text-zinc-200'
              }`}
            >
              {entry}
            </button>
          )
        )}

        <button
          type="button"
          onClick={() => goToPage(page + 1)}
          disabled={page >= totalPages || loading}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white hover:bg-zinc-100 dark:bg-[#14161b] dark:hover:bg-zinc-800 border border-zinc-300 dark:border-zinc-700/80 text-zinc-700 dark:text-zinc-200 font-medium disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
        >
          Next
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </nav>
    ) : null;

  // Check if a background backfill is already running when an admin visits, and poll while active.
  useEffect(() => {
    if (!user?.isAdmin) return;
    let cancelled = false;
    api.getSyncStatus().then((st) => {
      if (!cancelled && st.running) {
        prevBackfillRunningRef.current = true;
        setBackfill(st);
      }
    }).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [user?.isAdmin]);

  useEffect(() => {
    if (!user?.isAdmin || !backfill?.running) return;
    const id = window.setInterval(() => {
      api.getSyncStatus().then((st) => {
        setBackfill(st);
        if (prevBackfillRunningRef.current && !st.running) {
          prevBackfillRunningRef.current = false;
          void loadVODs(query, page);
          const parts: string[] = [];
          if (st.youtubeVods > 0) parts.push(`${st.youtubeVods} OmniBased`);
          if (st.sheetsVods > 0) parts.push(`${st.sheetsVods} LWOD`);
          if (st.matched > 0) parts.push(`${st.matched} matched`);
          setSyncToast(`Backfill complete: ${parts.join(', ') || 'done'}`);
          window.setTimeout(() => setSyncToast(null), 6000);
        }
      }).catch(() => {});
    }, 2000);
    return () => window.clearInterval(id);
  }, [user?.isAdmin, backfill?.running, query]);

  const handleSync = async (target: SyncTarget = 'all') => {
    setSyncMenuOpen(false);
    setSyncingTarget(target);
    setSyncToast(null);
    try {
      const res = await api.triggerSync(target);
      if (res.backfill) {
        prevBackfillRunningRef.current = res.backfill.running;
        setBackfill(res.backfill);
        return;
      }
      if (target === 'all' || target === 'assets') {
        resetDggAssetsCache();
      }
      if (target !== 'assets') {
        await loadVODs(query);
      }
      if (target === 'assets') {
        setSyncToast('DGG emotes & flairs refreshed');
      } else if (target === 'sheets' && res.stats) {
        setSyncToast(`Synced ${res.stats.sheetsVods} sheet VODs`);
      } else if (target === 'youtube' && res.stats) {
        setSyncToast(`Synced ${res.stats.youtubeVods} YouTube VODs`);
      } else if (target === 'kick' && res.stats) {
        setSyncToast(`Synced ${res.stats.kickVods} Kick VODs`);
      } else if (res.stats) {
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
    <div className="min-h-screen flex flex-col bg-zinc-50 text-zinc-900 dark:bg-[#0b0c0e] dark:text-[#e4e6eb]">
      <header className="sticky top-0 z-40 bg-white/95 dark:bg-[#111216]/95 backdrop-blur border-b border-zinc-200 dark:border-zinc-800/90">
        <div className="max-w-7xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <Link
            to="/"
            onClick={() => {
              setQuery('');
              setPage(1);
            }}
            className="flex items-center gap-2.5 group"
          >
            <OmniVodsLogo className="w-8 h-8 shrink-0 transition-transform duration-200 group-hover:scale-105" />
            <div className="flex flex-col leading-none">
              <span className="font-bold text-lg tracking-tight text-zinc-900 dark:text-white">
                Omni<span className="text-sky-600 dark:text-sky-400">VODs</span>
              </span>
              <span className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                Destiny VODs · DGG chat replay · Chapters
              </span>
            </div>
          </Link>

          <div className="order-3 basis-full max-w-none md:order-none md:basis-auto md:flex-1 md:max-w-xl relative">
            <Search className="w-4 h-4 text-zinc-400 dark:text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Search VOD titles, topics, guests, chapters..."
              className="w-full bg-zinc-100 dark:bg-[#181a20] border border-zinc-300 dark:border-zinc-800 rounded-lg pl-9 pr-8 py-2 text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-sky-500"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setPage(1);
                  searchInputRef.current?.focus();
                }}
                aria-label="Clear search"
                title="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-md text-zinc-400 hover:text-zinc-700 dark:text-zinc-500 dark:hover:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-zinc-700/70 cursor-pointer transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowCustomModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-zinc-100 hover:bg-zinc-200 border border-zinc-300 text-zinc-800 dark:bg-zinc-800 dark:hover:bg-zinc-700 dark:border-transparent dark:text-zinc-100 text-xs font-medium cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              Custom VOD
            </button>
            {user?.isAdmin && (
              <>
                <button
                  type="button"
                  onClick={() => setShowStatsModal(true)}
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-zinc-100 hover:bg-zinc-200 border border-zinc-300 text-zinc-800 dark:bg-zinc-800 dark:hover:bg-zinc-700 dark:border-transparent dark:text-zinc-100 text-xs font-medium cursor-pointer"
                  title="View site stats"
                >
                  <BarChart3 className="w-3.5 h-3.5 text-sky-500" />
                  <span className="hidden sm:inline">Stats</span>
                </button>
                <div ref={syncMenuRef} className="relative inline-flex items-stretch h-8">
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
                  <div className="absolute right-0 top-10 z-50 w-56 rounded-lg bg-white dark:bg-[#161920] border border-zinc-200 dark:border-zinc-700/90 py-1 shadow-xl dark:shadow-2xl text-xs">
                    <button
                      onClick={() => handleSync('all')}
                      className="w-full px-3 py-2 text-left hover:bg-zinc-100 dark:hover:bg-white/10 flex items-center gap-2 text-zinc-900 dark:text-zinc-100 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                      Sync All
                    </button>
                    <div className="my-1 border-t border-zinc-200 dark:border-zinc-800" />
                    <button
                      onClick={() => handleSync('sheets')}
                      className="w-full px-3 py-2 text-left hover:bg-zinc-100 dark:hover:bg-white/10 flex items-center gap-2 text-zinc-700 dark:text-zinc-200 cursor-pointer"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      Sync Google Sheets (Chapters)
                    </button>
                    <button
                      onClick={() => handleSync('youtube')}
                      className="w-full px-3 py-2 text-left hover:bg-zinc-100 dark:hover:bg-white/10 flex items-center gap-2 text-zinc-700 dark:text-zinc-200 cursor-pointer"
                    >
                      <YouTubeLogo className="w-4 h-3 shrink-0" />
                      Sync YouTube VODs
                    </button>
                    <button
                      onClick={() => handleSync('kick')}
                      className="w-full px-3 py-2 text-left hover:bg-zinc-100 dark:hover:bg-white/10 flex items-center gap-2 text-zinc-700 dark:text-zinc-200 cursor-pointer"
                    >
                      <KickLogo className="w-3.5 h-3.5" />
                      Sync Kick VODs
                    </button>
                    <button
                      onClick={() => handleSync('assets')}
                      className="w-full px-3 py-2 text-left hover:bg-zinc-100 dark:hover:bg-white/10 flex items-center gap-2 text-zinc-700 dark:text-zinc-200 cursor-pointer"
                    >
                      <Smile className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400" />
                      Sync DGG Emotes &amp; Flairs
                    </button>
                    <div className="my-1 border-t border-zinc-200 dark:border-zinc-800" />
                    <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
                      Full Archive Backfill
                    </div>
                    <button
                      disabled={backfill?.running}
                      onClick={() => handleSync('backfill_all')}
                      className="w-full px-3 py-2 text-left hover:bg-zinc-100 dark:hover:bg-white/10 disabled:opacity-50 flex items-center gap-2 text-zinc-900 dark:text-zinc-100 cursor-pointer"
                    >
                      <Database className="w-3.5 h-3.5 text-violet-500 dark:text-violet-400 shrink-0" />
                      Backfill All (OmniBased + LWOD)
                    </button>
                    <button
                      disabled={backfill?.running}
                      onClick={() => handleSync('backfill_omnibased')}
                      className="w-full px-3 py-2 text-left hover:bg-zinc-100 dark:hover:bg-white/10 disabled:opacity-50 flex items-center gap-2 text-zinc-700 dark:text-zinc-200 cursor-pointer"
                    >
                      <YouTubeLogo className="w-4 h-3 shrink-0" />
                      Backfill OmniBased (All Uploads)
                    </button>
                    <button
                      disabled={backfill?.running}
                      onClick={() => handleSync('backfill_lwod')}
                      className="w-full px-3 py-2 text-left hover:bg-zinc-100 dark:hover:bg-white/10 disabled:opacity-50 flex items-center gap-2 text-zinc-700 dark:text-zinc-200 cursor-pointer"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      Backfill LWOD (All Chapters)
                    </button>
                  </div>
                )}
              </div>
              </>
            )}
            <ThemeToggle />
            <AuthMenu />
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-7xl mx-auto px-4 py-6">
        {user?.isAdmin && backfill?.running && (
          <div className="mb-4 rounded-xl bg-sky-500/10 border border-sky-500/30 px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-sky-800 dark:text-sky-200 font-medium">
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-sky-600 dark:text-sky-400 shrink-0" />
              <span>
                {backfill.phase === 'fetching_omnibased' && `Fetching @OmniBased uploads (${backfill.progress} found)...`}
                {backfill.phase === 'saving_omnibased' && `Indexing @OmniBased VODs (${backfill.progress}/${backfill.total})...`}
                {backfill.phase === 'discovering_lwod' && 'Discovering LWOD archive sheets...'}
                {backfill.phase === 'importing_lwod' && `Importing LWOD archive (${backfill.progress}/${backfill.total} tabs)...`}
                {(!backfill.phase || backfill.phase === 'starting') && 'Starting backfill...'}
              </span>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-sky-700 dark:text-sky-300">
              {backfill.youtubeVods > 0 && <span>{backfill.youtubeVods} OmniBased</span>}
              {backfill.sheetsVods > 0 && <span>{backfill.sheetsVods} LWOD</span>}
              {backfill.matched > 0 && <span>{backfill.matched} matched</span>}
              {backfill.skipped > 0 && <span>{backfill.skipped} skipped</span>}
            </div>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4 text-xs">
          <div className="flex flex-wrap items-center gap-3 text-zinc-500">
            {total > 0 ? (
              <span>
                Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of {total.toLocaleString()} VODs
                {totalPages > 1 ? ` · Page ${page} of ${totalPages}` : ''}
              </span>
            ) : (
              <span>0 VODs indexed</span>
            )}
            {syncToast && <span className="text-emerald-600 dark:text-emerald-400 font-medium">{syncToast}</span>}
          </div>
          {renderPagination('flex flex-wrap items-center gap-1.5 text-xs')}
        </div>

        {loading && items.length === 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-64 rounded-xl bg-zinc-200/70 dark:bg-[#14161b] border border-zinc-200 dark:border-zinc-800/70 animate-pulse" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="text-center py-20 text-zinc-500">
            <p className="text-base mb-2">No VODs matched your search.</p>
            <p className="text-xs">Try clearing filters or searching for another topic.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {items.map((vod) => (
              <div
                key={vod.id}
                className={`group rounded-xl bg-white dark:bg-[#14161b] border shadow-sm dark:shadow-none overflow-hidden flex flex-col transition-colors ${
                  vod.isLive
                    ? 'border-red-500/60 dark:border-red-500/50 hover:border-red-500 dark:hover:border-red-400'
                    : 'border-zinc-200 dark:border-zinc-800/80 hover:border-zinc-300 dark:hover:border-zinc-700'
                }`}
              >
                <VODCardThumbnail vod={vod} />

                <div className="p-3.5 flex-1 flex flex-col">
                  <Link
                    to={`/watch/${encodeURIComponent(vod.id)}`}
                    className="font-semibold text-sm text-zinc-900 dark:text-zinc-100 group-hover:text-sky-600 dark:group-hover:text-sky-400 line-clamp-2 mb-1.5"
                  >
                    {vod.title}
                  </Link>
                  <div className="flex items-center gap-3 text-[11px] text-zinc-500 dark:text-zinc-400 mt-auto">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" /> {vod.date || 'Unknown date'}
                    </span>
                    {vod.chapterCount > 0 && (
                      <span className="inline-flex items-center gap-1">
                        <ListVideo className="w-3 h-3" /> {vod.chapterCount} chapters
                      </span>
                    )}
                    {user?.isAdmin && vod.viewCount !== undefined && (
                      <span className="inline-flex items-center gap-1 ml-auto font-mono text-zinc-500 dark:text-zinc-400" title="All-time VOD views (admin only)">
                        <Eye className="w-3 h-3" /> {vod.viewCount.toLocaleString()}
                      </span>
                    )}
                  </div>

                  {vod.isLive && (
                    <div className="mt-2.5 pt-2 border-t border-zinc-200 dark:border-zinc-800/80 flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="text-red-600 dark:text-red-400 font-semibold mr-0.5">Watch live:</span>
                      <a
                        href="https://www.destiny.gg/bigscreen"
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-500/15 hover:bg-sky-500/25 text-sky-700 dark:text-sky-300 font-medium transition-colors"
                      >
                        destiny.gg
                        <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                      {vod.source === 'youtube' && (
                        <a
                          href={`https://youtu.be/${encodeURIComponent(vod.externalId)}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-500/15 hover:bg-red-500/25 text-red-700 dark:text-red-300 font-medium transition-colors"
                        >
                          YouTube
                          <ExternalLink className="w-2.5 h-2.5" />
                        </a>
                      )}
                      <a
                        href={`https://kick.com/${encodeURIComponent(vod.linkedKick?.slug || 'destiny')}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#53FC18]/15 hover:bg-[#53FC18]/25 text-emerald-700 dark:text-[#53FC18] font-medium transition-colors"
                      >
                        Kick
                        <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                    </div>
                  )}

                  {vod.matchedChapters && vod.matchedChapters.length > 0 && (
                    <div className="mt-2.5 pt-2.5 border-t border-zinc-200 dark:border-zinc-800/80 space-y-1">
                      {vod.matchedChapters.map((ch) => (
                        <button
                          key={ch.id}
                          onClick={() => navigate(`/watch/${encodeURIComponent(vod.id)}?t=${ch.startSec}`)}
                          className="w-full text-left flex items-center gap-1.5 text-[11px] hover:bg-zinc-100 dark:hover:bg-zinc-800/70 rounded px-1.5 py-1 cursor-pointer"
                        >
                          <span className="font-mono text-sky-600 dark:text-sky-400 shrink-0">{formatHMS(ch.startSec)}</span>
                          {ch.subject && (
                            <span className={`px-1 rounded border text-[10px] shrink-0 ${subjectColor(ch.subject)}`}>
                              {ch.subject}
                            </span>
                          )}
                          <span className="text-zinc-700 dark:text-zinc-300 truncate">{ch.topic}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {renderPagination('mt-6 flex flex-wrap items-center justify-center gap-1.5 text-xs')}
      </main>

      <footer className="max-w-7xl w-full mx-auto px-4 py-4 border-t border-zinc-200 dark:border-zinc-800/60 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-zinc-500">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <a
            href={repoUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 hover:text-zinc-900 dark:hover:text-zinc-200 transition-colors"
          >
            <GitHubLogo className="w-3.5 h-3.5" />
            GitHub
          </a>
          {siteContact && (
            <>
              <span aria-hidden="true" className="text-zinc-400 dark:text-zinc-600">·</span>
              {safeContactUrl ? (
                <a
                  href={safeContactUrl}
                  target={safeContactUrl.startsWith('mailto:') ? undefined : '_blank'}
                  rel={safeContactUrl.startsWith('mailto:') ? undefined : 'noreferrer'}
                  className="hover:text-zinc-900 dark:hover:text-zinc-200 transition-colors"
                >
                  {siteContact}
                </a>
              ) : (
                <span>{siteContact}</span>
              )}
            </>
          )}
        </div>
        {import.meta.env.VITE_APP_VERSION && <span>OmniVODs {import.meta.env.VITE_APP_VERSION}</span>}
      </footer>

      {showStatsModal && <AdminStatsModal onClose={() => setShowStatsModal(false)} />}

      {showCustomModal && (
        <CustomVODModal
          onClose={() => setShowCustomModal(false)}
          onResolved={(vod, rawUrl, startMs) => {
            setShowCustomModal(false);
            const sp = new URLSearchParams({ url: rawUrl });
            if (startMs) sp.set('startMs', String(startMs));
            navigate(`/watch/custom?${sp.toString()}`, { state: { customVod: vod } });
          }}
        />
      )}
    </div>
  );
}

function VODCardThumbnail({ vod }: { vod: VODListItem }) {
  const [hovered, setHovered] = useState<'youtube' | 'kick' | null>(null);
  const [topLayer, setTopLayer] = useState<'youtube' | 'kick'>('kick');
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

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    const side = nx + ny < 1 ? 'youtube' : 'kick';
    setHovered(side);
    setTopLayer(side);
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
          topLayer === 'youtube' ? 'z-20' : 'z-10'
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
          topLayer === 'kick' ? 'z-20' : 'z-10'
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

function CustomVODModal({
  onClose,
  onResolved,
}: {
  onClose: () => void;
  onResolved: (vod: VODDetail, rawUrl: string, startMs?: number) => void;
}) {
  const [url, setUrl] = useState('');
  const [startIso, setStartIso] = useState('');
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
      const trimmedUrl = url.trim();
      const vod = await api.resolveCustomVOD({
        url: trimmedUrl,
        startMs,
      });
      onResolved(vod, trimmedUrl, startMs);
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to open URL');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 dark:bg-black/75 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-xl bg-white dark:bg-[#14161b] border border-zinc-200 dark:border-zinc-800 p-5 space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="font-semibold text-zinc-900 dark:text-white">Watch Custom VOD</h2>
          <button onClick={onClose} className="text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white text-sm cursor-pointer">
            Close
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          <div>
            <label className="block text-zinc-600 dark:text-zinc-400 mb-1">
              Video URL (YouTube, Kick, Twitch, Rumble, or .m3u8)
            </label>
            <input
              required
              autoFocus
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://youtu.be/... or twitch.tv/videos/... or rumble.com/..."
              className="w-full bg-zinc-50 dark:bg-[#0b0c0e] border border-zinc-300 dark:border-zinc-700 rounded px-3 py-2 text-zinc-900 dark:text-zinc-100"
            />
            <p className="text-[11px] text-zinc-500 mt-1">
              Chat syncs automatically for YouTube livestream VODs, Kick, and Twitch. For Rumble, use Sync by chat message or set Stream Start UTC below.
            </p>
          </div>
          <div>
            <label className="block text-zinc-600 dark:text-zinc-400 mb-1">Stream Start UTC ISO (optional override)</label>
            <input
              value={startIso}
              onChange={(e) => setStartIso(e.target.value)}
              placeholder="2026-12-01T17:50:00Z"
              className="w-full bg-zinc-50 dark:bg-[#0b0c0e] border border-zinc-300 dark:border-zinc-700 rounded px-3 py-2 font-mono text-zinc-900 dark:text-zinc-100"
            />
          </div>

          {err && <p className="text-red-600 dark:text-red-400">{err}</p>}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded bg-zinc-200 hover:bg-zinc-300 text-zinc-800 dark:bg-zinc-800 dark:hover:bg-zinc-700 dark:text-zinc-200 cursor-pointer"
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
