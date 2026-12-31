import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Bug, CheckCircle2, ChevronDown, ExternalLink, HelpCircle, Menu, MessageSquare, Play, RefreshCw, Search, SlidersHorizontal, Tv, X } from 'lucide-react';
import { api, type BackfillStatus, type SyncTarget, type VODListItem, type WatchStatusFilter } from '../api/client';
import { AuthMenu } from '../components/AuthMenu';
import { GitHubLogo, OmniVodsLogo } from '../components/BrandLogos';
import { resetDggAssetsCache } from '../components/chat/dggAssets';
import { ActiveFilterPills } from '../components/library/ActiveFilterPills';
import { chapterPreviewCache } from '../components/library/chapterPreview';
import { ChapterPreviewModal } from '../components/library/ChapterPreviewModal';
import { FilterPanel } from '../components/library/FilterPanel';
import type { LibraryFilters, SortOption } from '../components/library/libraryFilters';
import { LibraryPagination } from '../components/library/LibraryPagination';
import { VODCard } from '../components/library/VODCard';
import { ThemeToggle } from '../components/ThemeToggle';
import { useAuth } from '../context/AuthContext';
import { useTvMode } from '../context/TvModeContext';
import { buildCustomVodPath, buildVodPath } from '../lib/customVodUrl';
import { isVodWatched, withCheckpoint } from '../lib/libraryProgress';
import { buildEffectiveQuery, extractHighlightTerms, type SearchScopeOption } from '../lib/librarySearch';
import { clearCheckpoint } from '../lib/playbackCheckpoint';
import { localStore } from '../lib/localStore';
import {
  importChatOnlyModal,
  importCustomVODModal,
  importSearchSyntaxModal,
  scheduleBackgroundPreload,
} from '../lib/preload';

const ChatOnlyModal = lazy(() =>
  importChatOnlyModal().then((m) => ({ default: m.ChatOnlyModal }))
);
const CustomVODModal = lazy(() =>
  importCustomVODModal().then((m) => ({ default: m.CustomVODModal }))
);
const SearchSyntaxModal = lazy(() =>
  importSearchSyntaxModal().then((m) => ({ default: m.SearchSyntaxModal }))
);

const PAGE_SIZE = 30;


