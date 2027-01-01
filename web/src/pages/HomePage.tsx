import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { api, type BackfillStatus, type SyncTarget, type VODListItem, type WatchStatusFilter } from '../api/client';
import { resetDggAssetsCache } from '../components/chat/dggAssets';
import { ActiveFilterPills } from '../components/library/ActiveFilterPills';
import { chapterPreviewCache } from '../components/library/chapterPreview';
import { ChapterPreviewModal } from '../components/library/ChapterPreviewModal';
import { FilterPanel } from '../components/library/FilterPanel';
import type { LibraryFilters, SortOption } from '../components/library/libraryFilters';
import { LibraryFooter } from '../components/library/LibraryFooter';
import { LibraryHeader } from '../components/library/LibraryHeader';
import { libraryTools } from '../components/library/LibraryTools';
import { emptySearchText, LibraryEmpty } from '../components/library/LibraryEmpty';
import { LibraryPagination } from '../components/library/LibraryPagination';
import '../components/library/library-fade.css';
import { leaveHome, pictureToCard } from '../components/pictureFlight';
import { TvAppModal } from '../components/library/TvAppModal';
import { VODCard } from '../components/library/VODCard';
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
/** How often an open page looks for a stream that went live. */
const LIVE_CHECK_MS = 60_000;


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
  // The picture of a VOD moves between its card and the player.
  useLayoutEffect(() => leaveHome, []);
  useLayoutEffect(pictureToCard, [items]);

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
  const itemsRef = useRef(items);
  itemsRef.current = items;
  /** The stream that went live while the page was open. */
  const [wokenId, setWokenId] = useState<string | null>(null);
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
  const [showFilters, setShowFilters] = useState(false);
  /** The panel is at the top of the page, so opening it from further down scrolls up to it. */
  const openFilters = useCallback(() => {
    setShowFilters(true);
    window.scrollTo({ top: 0 });
  }, []);
  const toggleFilters = () => (showFilters && window.scrollY < 200 ? setShowFilters(false) : openFilters());
  const [showSyntaxModal, setShowSyntaxModal] = useState(false);
  const [page, setPage] = useState(() => {
    const raw = Number.parseInt(searchParams.get('page') ?? '1', 10);
    return Number.isFinite(raw) && raw >= 1 ? raw : 1;
  });
  const [loading, setLoading] = useState(true);
  const loadingRef = useRef(loading);
  loadingRef.current = loading;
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

  // '/' opens the search panel, which starts in the search field
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target as HTMLElement | null)?.isContentEditable) {
          return;
        }
        e.preventDefault();
        openFilters();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openFilters]);

  const highlightTerms = useMemo(
    () => extractHighlightTerms(query, anyOfText),
    [query, anyOfText]
  );

  const activeFilterCount =
    (query.trim() ? 1 : 0) +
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
    setQuery('');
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

  // Two quick clicks reach the server in the order they were made.
  const watchedChangesRef = useRef(0);
  const watchedSaveRef = useRef<Promise<unknown>>(Promise.resolve());
  const handleToggleWatched = (vod: VODListItem) => {
    const nextWatched = !isVodWatched(vod);
    watchedChangesRef.current++;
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
      watchedSaveRef.current = watchedSaveRef.current.then(() => api.setVODCompleted(vod.id, nextWatched));
    } else {
      localStore.setCompleted(vod.id, nextWatched);
    }
  };

  const loadVODs = async (q = query, targetPage = page, signal?: AbortSignal, background = false) => {
    const reqId = ++requestIdRef.current;
    const watchedChanges = watchedChangesRef.current;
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
      // Someone marked a VOD as watched in the meantime, and this list may not know it yet.
      if (background && watchedChanges !== watchedChangesRef.current) return;
      // A stream can change its id while it is live, so only the first one wakes up.
      if (background && !itemsRef.current.some((it) => it.isLive)) {
        const live = res.items.find((it) => it.isLive);
        if (live) setWokenId(live.id);
      }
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
    const liveTimer = window.setInterval(() => {
      const check = () => {
        if (!controller.signal.aborted && !loadingRef.current) refresh();
      };
      // After a change that is still being saved, or the list would undo it on the page.
      watchedSaveRef.current.then(check, check);
    }, LIVE_CHECK_MS);
    const load = () => void loadVODs(query, page, controller.signal);
    const timer = textChanged ? window.setTimeout(load, 200) : undefined;
    if (!textChanged) load();
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.clearInterval(liveTimer);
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
    query,
    setQuery,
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

  const tools = libraryTools({
    openCustomVod: () => setShowCustomModal(true),
    openChatOnly: () => setShowChatOnlyModal(true),
    openTvApp: openTvAppModal,
    issuesUrl,
  });
  const resultText = total > 0 ? `${total.toLocaleString()} ${total === 1 ? 'VOD' : 'VODs'}` : loading || searchFailed ? '' : 'No VODs';

  return (
    <div className="library min-h-screen flex flex-col bg-zinc-50 text-zinc-900 dark:bg-page dark:text-ink">
      <div className="library-fade" />
      <LibraryHeader
        tools={tools}
        onHome={resetFilters}
        showFilters={showFilters}
        toggleFilters={toggleFilters}
        activeFilterCount={activeFilterCount}
        mobileMenuRef={mobileMenuRef}
        showMobileMenu={showMobileMenu}
        setShowMobileMenu={setShowMobileMenu}
        handleSync={handleSync}
        syncingTarget={syncingTarget}
        backfill={backfill}
      />

      <main className="flex-1 w-full max-w-7xl mx-auto px-4 pt-3 pb-8">
        {showFilters && (
          <FilterPanel
            filters={filters}
            searchInputRef={searchInputRef}
            resultText={resultText}
            active={activeFilterCount > 0}
            onClose={() => setShowFilters(false)}
            setShowSyntaxModal={setShowSyntaxModal}
          />
        )}

        {((activeFilterCount > 0 && !showFilters) || syncToast) && (
          <div className="mb-4 flex flex-wrap items-center gap-1.5 text-sm">
            {activeFilterCount > 0 && !showFilters && <ActiveFilterPills filters={filters} />}
            {syncToast && <span className="px-2 font-medium">{syncToast}</span>}
          </div>
        )}

        {user?.isAdmin && backfill?.running && (
          <div className="mb-4 rounded-xl bg-(--lid-surface) px-4 py-3 text-sm flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 font-medium">
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-(--menu-accent) shrink-0" />
              <span>
                {backfill.phase === 'fetching_omnibased' && `Fetching @OmniBased uploads (${backfill.progress} found)...`}
                {backfill.phase === 'saving_omnibased' && `Indexing @OmniBased VODs (${backfill.progress}/${backfill.total})...`}
                {backfill.phase === 'discovering_lwod' && 'Discovering LWOD archive sheets...'}
                {backfill.phase === 'importing_lwod' && `Importing LWOD archive (${backfill.progress}/${backfill.total} tabs)...`}
                {(!backfill.phase || backfill.phase === 'starting') && 'Starting backfill...'}
              </span>
            </div>
            <div className="flex items-center gap-3 text-[13px]">
              {backfill.youtubeVods > 0 && <span>{backfill.youtubeVods} OmniBased</span>}
              {backfill.sheetsVods > 0 && <span>{backfill.sheetsVods} LWOD</span>}
              {backfill.matched > 0 && <span>{backfill.matched} matched</span>}
              {backfill.skipped > 0 && <span>{backfill.skipped} skipped</span>}
            </div>
          </div>
        )}

        {(loading && items.length === 0) || showBusy ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-9" aria-busy="true" aria-label="Loading VODs">
            {Array.from({ length: items.length > 0 ? Math.min(PAGE_SIZE, items.length) : 9 }).map((_, i) => (
              <div
                key={i}
                className="flex flex-col"
              >
                <div className="aspect-video w-full rounded-xl skeleton-shimmer" />
                <div className="pt-3 flex-1 flex flex-col gap-2">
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
          <LibraryEmpty failed text="The VODs couldn’t be loaded." button="Try again" onClick={() => void loadVODs()} />
        ) : items.length === 0 ? (
          <LibraryEmpty
            text={emptySearchText(query, activeFilterCount - (query.trim() ? 1 : 0))}
            button={activeFilterCount > 0 ? 'Clear search' : undefined}
            onClick={resetFilters}
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-9">
            {items.map((vod, idx) => (
              <VODCard
                key={vod.id}
                vod={vod}
                idx={idx}
                user={user}
                wakes={vod.id === wokenId}
                highlightTerms={highlightTerms}
                setPreviewVod={setPreviewVod}
                handleToggleWatched={handleToggleWatched}
              />
            ))}
          </div>
        )}

        <div className="mt-10 flex flex-col items-center gap-2 text-sm text-zinc-500 dark:text-zinc-400">
          <LibraryPagination className="flex flex-wrap items-center justify-center gap-0.5" page={page} totalPages={totalPages} goToPage={goToPage} />
          {total > 0 && (
            <span>
              Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of {total.toLocaleString()} VODs
            </span>
          )}
        </div>
      </main>

      <LibraryFooter
        repoUrl={repoUrl}
        issuesUrl={issuesUrl}
        siteContact={siteContact}
        safeContactUrl={safeContactUrl}
      />

      <Suspense fallback={null}>
        {showSyntaxModal && (
          <SearchSyntaxModal
            onClose={() => setShowSyntaxModal(false)}
            onUseExample={(example) => {
              setQuery(example);
              setPage(1);
              setShowFilters(true);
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
          <TvAppModal closeTvAppModal={closeTvAppModal} tvAppUrl={tvAppUrl} tvRepoUrl={tvRepoUrl} />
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
