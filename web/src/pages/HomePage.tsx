import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { BarChart3, Bug, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Clock, Database, ExternalLink, Eye, FileSpreadsheet, HelpCircle, ListVideo, Menu, MessageSquare, Play, Radio, RefreshCw, RotateCcw, Search, SlidersHorizontal, Smile, Tv, X } from 'lucide-react';
import { api, type BackfillStatus, type Chapter, type SyncTarget, type VODListItem, type WatchStatusFilter } from '../api/client';
import { AuthMenu } from '../components/AuthMenu';
import { GitHubLogo, KickLogo, OmniVodsLogo, YouTubeLogo } from '../components/BrandLogos';
import { detectIncompleteLwod, formatApproxDuration } from '../components/chapters/ChapterPanel';
import { resetDggAssetsCache } from '../components/chat/dggAssets';
import { ThemeToggle } from '../components/ThemeToggle';
import { useAuth } from '../context/AuthContext';
import { useTvMode } from '../context/TvModeContext';
import { buildCustomVodPath, buildVodPath } from '../lib/customVodUrl';
import { formatHMS, subjectColor } from '../lib/format';
import { localStore } from '../lib/localStore';
import {
  importAdminStatsModal,
  importChatOnlyModal,
  importCustomVODModal,
  importSearchSyntaxModal,
  scheduleBackgroundPreload,
} from '../lib/preload';

const AdminStatsModal = lazy(() =>
  importAdminStatsModal().then((m) => ({ default: m.AdminStatsModal }))
);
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
const chapterPreviewCache = new Map<string, Chapter[]>();

function isVodWatched(vod: Pick<VODListItem, 'completed' | 'watchedSec' | 'durationSec' | 'isLive'>): boolean {
  if (vod.isLive) return false;
  if (vod.completed) return true;
  return vod.durationSec > 60 && vod.watchedSec >= vod.durationSec - 30;
}

const CATEGORY_CHIPS: { key: string; label: string }[] = [
  { key: 'debate', label: 'Debate' },
  { key: 'talking', label: 'Talking / Convo' },
  { key: 'research', label: 'Research' },
  { key: 'watching', label: 'Watching' },
  { key: 'gaming', label: 'Gaming' },
  { key: 'events', label: 'Events' },
  { key: 'callins', label: 'Call-ins' },
  { key: 'drama', label: 'Drama' },
  { key: 'chatting', label: 'Chatting' },
  { key: 'reading', label: 'Reading' },
];

const YEAR_PRESETS: { label: string; from: string; to: string }[] = [
  { label: '2026', from: '2026-01-01', to: '2026-12-31' },
  { label: '2025', from: '2025-01-01', to: '2025-12-31' },
  { label: '2024', from: '2024-01-01', to: '2024-12-31' },
  { label: '2023', from: '2023-01-01', to: '2023-12-31' },
  { label: '2020–2022', from: '2020-01-01', to: '2022-12-31' },
];

type SortOption = 'newest' | 'oldest' | 'longest';
type SearchScopeOption = 'all' | 'title' | 'chapters';

function quoteIfNeeded(term: string): string {
  const clean = term.replace(/"/g, '').trim();
  if (!clean) return '';
  return /\s/.test(clean) ? `"${clean}"` : clean;
}

function splitFilterTerms(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function extractHighlightTerms(rawQuery: string, anyOfRaw: string): string[] {
  const terms: string[] = [];
  const seen = new Set<string>();
  const add = (t: string) => {
    const clean = t.trim();
    if (clean.length < 2) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    terms.push(clean);
  };

  for (const t of splitFilterTerms(anyOfRaw)) {
    add(t);
  }

  // Extract positive non-operator words & quoted phrases from rawQuery
  const re = /(-?"[^"]+"|\S+)/g;
  let m: RegExpExecArray | null;
  let skipNext = false;
  while ((m = re.exec(rawQuery)) !== null) {
    const tok = m[1];
    if (skipNext) {
      skipNext = false;
      continue;
    }
    if (tok === 'NOT') {
      skipNext = true;
      continue;
    }
    if (tok === 'AND' || tok === 'OR' || tok === '(' || tok === ')') continue;
    const cleaned = tok.replace(/^[()]+|[()]+$/g, '');
    if (!cleaned || cleaned.startsWith('-')) continue;
    if (/^[a-z]+:/i.test(cleaned)) continue;
    add(cleaned.replace(/^"|"$/g, ''));
  }

  // Sort longest first so multi-word phrases highlight before shorter substrings
  return terms.sort((a, b) => b.length - a.length).slice(0, 12);
}

const highlightRegexCache = new WeakMap<string[], RegExp | null>();

function getHighlightRegex(terms: string[]): RegExp | null {
  if (!terms.length) return null;
  if (highlightRegexCache.has(terms)) {
    return highlightRegexCache.get(terms) ?? null;
  }
  const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(`(${escaped.join('|')})`, 'gi');
  highlightRegexCache.set(terms, re);
  return re;
}

function HighlightText({ text, terms }: { text: string; terms: string[] }) {
  const re = getHighlightRegex(terms);
  if (!re || !text) return <>{text}</>;
  const parts = text.split(re);
  if (parts.length === 1) return <>{text}</>;
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <mark
            key={i}
            className="bg-amber-300/60 dark:bg-sky-500/30 text-inherit rounded-sm px-0.5"
          >
            {part}
          </mark>
        ) : (
          part
        )
      )}
    </>
  );
}