export function HomePage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, loading: authLoading, authRevision, progressVersion, siteContact, siteContactUrl } = useAuth();
  const { isTvMode, focusCurrentScope } = useTvMode();
  const userRef = useRef(user);
  userRef.current = user;
  const authLoadingRef = useRef(authLoading);
  authLoadingRef.current = authLoading;
  const safeContactUrl = /^(https?:\/\/|mailto:)/i.test(siteContactUrl) ? siteContactUrl : '';
  const repoUrl = (import.meta.env.VITE_APP_REPO_URL || 'https://github.com/Qwal-1/OmniVODs').replace(/\/+$/, '');
  const issuesUrl = `${repoUrl}/issues/new/choose`;
  const tvRepoUrl = 'https://github.com/Qwal-1/OmniVODs-TV';
  const tvAppUrl = `${tvRepoUrl}/releases/latest`;
  const [items, setItems] = useState<VODListItem[]>([]);
  const tvAutoFocusedRef = useRef(false);

  useEffect(() => {
    if (!isTvMode || items.length === 0 || tvAutoFocusedRef.current) return;
    tvAutoFocusedRef.current = true;
    const t = window.setTimeout(() => {
      if (!document.activeElement || document.activeElement === document.body) {
        focusCurrentScope();
      }
    }, 80);
    return () => window.clearTimeout(t);
  }, [isTvMode, items.length, focusCurrentScope]);
  const [previewVod, setPreviewVod] = useState<VODListItem | null>(null);
  const [total, setTotal] = useState(0);
  const [query, setQuery] = useState(() => searchParams.get('q') ?? '');
  const [anyOfText, setAnyOfText] = useState(() => searchParams.get('any') ?? '');
  const [excludeText, setExcludeText] = useState(() => searchParams.get('exclude') ?? '');
  const [searchScope, setSearchScope] = useState<SearchScopeOption>(() => {
    const raw = searchParams.get('in');
    return raw === 'title' || raw === 'chapters' ? raw : 'all';
  });
  const [dateFrom, setDateFrom] = useState(() => searchParams.get('from') ?? '');
  const [dateTo, setDateTo] = useState(() => searchParams.get('to') ?? '');
  const [categories, setCategories] = useState<string[]>(() => {
    const raw = searchParams.get('cat') ?? '';
    return raw ? raw.split(',').map((s) => s.trim()).filter(Boolean) : [];
  });
  const [hasChaptersOnly, setHasChaptersOnly] = useState(() => searchParams.get('chapters') === '1');
  const [hasChatOnly, setHasChatOnly] = useState(() => searchParams.get('chat') === '1');
  const [watchStatus, setWatchStatus] = useState<WatchStatusFilter>(() => {
    const raw = searchParams.get('watch');
    return raw === 'unwatched' || raw === 'in_progress' || raw === 'watched' ? raw : 'all';
  });
  const [sortBy, setSortBy] = useState<SortOption>(() => {
    const raw = searchParams.get('sort');
    return raw === 'oldest' || raw === 'longest' ? raw : 'newest';
  });
  const [showFilters, setShowFilters] = useState(() =>
    Boolean(
      searchParams.get('any') ||
        searchParams.get('exclude') ||
        searchParams.get('in') ||
        searchParams.get('from') ||
        searchParams.get('to') ||
        searchParams.get('cat') ||
        searchParams.get('chapters') === '1' ||
        searchParams.get('chat') === '1' ||
        searchParams.get('watch') ||
        (searchParams.get('sort') && searchParams.get('sort') !== 'newest')
    )
  );
  const [showSyntaxModal, setShowSyntaxModal] = useState(false);
  const [page, setPage] = useState(() => {
    const raw = Number.parseInt(searchParams.get('page') ?? '1', 10);
    return Number.isFinite(raw) && raw >= 1 ? raw : 1;
  });
  const [loading, setLoading] = useState(true);
  const [showBusy, setShowBusy] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  const requestIdRef = useRef(0);
  const prevTextInputsRef = useRef({ query, anyOfText, excludeText });
  const [syncingTarget, setSyncingTarget] = useState<string | null>(null);
  const [syncToast, setSyncToast] = useState<string | null>(null);
  const [backfill, setBackfill] = useState<BackfillStatus | null>(null);
  const prevBackfillRunningRef = useRef(false);
  const [showCustomModal, setShowCustomModal] = useState(false);
  const [showChatOnlyModal, setShowChatOnlyModal] = useState(false);
  const location = useLocation();
  const showTvAppModal = location.pathname === '/tv';
  const openTvAppModal = () => navigate({ pathname: '/tv', search: location.search });
  const closeTvAppModal = () => navigate({ pathname: '/', search: location.search });
  const [showMobileMenu, setShowMobileMenu] = useState(false);
  const mobileMenuRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!showMobileMenu) return;
    const onMouseDown = (e: MouseEvent) => {
      if (mobileMenuRef.current && !mobileMenuRef.current.contains(e.target as Node)) {
        setShowMobileMenu(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowMobileMenu(false);
    };
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [showMobileMenu]);

  useEffect(() => {
    if (!showTvAppModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        navigate({ pathname: '/', search: location.search });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showTvAppModal, navigate, location.search]);

  // Global '/' shortcut to focus the search input (Escape blurs it)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target as HTMLElement | null)?.isContentEditable) {
          return;
        }
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      } else if (e.key === 'Escape' && document.activeElement === searchInputRef.current) {
        searchInputRef.current?.blur();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const highlightTerms = useMemo(
    () => extractHighlightTerms(query, anyOfText),
    [query, anyOfText]
  );

  const activeFilterCount =
    (anyOfText.trim() ? 1 : 0) +
    (excludeText.trim() ? 1 : 0) +
    (searchScope !== 'all' ? 1 : 0) +
    (dateFrom || dateTo ? 1 : 0) +
    categories.length +
    (hasChaptersOnly ? 1 : 0) +
    (hasChatOnly ? 1 : 0) +
    (watchStatus !== 'all' ? 1 : 0) +
    (sortBy !== 'newest' ? 1 : 0);

  const resetFilters = () => {
    setAnyOfText('');
    setExcludeText('');
    setSearchScope('all');
    setDateFrom('');
    setDateTo('');
    setCategories([]);
    setHasChaptersOnly(false);
    setHasChatOnly(false);
    setWatchStatus('all');
    setSortBy('newest');
    setPage(1);
  };

  const toggleCategory = (key: string) => {
    setCategories((prev) => (prev.includes(key) ? prev.filter((c) => c !== key) : [...prev, key]));
    setPage(1);
  };

  const handleToggleWatched = (vod: VODListItem) => {
    const nextWatched = !isVodWatched(vod);
    setItems((prev) =>
      prev.map((it) =>
        it.id === vod.id
          ? {
              ...it,
              completed: nextWatched,
              watchedSec: nextWatched ? it.watchedSec : 0,
            }
          : it
      )
    );
    if (user) {
      clearCheckpoint(user.id, vod.id);
      void api.setVODCompleted(vod.id, nextWatched);
    } else {
      localStore.setCompleted(vod.id, nextWatched);
    }
  };

  const handleClearProgress = (vod: VODListItem) => {
    setItems((prev) =>
      prev.map((it) => (it.id === vod.id ? { ...it, completed: false, watchedSec: 0 } : it))
    );
    if (user) {
      clearCheckpoint(user.id, vod.id);
      void api.clearVODProgress(vod.id);
    } else {
      localStore.clearVodProgress(vod.id);
    }
  };

  const loadVODs = async (q = query, targetPage = page, signal?: AbortSignal, background = false) => {
    const reqId = ++requestIdRef.current;
    const offset = (targetPage - 1) * PAGE_SIZE;
    const effectiveQ = buildEffectiveQuery(q, anyOfText, excludeText, searchScope);
    const isGuest = !authLoadingRef.current && !userRef.current;
    const guestProgressMap = isGuest && watchStatus !== 'all' ? localStore.getAllProgress() : null;
    const guestProgress = guestProgressMap
      ? Object.entries(guestProgressMap).map(([vodId, entry]) => ({
          vodId,
          watchedSec: entry.watchedSec,
          completed: Boolean(entry.completed),
        }))
      : null;

    if (isGuest && (watchStatus === 'watched' || watchStatus === 'in_progress') && (!guestProgress || guestProgress.length === 0)) {
      setItems([]);
      setTotal(0);
      setLoading(false);
      setShowBusy(false);
      setSearchFailed(false);
      return;
    }

    const useGuestQuery = Boolean(isGuest && watchStatus !== 'all' && guestProgress && guestProgress.length > 0);
    const listParams = {
      q: effectiveQ || undefined,
      from: dateFrom || undefined,
      to: dateTo || undefined,
      categories: categories.length > 0 ? categories : undefined,
      hasChapters: hasChaptersOnly || undefined,
      hasChat: hasChatOnly || undefined,
      watch: !isGuest && watchStatus !== 'all' ? watchStatus : undefined,
      sort: sortBy,
      limit: PAGE_SIZE,
      offset,
    };

    const cached = background || useGuestQuery ? null : api.peekListVODs(listParams);
    if (cached) {
      const cachedItems = isGuest
        ? localStore.applyGuestProgressToList(cached.items)
        : userRef.current ? withCheckpoint(cached.items, userRef.current.id) : cached.items;
      setItems(cachedItems);
      setTotal(cached.total);
      setLoading(false);
      setShowBusy(false);
      setSearchFailed(false);
    } else if (!background) {
      setLoading(true);
      setSearchFailed(false);
    }

    const busyTimer = cached || background
      ? null
      : window.setTimeout(() => {
          if (reqId === requestIdRef.current) setShowBusy(true);
        }, 120);
    try {
      const res = useGuestQuery
        ? await api.queryVODs(
            { ...listParams, watch: watchStatus, guestProgress: guestProgress ?? [] },
            { signal }
          )
        : await api.listVODs(listParams, { signal });
      if (reqId !== requestIdRef.current || signal?.aborted) return;
      const nextItems =
        !useGuestQuery && !authLoadingRef.current && !userRef.current
          ? localStore.applyGuestProgressToList(res.items)
          : userRef.current ? withCheckpoint(res.items, userRef.current.id) : res.items;
      setItems(nextItems);
      setTotal(res.total);
    } catch (err) {
      if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        return;
      }
      if (reqId === requestIdRef.current && !cached && !background) {
        setItems([]);
        setTotal(0);
        setSearchFailed(true);
      }
    } finally {
      if (busyTimer !== null) window.clearTimeout(busyTimer);
      if (reqId === requestIdRef.current && !signal?.aborted) {
        setLoading(false);
        setShowBusy(false);
      }
    }
  };

  const prevUrlTextInputsRef = useRef({ query, anyOfText, excludeText });

  useEffect(() => {
    const prev = prevUrlTextInputsRef.current;
    const textChanged =
      prev.query !== query || prev.anyOfText !== anyOfText || prev.excludeText !== excludeText;
    prevUrlTextInputsRef.current = { query, anyOfText, excludeText };

    const syncURL = () => {
      const next = new URLSearchParams();
      if (query.trim()) next.set('q', query.trim());
      if (anyOfText.trim()) next.set('any', anyOfText.trim());
      if (excludeText.trim()) next.set('exclude', excludeText.trim());
      if (searchScope !== 'all') next.set('in', searchScope);
      if (dateFrom) next.set('from', dateFrom);
      if (dateTo) next.set('to', dateTo);
      if (categories.length > 0) next.set('cat', categories.join(','));
      if (hasChaptersOnly) next.set('chapters', '1');
      if (hasChatOnly) next.set('chat', '1');
      if (watchStatus !== 'all') next.set('watch', watchStatus);
      if (sortBy !== 'newest') next.set('sort', sortBy);
      if (page > 1) next.set('page', String(page));
      setSearchParams(next, { replace: true });
    };

    if (!textChanged) {
      syncURL();
      return;
    }

    const t = window.setTimeout(syncURL, 200);
    return () => window.clearTimeout(t);
  }, [query, anyOfText, excludeText, searchScope, dateFrom, dateTo, categories, hasChaptersOnly, hasChatOnly, watchStatus, sortBy, page, setSearchParams]);

  const waitingForAuthWatchFilter = watchStatus !== 'all' && authLoading;

  useEffect(() => {
    if (waitingForAuthWatchFilter) {
      return;
    }
    const prev = prevTextInputsRef.current;
    const textChanged =
      prev.query !== query || prev.anyOfText !== anyOfText || prev.excludeText !== excludeText;
    prevTextInputsRef.current = { query, anyOfText, excludeText };

    const controller = new AbortController();

    const refresh = () => {
      if (document.visibilityState === 'visible') void loadVODs(query, page, controller.signal, true);
    };
    document.addEventListener('visibilitychange', refresh);
    const load = () => void loadVODs(query, page, controller.signal);
    const timer = textChanged ? window.setTimeout(load, 200) : undefined;
    if (!textChanged) load();
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.clearTimeout(timer);
      controller.abort();
      requestIdRef.current++;
    };
  }, [query, anyOfText, excludeText, searchScope, dateFrom, dateTo, categories, hasChaptersOnly, hasChatOnly, watchStatus, sortBy, page, waitingForAuthWatchFilter, authRevision, progressVersion]);

  // The list can resolve before the account lookup.
  useEffect(() => {
    if (authLoading) return;
    setItems(prev => user ? withCheckpoint(prev, user.id) : localStore.applyGuestProgressToList(prev));
  }, [authLoading, user]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  useEffect(() => {
    scheduleBackgroundPreload();
  }, []);

  useEffect(() => {
    if (!loading && !searchFailed && page > totalPages) {
      setPage(totalPages);
    }
  }, [loading, searchFailed, page, totalPages]);

  const goToPage = (nextPage: number) => {
    const clamped = Math.min(totalPages, Math.max(1, nextPage));
    if (clamped === page) return;
    setPage(clamped);
    if (window.scrollY > 120) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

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

  const loadVODsRef = useRef(loadVODs);
  loadVODsRef.current = loadVODs;
  const syncToastTimerRef = useRef<number | null>(null);
  const showSyncToast = (msg: string, ms = 3500) => {
    if (syncToastTimerRef.current !== null) {
      window.clearTimeout(syncToastTimerRef.current);
    }
    setSyncToast(msg);
    syncToastTimerRef.current = window.setTimeout(() => {
      syncToastTimerRef.current = null;
      setSyncToast(null);
    }, ms);
  };

  useEffect(() => {
    return () => {
      if (syncToastTimerRef.current !== null) {
        window.clearTimeout(syncToastTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!user?.isAdmin || !backfill?.running) return;
    let cancelled = false;
    const id = window.setInterval(() => {
      api.getSyncStatus().then((st) => {
        if (cancelled) return;
        setBackfill(st);
        if (prevBackfillRunningRef.current && !st.running) {
          prevBackfillRunningRef.current = false;
          chapterPreviewCache.clear();
          void loadVODsRef.current();
          const parts: string[] = [];
          if (st.youtubeVods > 0) parts.push(`${st.youtubeVods} OmniBased`);
          if (st.sheetsVods > 0) parts.push(`${st.sheetsVods} LWOD`);
          if (st.matched > 0) parts.push(`${st.matched} matched`);
          showSyncToast(`Backfill complete: ${parts.join(', ') || 'done'}`, 6000);
        }
      }).catch(() => {});
    }, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [user?.isAdmin, backfill?.running]);

  const handleSync = async (target: SyncTarget = 'all') => {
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
      if (target === 'all' || target === 'sheets') {
        chapterPreviewCache.clear();
      }
      if (target !== 'assets') {
        await loadVODsRef.current();
      }
      if (target === 'assets') {
        showSyncToast('DGG emotes & flairs refreshed');
      } else if (target === 'sheets' && res.stats) {
        showSyncToast(`Synced ${res.stats.sheetsVods} sheet VODs`);
      } else if (target === 'youtube' && res.stats) {
        showSyncToast(`Synced ${res.stats.youtubeVods} YouTube VODs`);
      } else if (target === 'youtube_live' && res.stats) {
        showSyncToast(
          res.stats.youtubeVods > 0 ? 'Synced active YouTube livestream' : 'No active YouTube livestream found'
        );
      } else if (target === 'kick' && res.stats) {
        showSyncToast(`Synced ${res.stats.kickVods} Kick VODs`);
      } else if (res.stats) {
        showSyncToast(
          `Synced ${res.stats.youtubeVods} YouTube, ${res.stats.kickVods} Kick, ${res.stats.sheetsVods} sheet VODs`
        );
      }
    } catch (err) {
      showSyncToast(err instanceof Error ? `Sync failed: ${err.message}` : 'Sync failed', 5000);
    } finally {
      setSyncingTarget(null);
    }
  };

  const filters: LibraryFilters = {
    anyOfText,
    setAnyOfText,
    excludeText,
    setExcludeText,
    searchScope,
    setSearchScope,
    dateFrom,
    setDateFrom,
    dateTo,
    setDateTo,
    categories,
    hasChaptersOnly,
    setHasChaptersOnly,
    hasChatOnly,
    setHasChatOnly,
    watchStatus,
    setWatchStatus,
    sortBy,
    setSortBy,
    toggleCategory,
    resetFilters,
    setPage,
  };

  return (
    <div className="min-h-screen flex flex-col bg-zinc-50 text-zinc-900 dark:bg-[#0b0c0e] dark:text-[#e4e6eb]">
      <header className="sticky top-0 z-40 bg-white/95 dark:bg-[#111216]/95 backdrop-blur border-b border-zinc-200 dark:border-zinc-800/90">
        <div className="max-w-7xl mx-auto px-4 py-3 flex flex-wrap min-[1200px]:flex-nowrap items-center justify-between gap-3">
          <Link
            to="/"
            onClick={() => {
              setQuery('');
              resetFilters();
            }}
            className="flex items-center gap-2.5 group shrink-0"
          >
            <OmniVodsLogo className="w-8 h-8 shrink-0 transition-transform duration-200 group-hover:scale-105" />
            <div className="flex flex-col leading-none">
              <span className="font-bold text-lg tracking-tight text-zinc-900 dark:text-white">
                Omni<span className="text-sky-600 dark:text-sky-400">VODs</span>
              </span>
              <span className="hidden sm:block text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                Destiny VODs · DGG chat replay · Chapters
              </span>
            </div>
          </Link>

          <div className="order-3 basis-full max-w-none min-[1200px]:order-none min-[1200px]:basis-auto min-[1200px]:flex-1 min-[1200px]:min-w-0 min-[1200px]:max-w-xl flex items-center gap-1.5">
            <div className="relative flex-1">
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
                className="w-full bg-zinc-100 dark:bg-[#181a20] border border-zinc-300 dark:border-zinc-800 rounded-lg pl-9 pr-14 py-2 text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-sky-500"
              />
              <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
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
                    className="p-1 rounded-md text-zinc-400 hover:text-zinc-700 dark:text-zinc-500 dark:hover:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-zinc-700/70 cursor-pointer transition-colors"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowSyntaxModal(true)}
                  aria-label="Search syntax cheat sheet"
                  title="Search syntax cheat sheet"
                  className="p-1 rounded-md text-zinc-400 hover:text-sky-600 dark:text-zinc-500 dark:hover:text-sky-400 hover:bg-zinc-200/70 dark:hover:bg-zinc-700/70 cursor-pointer transition-colors"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowFilters((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg border text-xs font-medium cursor-pointer transition-colors shrink-0 ${
                showFilters || activeFilterCount > 0
                  ? 'bg-sky-500/15 border-sky-500/40 text-sky-700 dark:text-sky-300'
                  : 'bg-zinc-100 hover:bg-zinc-200 border-zinc-300 text-zinc-700 dark:bg-[#181a20] dark:hover:bg-zinc-800 dark:border-zinc-800 dark:text-zinc-300'
              }`}
              title="Toggle advanced filters"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Filters</span>
              {activeFilterCount > 0 && (
                <span className="px-1.5 py-0 rounded-full bg-sky-600 text-white text-[10px] font-bold leading-4">
                  {activeFilterCount}
                </span>
              )}
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden min-[920px]:flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowCustomModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-zinc-100 hover:bg-zinc-200 border border-zinc-300 text-zinc-800 dark:bg-zinc-800 dark:hover:bg-zinc-700 dark:border-transparent dark:text-zinc-100 text-xs font-medium cursor-pointer whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                Custom VOD
              </button>
              <button
                type="button"
                onClick={() => setShowChatOnlyModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-zinc-100 hover:bg-zinc-200 border border-zinc-300 text-zinc-800 dark:bg-zinc-800 dark:hover:bg-zinc-700 dark:border-transparent dark:text-zinc-100 text-xs font-medium cursor-pointer whitespace-nowrap"
                title="Replay DGG chat logs from a specific date and time"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                Chat Only
              </button>
              <button
                type="button"
                onClick={openTvAppModal}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-zinc-100 hover:bg-zinc-200 border border-zinc-300 text-zinc-800 dark:bg-zinc-800 dark:hover:bg-zinc-700 dark:border-transparent dark:text-zinc-100 text-xs font-medium cursor-pointer whitespace-nowrap"
                title="Install OmniVODs on Android TV / Shield / Fire TV"
              >
                <Tv className="w-3.5 h-3.5 shrink-0" />
                <span>Android TV</span>
              </button>
              <a
                href={issuesUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center justify-center p-2 rounded-lg border transition-colors bg-zinc-100 hover:bg-zinc-200 border-zinc-300 text-zinc-700 dark:bg-zinc-800/90 dark:hover:bg-zinc-700 dark:border-zinc-700/80 dark:text-zinc-200"
                title="Report a bug or send feedback"
                aria-label="Report a bug or send feedback"
              >
                <Bug className="w-3.5 h-3.5" />
              </a>
            </div>

            <div ref={mobileMenuRef} className="relative min-[920px]:hidden">
              <button
                type="button"
                onClick={() => setShowMobileMenu((v) => !v)}
                aria-expanded={showMobileMenu}
                aria-haspopup="menu"
                className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-zinc-100 hover:bg-zinc-200 border border-zinc-300 text-zinc-800 dark:bg-zinc-800 dark:hover:bg-zinc-700 dark:border-zinc-700/80 dark:text-zinc-100 text-xs font-medium cursor-pointer"
              >
                <Menu className="w-3.5 h-3.5" />
                <span>Menu</span>
                <ChevronDown className={`w-3 h-3 opacity-70 transition-transform ${showMobileMenu ? 'rotate-180' : ''}`} />
              </button>
              {showMobileMenu && (
                <div
                  role="menu"
                  className="absolute right-0 mt-1.5 w-52 rounded-xl bg-white dark:bg-[#161922] border border-zinc-200 dark:border-zinc-700/90 shadow-xl py-1.5 z-50 text-xs"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowMobileMenu(false);
                      setShowCustomModal(true);
                    }}
                    className="w-full px-3 py-2 text-left hover:bg-zinc-100 dark:hover:bg-white/10 flex items-center gap-2 text-zinc-800 dark:text-zinc-100 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" />
                    Custom VOD
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowMobileMenu(false);
                      setShowChatOnlyModal(true);
                    }}
                    className="w-full px-3 py-2 text-left hover:bg-zinc-100 dark:hover:bg-white/10 flex items-center gap-2 text-zinc-800 dark:text-zinc-100 cursor-pointer"
                  >
                    <MessageSquare className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" />
                    Chat Only
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowMobileMenu(false);
                      openTvAppModal();
                    }}
                    className="w-full px-3 py-2 text-left hover:bg-zinc-100 dark:hover:bg-white/10 flex items-center gap-2 text-zinc-800 dark:text-zinc-100 cursor-pointer"
                  >
                    <Tv className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" />
                    <span>Android TV</span>
                  </button>
                  <div className="my-1 border-t border-zinc-200 dark:border-zinc-800" />
                  <a
                    href={issuesUrl}
                    target="_blank"
                    rel="noreferrer"
                    role="menuitem"
                    onClick={() => setShowMobileMenu(false)}
                    className="w-full px-3 py-2 text-left hover:bg-zinc-100 dark:hover:bg-white/10 flex items-center gap-2 text-zinc-700 dark:text-zinc-300"
                  >
                    <Bug className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" />
                    Report Bug / Feedback
                  </a>
                </div>
              )}
            </div>

            <ThemeToggle />
            <AuthMenu
              onSync={handleSync}
              syncingTarget={syncingTarget}
              backfillRunning={Boolean(backfill?.running)}
            />
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-7xl mx-auto px-4 py-6">
        {showFilters && (
          <FilterPanel
            filters={filters}
            activeFilterCount={activeFilterCount}
            setShowSyntaxModal={setShowSyntaxModal}
          />
        )}

        {/* Active Filter Pills (shown when Filters panel is collapsed) */}
        {!showFilters && activeFilterCount > 0 && <ActiveFilterPills filters={filters} />}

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
              !loading && !searchFailed && <span>0 results</span>
            )}
            {syncToast && <span className="text-emerald-600 dark:text-emerald-400 font-medium">{syncToast}</span>}
          </div>
          <LibraryPagination className="flex flex-wrap items-center gap-1.5 text-xs" page={page} totalPages={totalPages} goToPage={goToPage} />
        </div>

        {(loading && items.length === 0) || showBusy ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4" aria-busy="true" aria-label="Loading VODs">
            {Array.from({ length: items.length > 0 ? Math.min(PAGE_SIZE, items.length) : 9 }).map((_, i) => (
              <div
                key={i}
                className="rounded-xl bg-white dark:bg-[#14161b] border border-zinc-200 dark:border-zinc-800/80 shadow-sm dark:shadow-none overflow-hidden flex flex-col"
              >
                <div className="aspect-video w-full skeleton-shimmer" />
                <div className="p-3.5 flex-1 flex flex-col gap-2">
                  <div className="h-4 w-5/6 rounded skeleton-shimmer" />
                  <div className="h-4 w-3/5 rounded skeleton-shimmer" />
                  <div className="flex items-center gap-3 mt-auto pt-2">
                    <div className="h-3 w-20 rounded skeleton-shimmer" />
                    <div className="h-3 w-16 rounded skeleton-shimmer" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : searchFailed ? (
          <div className="text-center py-20" role="alert">
            <p className="mb-2">Couldn’t load the VOD library.</p>
            <button className="text-sky-600 underline" onClick={() => void loadVODs()}>Retry search</button>
          </div>
        ) : items.length === 0 ? (
          <div className="text-center py-20 text-zinc-500">
            <p className="text-base mb-2">No VODs matched your search.</p>
            <p className="text-xs">Try clearing filters or searching for another topic.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {items.map((vod, idx) => (
              <VODCard
                key={vod.id}
                vod={vod}
                idx={idx}
                user={user}
                highlightTerms={highlightTerms}
                setPreviewVod={setPreviewVod}
                handleClearProgress={handleClearProgress}
                handleToggleWatched={handleToggleWatched}
              />
            ))}
          </div>
        )}

        <LibraryPagination className="mt-6 flex flex-wrap items-center justify-center gap-1.5 text-xs" page={page} totalPages={totalPages} goToPage={goToPage} />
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
          <span aria-hidden="true" className="text-zinc-400 dark:text-zinc-600">·</span>
          <a
            href={issuesUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 hover:text-zinc-900 dark:hover:text-zinc-200 transition-colors"
          >
            <Bug className="w-3 h-3" />
            Report Bug / Feedback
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

      <Suspense fallback={null}>
        {showSyntaxModal && (
          <SearchSyntaxModal
            onClose={() => setShowSyntaxModal(false)}
            onUseExample={(example) => {
              setQuery(example);
              setPage(1);
              searchInputRef.current?.focus();
            }}
          />
        )}

        {showChatOnlyModal && (
          <ChatOnlyModal
            onClose={() => setShowChatOnlyModal(false)}
            onSelect={(startMs) => {
              setShowChatOnlyModal(false);
              navigate(`/chat?t=${Math.floor(startMs)}`);
            }}
          />
        )}

        {showTvAppModal && (
          <div
            className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
            onClick={closeTvAppModal}
          >
            <div
              className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#13161e] border border-zinc-200 dark:border-zinc-700/90 shadow-2xl p-6 text-zinc-900 dark:text-zinc-100"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3 mb-4">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-500">
                    <Tv className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-lg font-bold leading-tight">OmniVODs for Android TV</h2>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Nvidia Shield · Google TV · Chromecast · Fire TV
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={closeTvAppModal}
                  className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-3 text-sm">
                <ul className="space-y-1.5 text-xs text-zinc-700 dark:text-zinc-300 px-1">
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-sky-500 shrink-0 mt-0.5" />
                    <span>
                      <strong className="text-zinc-900 dark:text-zinc-100">Live DGG &amp; all embeds</strong> — watch any DGG embed alongside live chat, ideal for movie nights and watch-alongs.
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-sky-500 shrink-0 mt-0.5" />
                    <span>
                      <strong className="text-zinc-900 dark:text-zinc-100">Full OmniVODs experience</strong> — synced DGG chat replay, chapters, progress sync, and QR sign-in.
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-sky-500 shrink-0 mt-0.5" />
                    <span>
                      <strong className="text-zinc-900 dark:text-zinc-100">Built for your TV remote</strong> — custom 10-foot interface with D-pad navigation and customizable chat overlay.
                    </span>
                  </li>
                </ul>

                <div className="p-3.5 rounded-xl bg-sky-500/10 border border-sky-500/25">
                  <div className="text-xs font-semibold uppercase tracking-wide text-sky-600 dark:text-sky-400 mb-1">
                    Easiest Install (No PC needed)
                  </div>
                  <p className="text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed">
                    1. Install the free <strong>Downloader</strong> app (by AFTVnews) from your TV&apos;s Play Store.
                    <br />
                    2. Open Downloader and enter:
                  </p>
                  <div className="mt-2 px-3 py-2 rounded-lg bg-zinc-900 text-sky-300 font-mono text-sm font-semibold text-center select-all">
                    omnivods.com/tv.apk
                  </div>
                  <p className="mt-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                    Downloader will fetch the latest APK and open the TV installer automatically.
                  </p>
                </div>

                <div className="p-3.5 rounded-xl bg-zinc-100/80 dark:bg-zinc-900/80 border border-zinc-200 dark:border-zinc-800">
                  <div className="text-xs font-semibold uppercase tracking-wide text-zinc-600 dark:text-zinc-400 mb-1.5">
                    Manual Sideload (ADB / Send Files to TV / USB)
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href="/tv.apk"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold transition-colors"
                    >
                      Download Latest APK
                    </a>
                    <a
                      href={tvAppUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-zinc-200 hover:bg-zinc-300 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 text-xs font-medium transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      GitHub Releases
                    </a>
                    <a
                      href={tvRepoUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-zinc-200 hover:bg-zinc-300 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 text-xs font-medium transition-colors"
                    >
                      <GitHubLogo className="w-3.5 h-3.5" />
                      GitHub Repo
                    </a>
                  </div>
                </div>

                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Once installed, the TV app checks for updates automatically and lets you update in one click right inside the app.
                </p>
              </div>
            </div>
          </div>
        )}

        {showCustomModal && (
          <CustomVODModal
            onClose={() => setShowCustomModal(false)}
            onResolved={(vod, rawUrl, startMs) => {
              setShowCustomModal(false);
              navigate(buildCustomVodPath(vod, rawUrl, startMs), { state: { customVod: vod } });
            }}
          />
        )}
      </Suspense>

      {previewVod && (
        <ChapterPreviewModal
          vod={previewVod}
          highlightTerms={highlightTerms}
          onClose={() => setPreviewVod(null)}
          onJump={(startSec) => {
            const path = `${buildVodPath(previewVod, Boolean(previewVod.linkedKick))}?t=${startSec}`;
            setPreviewVod(null);
            navigate(path);
          }}
        />
      )}
    </div>
  );
}