function buildEffectiveQuery(
  baseQuery: string,
  anyOfRaw: string,
  excludeRaw: string,
  scope: SearchScopeOption
): string {
  const parts: string[] = [];
  if (scope === 'title') parts.push('in:title');
  else if (scope === 'chapters') parts.push('in:chapters');

  const trimmed = baseQuery.trim();
  if (trimmed) parts.push(trimmed);

  const anyTerms = splitFilterTerms(anyOfRaw).map(quoteIfNeeded).filter(Boolean);
  if (anyTerms.length === 1) {
    parts.push(anyTerms[0]);
  } else if (anyTerms.length > 1) {
    parts.push(`(${anyTerms.join(' OR ')})`);
  }

  const exclTerms = splitFilterTerms(excludeRaw).map(quoteIfNeeded).filter(Boolean);
  for (const t of exclTerms) {
    parts.push(`-${t}`);
  }

  return parts.join(' ');
}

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
  const [showStatsModal, setShowStatsModal] = useState(false);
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
      void api.clearVODProgress(vod.id);
    } else {
      localStore.clearVodProgress(vod.id);
    }
  };

  const loadVODs = async (q = query, targetPage = page, signal?: AbortSignal) => {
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

    const cached = useGuestQuery ? null : api.peekListVODs(listParams);
    if (cached) {
      const cachedItems = isGuest
        ? localStore.applyGuestProgressToList(cached.items)
        : cached.items;
      setItems(cachedItems);
      setTotal(cached.total);
      setLoading(false);
      setShowBusy(false);
      setSearchFailed(false);
    } else {
      setLoading(true);
      setSearchFailed(false);
    }

    const busyTimer = cached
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
          : res.items;
      setItems(nextItems);
      setTotal(res.total);
    } catch (err) {
      if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        return;
      }
      if (reqId === requestIdRef.current && !cached) {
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

    if (!textChanged) {
      void loadVODs(query, page, controller.signal);
      return () => {
        controller.abort();
        requestIdRef.current++;
      };
    }

    const t = window.setTimeout(() => {
      void loadVODs(query, page, controller.signal);
    }, 200);
    return () => {
      window.clearTimeout(t);
      controller.abort();
      requestIdRef.current++;
    };
  }, [query, anyOfText, excludeText, searchScope, dateFrom, dateTo, categories, hasChaptersOnly, hasChatOnly, watchStatus, sortBy, page, waitingForAuthWatchFilter, authRevision, progressVersion]);

  // If initial listVODs resolved before /api/auth/me finished and the visitor turns out to be a guest,
  // overlay local guest progress in-memory without issuing a second network request.
  useEffect(() => {
    if (authLoading || user) return;
    setItems((prev) => (prev.length > 0 ? localStore.applyGuestProgressToList(prev) : prev));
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

  const renderPagination = (className: string) =>
    totalPages > 1 ? (
      <nav aria-label="VOD pagination" className={className}>
        <button
          type="button"
          onClick={() => goToPage(page - 1)}
          disabled={page <= 1}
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
              aria-current={entry === page ? 'page' : undefined}
              className={`min-w-8 px-2.5 py-1.5 rounded-lg border font-medium cursor-pointer ${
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
          disabled={page >= totalPages}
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
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/35 text-sky-700 dark:text-sky-300 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                title="Install OmniVODs on Android TV / Shield / Fire TV"
              >
                <Tv className="w-3.5 h-3.5 shrink-0" />
                <span>Android TV</span>
                <span className="px-1 py-0.2 rounded bg-sky-500 text-[9px] font-bold uppercase tracking-wide text-white leading-tight">
                  New
                </span>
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
                    className="w-full px-3 py-2 text-left hover:bg-sky-500/10 flex items-center gap-2 text-sky-700 dark:text-sky-300 font-medium cursor-pointer"
                  >
                    <Tv className="w-3.5 h-3.5 shrink-0" />
                    <span>Android TV</span>
                    <span className="ml-auto px-1.5 py-0.5 rounded bg-sky-500 text-[9px] font-bold uppercase tracking-wide text-white leading-none">
                      New
                    </span>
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
              menuItems={
                user?.isAdmin
                  ? (closeMenu) => (
                      <>
                        <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
                          Admin
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            closeMenu();
                            setShowStatsModal(true);
                          }}
                          className="w-full px-3 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-white/10 flex items-center gap-2 text-zinc-900 dark:text-zinc-100 cursor-pointer"
                        >
                          <BarChart3 className="w-3.5 h-3.5 text-sky-500" />
                          Site Stats
                        </button>
                        <div className="my-1 border-t border-zinc-200 dark:border-zinc-800" />
                        <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
                          Sync
                        </div>
                        <button
                          type="button"
                          disabled={Boolean(syncingTarget)}
                          onClick={() => {
                            closeMenu();
                            void handleSync('all');
                          }}
                          title="Sync Kick (Live & VODs), YouTube (Live & OmniBased RSS), LWOD chapters, DGG emotes/flairs, and prune expired links"
                          className="w-full px-3 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-white/10 disabled:opacity-50 flex items-center gap-2 text-zinc-900 dark:text-zinc-100 cursor-pointer"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 text-sky-600 dark:text-sky-400 ${syncingTarget ? 'animate-spin' : ''}`} />
                          {syncingTarget ? 'Syncing...' : 'Sync All'}
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(syncingTarget)}
                          onClick={() => {
                            closeMenu();
                            void handleSync('sheets');
                          }}
                          title="Fetch the latest LWOD Google Sheet chapters (current week & recent edits) and match them to VODs"
                          className="w-full px-3 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-white/10 disabled:opacity-50 flex items-center gap-2 text-zinc-700 dark:text-zinc-200 cursor-pointer"
                        >
                          <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                          Sync LWOD Chapters
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(syncingTarget)}
                          onClick={() => {
                            closeMenu();
                            void handleSync('youtube');
                          }}
                          title="Fetch recent @OmniBased YouTube RSS uploads and hand over finished live streams"
                          className="w-full px-3 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-white/10 disabled:opacity-50 flex items-center gap-2 text-zinc-700 dark:text-zinc-200 cursor-pointer"
                        >
                          <YouTubeLogo className="w-4 h-3 shrink-0" />
                          Sync YouTube VODs (OmniBased)
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(syncingTarget)}
                          onClick={() => {
                            closeMenu();
                            void handleSync('youtube_live');
                          }}
                          title="Check @destiny/live on YouTube for an active livestream and link it to Kick"
                          className="w-full px-3 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-white/10 disabled:opacity-50 flex items-center gap-2 text-zinc-700 dark:text-zinc-200 cursor-pointer"
                        >
                          <Radio className="w-3.5 h-3.5 text-red-500 shrink-0" />
                          Sync YouTube Live (@destiny)
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(syncingTarget)}
                          onClick={() => {
                            closeMenu();
                            void handleSync('kick');
                          }}
                          title="Fetch active Kick livestream and recent Kick VODs, match to YouTube VODs, and prune expired Kick mirrors"
                          className="w-full px-3 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-white/10 disabled:opacity-50 flex items-center gap-2 text-zinc-700 dark:text-zinc-200 cursor-pointer"
                        >
                          <KickLogo className="w-3.5 h-3.5" />
                          Sync Kick (Live &amp; VODs)
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(syncingTarget)}
                          onClick={() => {
                            closeMenu();
                            void handleSync('assets');
                          }}
                          title="Refresh cached DGG chat emotes and subscriber flairs"
                          className="w-full px-3 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-white/10 disabled:opacity-50 flex items-center gap-2 text-zinc-700 dark:text-zinc-200 cursor-pointer"
                        >
                          <Smile className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400" />
                          Sync DGG Emotes &amp; Flairs
                        </button>
                        <div className="my-1 border-t border-zinc-200 dark:border-zinc-800" />
                        <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
                          Full Archive Backfill
                        </div>
                        <button
                          type="button"
                          disabled={backfill?.running}
                          onClick={() => {
                            closeMenu();
                            void handleSync('backfill_all');
                          }}
                          title="Full historical import of all @OmniBased YouTube uploads and all LWOD archive sheets in the background"
                          className="w-full px-3 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-white/10 disabled:opacity-50 flex items-center gap-2 text-zinc-900 dark:text-zinc-100 cursor-pointer"
                        >
                          <Database className="w-3.5 h-3.5 text-violet-500 dark:text-violet-400 shrink-0" />
                          Backfill All (OmniBased + LWOD)
                        </button>
                        <button
                          type="button"
                          disabled={backfill?.running}
                          onClick={() => {
                            closeMenu();
                            void handleSync('backfill_omnibased');
                          }}
                          title="Paginate and import the entire @OmniBased YouTube upload history in the background"
                          className="w-full px-3 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-white/10 disabled:opacity-50 flex items-center gap-2 text-zinc-700 dark:text-zinc-200 cursor-pointer"
                        >
                          <YouTubeLogo className="w-4 h-3 shrink-0" />
                          Backfill OmniBased (All Uploads)
                        </button>
                        <button
                          type="button"
                          disabled={backfill?.running}
                          onClick={() => {
                            closeMenu();
                            void handleSync('backfill_lwod');
                          }}
                          title="Discover and import all historical LWOD Google Sheets chapters in the background"
                          className="w-full px-3 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-white/10 disabled:opacity-50 flex items-center gap-2 text-zinc-700 dark:text-zinc-200 cursor-pointer"
                        >
                          <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                          Backfill LWOD (All Chapters)
                        </button>
                      </>
                    )
                  : undefined
              }
            />
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-7xl mx-auto px-4 py-6">
        {showFilters && (
          <div className="mb-4 rounded-xl bg-white dark:bg-[#14161b] border border-zinc-200 dark:border-zinc-800/90 p-4 space-y-3 text-xs shadow-sm dark:shadow-none">
            {/* Text Match Inputs (Any / Exclude / Search In) */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                  Any of these <span className="text-zinc-400 dark:text-zinc-500 font-normal">(OR, comma-separated)</span>
                </label>
                <input
                  type="text"
                  value={anyOfText}
                  onChange={(e) => {
                    setAnyOfText(e.target.value);
                    setPage(1);
                  }}
                  placeholder="e.g. hasan, vaush, ben shapiro"
                  className="w-full bg-zinc-50 dark:bg-[#0b0c0e] border border-zinc-300 dark:border-zinc-700 rounded-md px-2.5 py-1.5 text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-sky-500"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                  Exclude words <span className="text-zinc-400 dark:text-zinc-500 font-normal">(NOT, comma-separated)</span>
                </label>
                <input
                  type="text"
                  value={excludeText}
                  onChange={(e) => {
                    setExcludeText(e.target.value);
                    setPage(1);
                  }}
                  placeholder="e.g. gaming, factorio, league"
                  className="w-full bg-zinc-50 dark:bg-[#0b0c0e] border border-zinc-300 dark:border-zinc-700 rounded-md px-2.5 py-1.5 text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-sky-500"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                  Search in
                </label>
                <div className="grid grid-cols-3 rounded-md border border-zinc-300 dark:border-zinc-700 overflow-hidden bg-zinc-50 dark:bg-[#0b0c0e]">
                  {(
                    [
                      { key: 'all', label: 'All' },
                      { key: 'title', label: 'Titles' },
                      { key: 'chapters', label: 'Chapters' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => {
                        setSearchScope(opt.key);
                        setPage(1);
                      }}
                      className={`py-1.5 text-[11px] font-medium cursor-pointer transition-colors ${
                        searchScope === opt.key
                          ? 'bg-sky-600 text-white'
                          : 'text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200/70 dark:hover:bg-zinc-800'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2.5 border-t border-zinc-200/80 dark:border-zinc-800/80">
              {/* Date Range */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  Date
                </span>
                <div className="flex flex-wrap items-center gap-1">
                  {YEAR_PRESETS.map((yr) => {
                    const active = dateFrom === yr.from && dateTo === yr.to;
                    return (
                      <button
                        key={yr.label}
                        type="button"
                        onClick={() => {
                          if (active) {
                            setDateFrom('');
                            setDateTo('');
                          } else {
                            setDateFrom(yr.from);
                            setDateTo(yr.to);
                          }
                          setPage(1);
                        }}
                        className={`px-2 py-1 rounded-md border text-[11px] font-medium cursor-pointer transition-colors ${
                          active
                            ? 'bg-sky-600 border-sky-600 text-white'
                            : 'bg-zinc-50 hover:bg-zinc-100 dark:bg-zinc-900 dark:hover:bg-zinc-800 border-zinc-200 dark:border-zinc-700/80 text-zinc-700 dark:text-zinc-300'
                        }`}
                      >
                        {yr.label}
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="date"
                    value={dateFrom}
                    onChange={(e) => {
                      setDateFrom(e.target.value);
                      setPage(1);
                    }}
                    aria-label="From date"
                    className="bg-zinc-50 dark:bg-[#0b0c0e] border border-zinc-300 dark:border-zinc-700 rounded-md px-2 py-1 text-[11px] text-zinc-800 dark:text-zinc-200"
                  />
                  <span className="text-zinc-400">–</span>
                  <input
                    type="date"
                    value={dateTo}
                    onChange={(e) => {
                      setDateTo(e.target.value);
                      setPage(1);
                    }}
                    aria-label="To date"
                    className="bg-zinc-50 dark:bg-[#0b0c0e] border border-zinc-300 dark:border-zinc-700 rounded-md px-2 py-1 text-[11px] text-zinc-800 dark:text-zinc-200"
                  />
                </div>
              </div>

              {/* Sort, Watch Status & Has Chapters */}
              <div className="flex flex-wrap items-center gap-3">
                <div className="inline-flex items-center gap-1.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    Watch
                  </span>
                  <div className="inline-flex rounded-md border border-zinc-300 dark:border-zinc-700 overflow-hidden bg-zinc-50 dark:bg-[#0b0c0e]">
                    {(
                      [
                        { key: 'all', label: 'All' },
                        { key: 'unwatched', label: 'Unwatched' },
                        { key: 'in_progress', label: 'In progress' },
                        { key: 'watched', label: 'Watched' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => {
                          setWatchStatus(opt.key);
                          setPage(1);
                        }}
                        className={`px-2 py-1 text-[11px] font-medium cursor-pointer transition-colors ${
                          watchStatus === opt.key
                            ? 'bg-sky-600 text-white'
                            : 'text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200/70 dark:hover:bg-zinc-800'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="inline-flex items-center gap-1.5 cursor-pointer text-zinc-700 dark:text-zinc-300 select-none">
                  <input
                    type="checkbox"
                    checked={hasChaptersOnly}
                    onChange={(e) => {
                      setHasChaptersOnly(e.target.checked);
                      setPage(1);
                    }}
                    className="rounded border-zinc-300 dark:border-zinc-600 accent-sky-600"
                  />
                  With chapters
                </label>

                <label className="inline-flex items-center gap-1.5 cursor-pointer text-zinc-700 dark:text-zinc-300 select-none">
                  <input
                    type="checkbox"
                    checked={hasChatOnly}
                    onChange={(e) => {
                      setHasChatOnly(e.target.checked);
                      setPage(1);
                    }}
                    className="rounded border-zinc-300 dark:border-zinc-600 accent-sky-600"
                  />
                  With DGG chat
                </label>

                <div className="inline-flex items-center gap-1.5">
                  <span className="text-[11px] text-zinc-500">Sort:</span>
                  <select
                    value={sortBy}
                    onChange={(e) => {
                      setSortBy(e.target.value as SortOption);
                      setPage(1);
                    }}
                    className="bg-zinc-50 dark:bg-[#0b0c0e] border border-zinc-300 dark:border-zinc-700 rounded-md px-2 py-1 text-[11px] text-zinc-800 dark:text-zinc-200 cursor-pointer"
                  >
                    <option value="newest">Newest first</option>
                    <option value="oldest">Oldest first</option>
                    <option value="longest">Longest first</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Chapter Categories */}
            <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-zinc-200/80 dark:border-zinc-800/80">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mr-1">
                Chapters
              </span>
              {CATEGORY_CHIPS.map((chip) => {
                const active = categories.includes(chip.key);
                return (
                  <button
                    key={chip.key}
                    type="button"
                    onClick={() => toggleCategory(chip.key)}
                    className={`px-2 py-1 rounded-md border text-[11px] font-medium cursor-pointer transition-colors ${
                      active
                        ? 'bg-sky-600 border-sky-600 text-white'
                        : 'bg-zinc-50 hover:bg-zinc-100 dark:bg-zinc-900 dark:hover:bg-zinc-800 border-zinc-200 dark:border-zinc-700/80 text-zinc-700 dark:text-zinc-300'
                    }`}
                  >
                    {chip.label}
                  </button>
                );
              })}

              <div className="ml-auto flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowSyntaxModal(true)}
                  className="inline-flex items-center gap-1 text-[11px] text-sky-600 hover:text-sky-500 dark:text-sky-400 dark:hover:text-sky-300 cursor-pointer"
                >
                  <HelpCircle className="w-3 h-3" />
                  Query syntax guide
                </button>
                {activeFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="text-[11px] text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200 underline cursor-pointer"
                  >
                    Reset filters
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Active Filter Pills (shown when Filters panel is collapsed) */}
        {!showFilters && activeFilterCount > 0 && (
          <div className="mb-4 flex flex-wrap items-center gap-1.5 text-[11px]">
            {anyOfText.trim() && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-500/30 text-sky-700 dark:text-sky-300">
                OR: {anyOfText.trim()}
                <button type="button" onClick={() => { setAnyOfText(''); setPage(1); }} className="hover:text-sky-900 dark:hover:text-white cursor-pointer" aria-label="Remove OR filter">
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}
            {excludeText.trim() && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-500/15 border border-red-500/30 text-red-700 dark:text-red-300">
                Exclude: {excludeText.trim()}
                <button type="button" onClick={() => { setExcludeText(''); setPage(1); }} className="hover:text-red-900 dark:hover:text-white cursor-pointer" aria-label="Remove exclude filter">
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}
            {searchScope !== 'all' && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-200/80 dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200">
                In: {searchScope === 'title' ? 'Titles' : 'Chapters'}
                <button type="button" onClick={() => { setSearchScope('all'); setPage(1); }} className="hover:text-zinc-900 dark:hover:text-white cursor-pointer" aria-label="Remove scope filter">
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}
            {(dateFrom || dateTo) && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-200/80 dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 font-mono">
                {dateFrom || '…'} → {dateTo || '…'}
                <button type="button" onClick={() => { setDateFrom(''); setDateTo(''); setPage(1); }} className="hover:text-zinc-900 dark:hover:text-white cursor-pointer" aria-label="Remove date filter">
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}
            {categories.map((cat) => {
              const label = CATEGORY_CHIPS.find((c) => c.key === cat)?.label ?? cat;
              return (
                <span key={cat} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-500/30 text-sky-700 dark:text-sky-300">
                  {label}
                  <button type="button" onClick={() => toggleCategory(cat)} className="hover:text-sky-900 dark:hover:text-white cursor-pointer" aria-label={`Remove ${label} filter`}>
                    <X className="w-3 h-3" />
                  </button>
                </span>
              );
            })}
            {hasChaptersOnly && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-200/80 dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200">
                With chapters
                <button type="button" onClick={() => { setHasChaptersOnly(false); setPage(1); }} className="hover:text-zinc-900 dark:hover:text-white cursor-pointer" aria-label="Remove chapters filter">
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}
            {hasChatOnly && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300">
                With DGG chat
                <button type="button" onClick={() => { setHasChatOnly(false); setPage(1); }} className="hover:text-emerald-900 dark:hover:text-white cursor-pointer" aria-label="Remove DGG chat filter">
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}
            {watchStatus !== 'all' && (
              <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border ${
                watchStatus === 'watched'
                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                  : watchStatus === 'in_progress'
                    ? 'bg-amber-500/15 border-amber-500/30 text-amber-700 dark:text-amber-300'
                    : 'bg-sky-500/15 border-sky-500/30 text-sky-700 dark:text-sky-300'
              }`}>
                {watchStatus === 'watched' ? 'Watched' : watchStatus === 'in_progress' ? 'In progress' : 'Unwatched'}
                <button type="button" onClick={() => { setWatchStatus('all'); setPage(1); }} className="hover:text-zinc-900 dark:hover:text-white cursor-pointer" aria-label="Remove watch status filter">
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}
            {sortBy !== 'newest' && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-200/80 dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200">
                Sort: {sortBy === 'oldest' ? 'Oldest' : 'Longest'}
                <button type="button" onClick={() => { setSortBy('newest'); setPage(1); }} className="hover:text-zinc-900 dark:hover:text-white cursor-pointer" aria-label="Reset sort">
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}
            <button
              type="button"
              onClick={resetFilters}
              className="text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200 underline ml-1 cursor-pointer"
            >
              Clear all
            </button>
          </div>
        )}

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
          {renderPagination('flex flex-wrap items-center gap-1.5 text-xs')}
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
            {items.map((vod, idx) => {
              const watched = isVodWatched(vod);
              const inProgress = !watched && vod.watchedSec > 0;
              return (
              <div
                key={vod.id}
                className={`group rounded-xl bg-white dark:bg-[#14161b] border shadow-sm dark:shadow-none overflow-hidden flex flex-col transition-colors ${
                  vod.isLive
                    ? 'border-red-500/60 dark:border-red-500/50 hover:border-red-500 dark:hover:border-red-400'
                    : 'border-zinc-200 dark:border-zinc-800/80 hover:border-zinc-300 dark:hover:border-zinc-700'
                }`}
              >
                <VODCardThumbnail vod={vod} index={idx} watched={watched} />

                <div className="p-3.5 flex-1 flex flex-col">
                  <Link
                    to={buildVodPath(vod)}
                    data-tv-focusable
                    data-tv-card
                    data-tv-autofocus={idx === 0 ? '' : undefined}
                    className="font-semibold text-sm text-zinc-900 dark:text-zinc-100 group-hover:text-sky-600 dark:group-hover:text-sky-400 line-clamp-2 mb-1.5 transition-colors"
                  >
                    <HighlightText text={vod.title} terms={highlightTerms} />
                  </Link>
                  <div className="flex items-center gap-3 text-[11px] text-zinc-500 dark:text-zinc-400 mt-auto">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" /> {vod.date || 'Unknown date'}
                    </span>
                    {vod.chapterCount > 0 && (() => {
                      const cardIncompleteLwod = getVodIncompleteLwod(vod);
                      return (
                        <button
                          type="button"
                          onClick={() => setPreviewVod(vod)}
                          title="Preview chapters"
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 -mx-1 rounded hover:bg-sky-500/15 text-zinc-600 dark:text-zinc-400 hover:text-sky-600 dark:hover:text-sky-400 transition-colors cursor-pointer"
                        >
                          <ListVideo className="w-3 h-3" /> {vod.chapterCount} chapters
                          {cardIncompleteLwod && (
                            <span
                              className="inline-flex text-zinc-400 dark:text-zinc-500"
                              title={
                                vod.isLive
                                  ? 'LWOD in progress — chapters auto-refresh every 5 min'
                                  : `LWOD chapters currently end at ${formatHMS(cardIncompleteLwod.coveredUntilSec)}`
                              }
                            >
                              <Clock className="w-3 h-3" />
                            </span>
                          )}
                        </button>
                      );
                    })()}
                    <div className="ml-auto flex items-center gap-1.5">
                      {user?.isAdmin && vod.viewCount !== undefined && (
                        <span className="inline-flex items-center gap-1 font-mono text-zinc-500 dark:text-zinc-400 mr-0.5" title="All-time VOD views (admin only)">
                          <Eye className="w-3 h-3" /> {vod.viewCount.toLocaleString()}
                        </span>
                      )}
                      {inProgress && (
                        <button
                          type="button"
                          onClick={() => handleClearProgress(vod)}
                          title={`Clear watch progress (${formatHMS(vod.watchedSec)})`}
                          aria-label="Clear watch progress"
                          className="p-0.5 rounded text-zinc-400 hover:text-zinc-700 dark:text-zinc-500 dark:hover:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition-all cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {!vod.isLive && (
                        <button
                          type="button"
                          onClick={() => handleToggleWatched(vod)}
                          title={watched ? 'Watched — click to mark as unwatched (clears progress)' : 'Mark as watched'}
                          aria-label={watched ? 'Mark as unwatched (clears progress)' : 'Mark as watched'}
                          aria-pressed={watched}
                          className={`p-0.5 rounded transition-all cursor-pointer ${
                            watched
                              ? 'text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 hover:bg-emerald-500/15'
                              : 'text-zinc-400 hover:text-emerald-600 dark:text-zinc-500 dark:hover:text-emerald-400 hover:bg-emerald-500/15 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100'
                          }`}
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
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
                        <div key={ch.id} className="relative group/ch">
                          <button
                            onClick={() => navigate(`${buildVodPath(vod, Boolean(vod.linkedKick))}?t=${ch.startSec}`)}
                            title={ch.topic}
                            className="w-full text-left flex items-center gap-1.5 text-[11px] hover:bg-zinc-100 dark:hover:bg-zinc-800/70 rounded px-1.5 py-1 cursor-pointer"
                          >
                            <span className="font-mono text-sky-600 dark:text-sky-400 shrink-0">{formatHMS(ch.startSec)}</span>
                            {ch.subject && (
                              <span className={`px-1 rounded border text-[10px] shrink-0 ${subjectColor(ch.subject)}`}>
                                {ch.subject}
                              </span>
                            )}
                            <span className="text-zinc-700 dark:text-zinc-300 truncate">
                              <HighlightText text={ch.topic} terms={highlightTerms} />
                            </span>
                          </button>
                          <div className="pointer-events-none hidden group-hover/ch:block absolute left-0 right-0 bottom-full mb-1 z-30 rounded-lg bg-zinc-900/95 dark:bg-[#0d0f14]/95 border border-zinc-700/90 px-2.5 py-2 shadow-xl text-[11px] leading-snug text-zinc-100 whitespace-normal break-words">
                            <div className="flex items-center gap-1.5 mb-0.5">
                              <span className="font-mono text-sky-400">{formatHMS(ch.startSec)}</span>
                              {ch.subject && (
                                <span className={`px-1 rounded border text-[10px] ${subjectColor(ch.subject)}`}>
                                  {ch.subject}
                                </span>
                              )}
                            </div>
                            <HighlightText text={ch.topic} terms={highlightTerms} />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              );
            })}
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
          <span aria-hidden="true" className="text-zinc-400 dark:text-zinc-600">·</span>
          <button
            type="button"
            onClick={openTvAppModal}
            className="inline-flex items-center gap-1 hover:text-zinc-900 dark:hover:text-zinc-200 transition-colors cursor-pointer"
          >
            <Tv className="w-3 h-3" />
            Android TV App
          </button>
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
        {showStatsModal && <AdminStatsModal onClose={() => setShowStatsModal(false)} />}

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

function VODCardThumbnail({ vod, index, watched }: { vod: VODListItem; index: number; watched: boolean }) {
  const [hovered, setHovered] = useState<'youtube' | 'kick' | null>(null);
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
        {vod.thumbnailUrl ? (
          <img
            src={vod.thumbnailUrl}
            alt={`${vod.title} (YouTube)`}
            className="w-full h-full object-cover"
            loading={imgLoading}
            decoding="async"
            fetchPriority={imgFetchPriority}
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

function getVodIncompleteLwod(vod: VODListItem, chapters?: Chapter[]) {
  const list = chapters ?? (vod.lastChapter ? [vod.lastChapter] : []);
  if (list.length === 0) return null;
  const effectiveDurationSec =
    vod.durationSec ||
    vod.linkedKick?.durationSec ||
    (vod.isLive && vod.chatStartMs ? Math.max(0, Math.floor((Date.now() - vod.chatStartMs) / 1000)) : 0);
  return detectIncompleteLwod(list, effectiveDurationSec, Boolean(vod.isLive));
}

function ChapterPreviewModal({
  vod,
  highlightTerms,
  onClose,
  onJump,
}: {
  vod: VODListItem;
  highlightTerms: string[];
  onClose: () => void;
  onJump: (startSec: number) => void;
}) {
  const [chapters, setChapters] = useState<Chapter[]>(() => chapterPreviewCache.get(vod.id) ?? []);
  const [loading, setLoading] = useState(() => !chapterPreviewCache.has(vod.id));
  const [error, setError] = useState<string | null>(null);
  const [filterText, setFilterText] = useState('');

  const panelRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // A wheel gesture can keep its original event target after the cursor moves.
    // Hit-test each delta so the current hover position selects the scroll area.
    const routeWheel = (event: WheelEvent) => {
      if (event.ctrlKey || !event.deltaY || !event.cancelable) return;
      const hovered = document.elementFromPoint(event.clientX, event.clientY);
      const list = listRef.current;
      const page = document.scrollingElement;
      if (!hovered || !list || !page) return;
      const inPreview = panelRef.current?.contains(hovered);
      if (inPreview && (!list.contains(hovered) || list.scrollHeight <= list.clientHeight)) {
        event.preventDefault();
        return;
      }
      const origin = event.target;
      if (!(origin instanceof Node)) return;
      if (inPreview ? list.contains(origin) : !panelRef.current?.contains(origin)) return;

      // Redirect only a gesture still targeting the previous scroll area.
      const target = inPreview ? list : page;
      event.preventDefault();
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? target.clientHeight
        : event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
      target.scrollBy({ top: event.deltaY * unit, behavior: 'instant' });
    };
    window.addEventListener('wheel', routeWheel, { passive: false, capture: true });
    return () => window.removeEventListener('wheel', routeWheel, true);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    const cached = chapterPreviewCache.get(vod.id);
    if (cached) {
      setChapters(cached);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .getVODChapters(vod.id)
      .then((res) => {
        if (cancelled) return;
        const list = res.chapters ?? [];
        if (chapterPreviewCache.size >= 100) {
          const oldestKey = chapterPreviewCache.keys().next().value;
          if (oldestKey !== undefined) chapterPreviewCache.delete(oldestKey);
        }
        chapterPreviewCache.set(vod.id, list);
        setChapters(list);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to load chapters');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [vod.id]);

  const trimmedFilter = filterText.trim().toLowerCase();
  const visibleChapters = trimmedFilter
    ? chapters.filter(
        (ch) =>
          ch.topic.toLowerCase().includes(trimmedFilter) ||
          ch.subject.toLowerCase().includes(trimmedFilter) ||
          formatHMS(ch.startSec).includes(trimmedFilter)
      )
    : chapters;

  const activeHighlightTerms = trimmedFilter
    ? [filterText.trim(), ...highlightTerms]
    : highlightTerms;

  const incompleteLwod = !loading && !error ? getVodIncompleteLwod(vod, chapters) : null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 dark:bg-black/75 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        className="w-full max-w-xl max-h-[82vh] flex flex-col rounded-xl bg-white dark:bg-[#14161b] border border-zinc-200 dark:border-zinc-800 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400 mb-0.5 flex-wrap">
              <ListVideo className="w-3.5 h-3.5 text-sky-500 shrink-0" />
              <span>{vod.date || 'Unknown date'}</span>
              {vod.durationSec > 0 && (
                <>
                  <span>·</span>
                  <span className="font-mono">{formatHMS(vod.durationSec)}</span>
                </>
              )}
              <span>·</span>
              <span>{chapters.length || vod.chapterCount} chapters</span>
              {incompleteLwod && (
                <span
                  className="inline-flex items-center text-zinc-400 dark:text-zinc-500"
                  title={
                    vod.isLive
                      ? 'LWOD in progress — chapters auto-refresh every 5 min'
                      : `LWOD chapters currently end at ${formatHMS(incompleteLwod.coveredUntilSec)}`
                  }
                >
                  <Clock className="w-3 h-3" />
                </span>
              )}
            </div>
            <Link
              to={buildVodPath(vod)}
              onClick={onClose}
              className="font-semibold text-sm text-zinc-900 dark:text-white hover:text-sky-600 dark:hover:text-sky-400 line-clamp-2"
            >
              {vod.title}
            </Link>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer shrink-0"
            aria-label="Close chapter preview"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Quick filter when there are many chapters */}
        {chapters.length > 6 && (
          <div className="px-4 py-2 border-b border-zinc-200 dark:border-zinc-800/80 shrink-0">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder="Filter chapters..."
                className="w-full bg-zinc-50 dark:bg-[#0b0c0e] border border-zinc-300 dark:border-zinc-700/80 rounded-md pl-8 pr-7 py-1.5 text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-sky-500"
              />
              {filterText && (
                <button
                  type="button"
                  onClick={() => setFilterText('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
                  aria-label="Clear filter"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Chapter list */}
        <div ref={listRef} className="flex-1 overflow-y-auto overscroll-y-contain divide-y divide-zinc-200/70 dark:divide-zinc-800/70">
          {loading ? (
            <div className="divide-y divide-zinc-200/70 dark:divide-zinc-800/70" aria-busy="true" aria-label="Loading chapters">
              {Array.from({ length: Math.min(8, Math.max(4, vod.chapterCount || 6)) }).map((_, idx) => (
                <div key={idx} className="px-4 py-2.5 flex items-start gap-2.5">
                  <div className="h-3.5 w-12 rounded skeleton-shimmer shrink-0 mt-0.5" />
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="flex items-center gap-1.5">
                      <div className="h-3.5 w-14 rounded skeleton-shimmer" />
                      <div className="h-3 w-10 rounded skeleton-shimmer" />
                    </div>
                    <div
                      className={`h-3.5 rounded skeleton-shimmer ${
                        idx % 3 === 0 ? 'w-5/6' : idx % 3 === 1 ? 'w-3/4' : 'w-2/3'
                      }`}
                    />
                  </div>
                </div>
              ))}
            </div>
          ) : error ? (
            <div className="py-8 text-center text-xs text-red-500">{error}</div>
          ) : visibleChapters.length === 0 ? (
            <div className="py-8 text-center text-xs text-zinc-500">
              {trimmedFilter ? 'No chapters match your filter.' : 'No chapters available.'}
            </div>
          ) : (
            <>
              {visibleChapters.map((ch) => (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => onJump(ch.startSec)}
                  className="w-full text-left px-4 py-2.5 hover:bg-zinc-50 dark:hover:bg-zinc-800/60 transition-colors flex items-start gap-2.5 cursor-pointer group/row"
                >
                  <span className="font-mono text-xs text-sky-600 dark:text-sky-400 shrink-0 pt-0.5 w-14">
                    {formatHMS(ch.startSec)}
                  </span>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {ch.subject && (
                        <span className={`px-1.5 py-0.25 rounded border text-[10px] shrink-0 ${subjectColor(ch.subject)}`}>
                          {ch.subject}
                        </span>
                      )}
                      {ch.lengthLabel && (
                        <span className="text-[10px] font-mono text-zinc-400 dark:text-zinc-500">
                          {ch.lengthLabel}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-zinc-800 dark:text-zinc-200 group-hover/row:text-zinc-950 dark:group-hover/row:text-white leading-snug break-words">
                      <HighlightText text={ch.topic || ch.subject || 'Untitled chapter'} terms={activeHighlightTerms} />
                    </div>
                  </div>
                  <Play className="w-3.5 h-3.5 text-zinc-400 opacity-0 group-hover/row:opacity-100 group-hover/row:text-sky-500 transition-opacity shrink-0 mt-1" />
                </button>
              ))}
              {incompleteLwod && !trimmedFilter && (
                <div className="px-4 py-2.5 flex items-start gap-2.5 bg-zinc-100/60 dark:bg-zinc-900/40 text-zinc-500 dark:text-zinc-400">
                  <span className="font-mono text-xs text-zinc-400 dark:text-zinc-500 shrink-0 pt-0.5 w-14">
                    {formatHMS(incompleteLwod.coveredUntilSec)}
                  </span>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="inline-flex items-center gap-1 px-1.5 py-0 rounded border border-dashed border-zinc-300 dark:border-zinc-700 text-[10px] font-medium text-zinc-500 dark:text-zinc-400">
                        <Clock className="w-2.5 h-2.5" />
                        {vod.isLive ? 'In progress' : 'Unlogged'}
                      </span>
                      {incompleteLwod.missingSec > 0 && (
                        <span className="text-[10px] font-mono text-zinc-400 dark:text-zinc-500">
                          {formatApproxDuration(incompleteLwod.missingSec)}
                        </span>
                      )}
                    </div>
                    <p className="text-xs leading-snug italic text-zinc-500 dark:text-zinc-400">
                      {vod.isLive
                        ? 'LWOD in progress — chapters auto-refresh every 5 min.'
                        : 'Remaining portion of this VOD has not been logged on LWOD yet.'}
                      {vod.sheetUrl && (
                        <a
                          href={vod.sheetUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="not-italic inline-flex items-center gap-0.5 ml-1.5 underline underline-offset-2 text-zinc-600 hover:text-zinc-900 dark:text-zinc-300 dark:hover:text-white"
                        >
                          LWOD sheet
                          <ExternalLink className="w-2.5 h-2.5" />
                        </a>
                      )}
                    </p>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
