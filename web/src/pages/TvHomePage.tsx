import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bug,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  Home,
  ListVideo,
  Loader2,
  LogIn,
  LogOut,
  Play,
  Radio,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Tv,
  User as UserIcon,
  X,
} from 'lucide-react';
import { api, type Chapter, type VODListItem, type WatchStatusFilter } from '../api/client';
import { KickLogo, OmniVodsLogo, YouTubeLogo } from '../components/BrandLogos';
import { TvLoginModal } from '../components/tv/TvLoginModal';
import { useAuth } from '../context/AuthContext';
import { useTvKeyHandler, type TvUpdateInfo } from '../context/TvModeContext';
import { buildCustomVodPath, buildVodPath } from '../lib/customVodUrl';
import { formatHMS } from '../lib/format';
import { isVodWatched, progressPercent, runtimeSec, withCheckpoint } from '../lib/libraryProgress';
import { clearCheckpoint } from '../lib/playbackCheckpoint';
import { localStore } from '../lib/localStore';
import { generateQrMatrix, qrToSvgPath } from '../lib/qrSvg';

const GRID_COLS = 3;
const PAGE_SIZE = 12;
const TV_BUG_REPORT_URL = 'https://github.com/Qwal-1/OmniVODs-TV/issues/new/choose';

type RailTab = 'library' | 'live' | 'search' | 'filters' | 'custom_vod' | 'account' | 'update' | 'bug';
type FocusZone = 'rail' | 'search_bar' | 'grid' | 'pagination' | 'filters' | 'custom_vod' | 'account';

const BASE_RAIL_ITEMS: { id: RailTab; label: string }[] = [
  { id: 'library', label: 'Library' },
  { id: 'live', label: 'Live DGG' },
  { id: 'search', label: 'Search' },
  { id: 'filters', label: 'Filters' },
  { id: 'custom_vod', label: 'Custom VOD' },
  { id: 'account', label: 'Sign in' },
  { id: 'bug', label: 'Report Bug' },
];

const CATEGORY_OPTIONS = [
  { key: '', label: 'All Categories' },
  { key: 'debate', label: 'Debate' },
  { key: 'talking', label: 'Talking' },
  { key: 'research', label: 'Research' },
  { key: 'watching', label: 'Watching' },
  { key: 'gaming', label: 'Gaming' },
  { key: 'events', label: 'Events' },
  { key: 'callins', label: 'Call-ins' },
  { key: 'drama', label: 'Drama' },
];

const YEAR_OPTIONS = [
  { key: '', label: 'All Years', from: '', to: '' },
  { key: '2026', label: '2026', from: '2026-01-01', to: '2026-12-31' },
  { key: '2025', label: '2025', from: '2025-01-01', to: '2025-12-31' },
  { key: '2024', label: '2024', from: '2024-01-01', to: '2024-12-31' },
  { key: '2023', label: '2023', from: '2023-01-01', to: '2023-12-31' },
  { key: 'older', label: '2020–2022', from: '2020-01-01', to: '2022-12-31' },
];

const WATCH_OPTIONS: { key: WatchStatusFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'unwatched', label: 'Unwatched' },
  { key: 'in_progress', label: 'In Progress' },
  { key: 'watched', label: 'Watched' },
];

const SORT_OPTIONS: { key: 'newest' | 'oldest' | 'longest'; label: string }[] = [
  { key: 'newest', label: 'Newest' },
  { key: 'oldest', label: 'Oldest' },
  { key: 'longest', label: 'Longest' },
];

export function TvHomePage() {
  const navigate = useNavigate();
  const { user, loading: authLoading, logout, authRevision, progressVersion } = useAuth();

  const [activeTab, setActiveTab] = useState<RailTab>('library');
  const [zone, setZone] = useState<FocusZone>('grid');
  const [railIdx, setRailIdx] = useState(0);
  const [gridIdx, setGridIdx] = useState(0);
  const [pageBtnIdx, setPageBtnIdx] = useState(1); // 0 = Prev, 1 = Next
  const [searchBarIdx, setSearchBarIdx] = useState(0); // 0 = input, 1 = search btn, 2 = clear btn
  const [filterRow, setFilterRow] = useState(0);
  const [filterCol, setFilterCol] = useState(0);
  const [accountBtnIdx, setAccountBtnIdx] = useState(0);
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [bugModalOpen, setBugModalOpen] = useState(false);
  const bugQr = useMemo(() => qrToSvgPath(generateQrMatrix(TV_BUG_REPORT_URL), 2), []);

  // In-app updater state (Android TV native bridge)
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<TvUpdateInfo | null>(null);
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<number | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);

  const railItems = useMemo(
    () =>
      updateInfo?.available
        ? [{ id: 'update' as RailTab, label: 'Update App' }, ...BASE_RAIL_ITEMS]
        : BASE_RAIL_ITEMS,
    [updateInfo?.available]
  );

  const focusRailTab = useCallback(
    (tabId: RailTab) => {
      const idx = railItems.findIndex((item) => item.id === tabId);
      setRailIdx(idx >= 0 ? idx : 0);
      setZone('rail');
    },
    [railItems]
  );

  useEffect(() => {
    setRailIdx((i) => Math.min(i, Math.max(0, railItems.length - 1)));
  }, [railItems.length]);

  useEffect(() => {
    window.__omnivodsTvUpdate = (info) => {
      setUpdateInfo(info);
      setUpdateChecking(false);
      if (info.error) setUpdateError(info.error);
      else setUpdateError(null);
    };
    window.__omnivodsTvUpdateProgress = (pct) => {
      setUpdateProgress(pct);
      setUpdateError(null);
      if (pct >= 100) {
        window.setTimeout(() => {
          setUpdateProgress((cur) => (cur !== null && cur >= 100 ? null : cur));
        }, 4000);
      }
    };
    window.__omnivodsTvUpdateError = (msg) => {
      setUpdateProgress(null);
      setUpdateError(msg);
    };
    if (window.OmniVodsTV?.checkForUpdate) {
      window.OmniVodsTV.checkForUpdate();
    }
    return () => {
      delete window.__omnivodsTvUpdate;
      delete window.__omnivodsTvUpdateProgress;
      delete window.__omnivodsTvUpdateError;
    };
  }, []);

  const triggerUpdateCheck = useCallback(() => {
    if (!window.OmniVodsTV?.checkForUpdate) {
      setUpdateError('In-app updates require OmniVODs TV v0.0.2 or newer.');
      return;
    }
    setUpdateChecking(true);
    setUpdateError(null);
    setUpdateProgress(null);
    window.OmniVodsTV.checkForUpdate();
  }, []);

  const triggerInstallUpdate = useCallback(() => {
    if (!updateInfo?.downloadUrl || !window.OmniVodsTV?.installUpdate) return;
    setUpdateError(null);
    setUpdateProgress(0);
    window.OmniVodsTV.installUpdate(updateInfo.downloadUrl);
  }, [updateInfo]);

  // Custom VOD tab state
  const [customVodUrl, setCustomVodUrl] = useState('');
  const [customVodStartText, setCustomVodStartText] = useState('');
  const [customVodFocusIdx, setCustomVodFocusIdx] = useState(0); // 0 = url, 1 = start datetime, 2 = Watch, 3 = Clear
  const [customVodLoading, setCustomVodLoading] = useState(false);
  const [customVodError, setCustomVodError] = useState<string | null>(null);
  const customVodInputRef = useRef<HTMLInputElement | null>(null);
  const customVodStartRef = useRef<HTMLInputElement | null>(null);

  // Long-press / Menu VOD context menu state
  const [contextVod, setContextVod] = useState<VODListItem | null>(null);
  const [contextIdx, setContextIdx] = useState(0);
  const [contextChapters, setContextChapters] = useState<Chapter[] | null>(null);
  const [contextChaptersLoading, setContextChaptersLoading] = useState(false);
  const [contextChapterIdx, setContextChapterIdx] = useState(0);
  const contextChapterRefs = useRef<(HTMLButtonElement | null)[]>([]);

  // Query & filter state
  const [queryInput, setQueryInput] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [category, setCategory] = useState('');
  const [yearKey, setYearKey] = useState('');
  const [watchStatus, setWatchStatus] = useState<WatchStatusFilter>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'longest'>('newest');
  const [page, setPage] = useState(0);

  const [items, setItems] = useState<VODListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dggIsLive, setDggIsLive] = useState(false);

  useEffect(() => {
    void api
      .getDggLive()
      .then((res) => {
        const live = Object.values(res.streams ?? {}).some((s) => Boolean(s?.live));
        setDggIsLive(live);
      })
      .catch(() => undefined);
  }, []);

  const cardRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const railRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const navRef = useRef<HTMLElement | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  const [railScrollHint, setRailScrollHint] = useState<{ up: boolean; down: boolean }>({ up: false, down: false });

  const updateRailScrollHint = useCallback(() => {
    const el = navRef.current;
    if (!el) return;
    // Use a 12px threshold so the nav's py-1.5 padding (~7px at 18px root font) and
    // focus ring slack don't falsely show arrows when already at the first/last item.
    const up = el.scrollTop > 12;
    const down = el.scrollTop + el.clientHeight < el.scrollHeight - 12;
    setRailScrollHint((prev) => (prev.up === up && prev.down === down ? prev : { up, down }));
  }, []);

  useEffect(() => {
    updateRailScrollHint();
    window.addEventListener('resize', updateRailScrollHint);
    return () => window.removeEventListener('resize', updateRailScrollHint);
  }, [updateRailScrollHint, railItems.length]);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const activeFilterCount =
    (category ? 1 : 0) + (yearKey ? 1 : 0) + (watchStatus !== 'all' ? 1 : 0) + (sortBy !== 'newest' ? 1 : 0);

  const fetchVods = useCallback(async (signal: AbortSignal, background = false) => {
    if (!background) setLoading(true);
    try {
      const yearObj = YEAR_OPTIONS.find((y) => y.key === yearKey);
      const params = {
        q: appliedQuery.trim() || undefined,
        categories: category ? [category] : undefined,
        from: yearObj?.from || undefined,
        to: yearObj?.to || undefined,
        watch: watchStatus !== 'all' ? watchStatus : undefined,
        sort: sortBy,
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
      };
      // Apply guest watch filters before pagination, as on the web library.
      const guestProgress = !user && params.watch
        ? Object.entries(localStore.getAllProgress()).map(([vodId, entry]) => ({
            vodId, watchedSec: entry.watchedSec, completed: Boolean(entry.completed),
          }))
        : [];
      const res = guestProgress.length
        ? await api.queryVODs({ ...params, guestProgress }, { signal })
        : await api.listVODs(params, { signal });
      if (signal.aborted) return;
      setError(null);
      setItems(user ? withCheckpoint(res.items, user.id) : localStore.applyGuestProgressToList(res.items));
      setTotal(res.total);
      setGridIdx(prev => background ? Math.max(0, Math.min(prev, res.items.length - 1)) : 0);
    } catch (err) {
      if (!signal.aborted && !background) setError(err instanceof Error ? err.message : 'Failed to load VODs');
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [appliedQuery, category, yearKey, watchStatus, sortBy, page, user]);

  useEffect(() => {
    if (authLoading) return;
    let controller = new AbortController();
    const refresh = () => {
      if (document.visibilityState !== 'visible') return;
      controller.abort();
      controller = new AbortController();
      void fetchVods(controller.signal, true);
    };
    void fetchVods(controller.signal);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      controller.abort();
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [fetchVods, authLoading, authRevision, progressVersion]);

  // Keep the focused VOD tile in view immediately on rapid D-pad navigation.
  useEffect(() => {
    if (zone !== 'grid') return;
    cardRefs.current[gridIdx]?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
  }, [zone, gridIdx]);

  // Keep the focused left-rail navigation item in view, snapping cleanly to the
  // top/bottom edge on the first/last item so padding doesn't leave scroll arrows stuck on.
  useEffect(() => {
    if (zone !== 'rail') return;
    const nav = navRef.current;
    if (nav && railIdx === 0) {
      nav.scrollTop = 0;
    } else if (nav && railIdx === railItems.length - 1) {
      nav.scrollTop = nav.scrollHeight;
    } else {
      railRefs.current[railIdx]?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
    }
    updateRailScrollHint();
    const raf = requestAnimationFrame(updateRailScrollHint);
    return () => cancelAnimationFrame(raf);
  }, [zone, railIdx, railItems.length, updateRailScrollHint]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const hasPrev = page > 0;
  const hasNext = page + 1 < totalPages;

  const filterRows = useMemo(
    () => [
      {
        title: 'Category',
        options: CATEGORY_OPTIONS.map((c) => ({
          label: c.label,
          active: category === c.key,
          onSelect: () => {
            setCategory(c.key);
            setPage(0);
          },
        })),
      },
      {
        title: 'Year',
        options: YEAR_OPTIONS.map((y) => ({
          label: y.label,
          active: yearKey === y.key,
          onSelect: () => {
            setYearKey(y.key);
            setPage(0);
          },
        })),
      },
      {
        title: 'Watch Status',
        options: WATCH_OPTIONS.map((w) => ({
          label: w.label,
          active: watchStatus === w.key,
          onSelect: () => {
            setWatchStatus(w.key);
            setPage(0);
          },
        })),
      },
      {
        title: 'Sort Order',
        options: SORT_OPTIONS.map((s) => ({
          label: s.label,
          active: sortBy === s.key,
          onSelect: () => {
            setSortBy(s.key);
            setPage(0);
          },
        })),
      },
      {
        title: 'Actions',
        options: [
          {
            label: 'View Results',
            active: false,
            onSelect: () => {
              setActiveTab('library');
              focusRailTab('library');
              setZone(items.length > 0 ? 'grid' : 'rail');
            },
          },
          {
            label: 'Clear All Filters',
            active: false,
            onSelect: () => {
              setCategory('');
              setYearKey('');
              setWatchStatus('all');
              setSortBy('newest');
              setAppliedQuery('');
              setQueryInput('');
              setPage(0);
            },
          },
        ],
      },
    ],
    [category, yearKey, watchStatus, sortBy, items.length]
  );

  const openVod = useCallback(
    (vod: VODListItem, preferKick?: boolean) => {
      // Default to Kick HLS on Android TV when available: native <video> + hls.js uses far less
      // RAM and CPU than a cross-origin YouTube iframe on 3 GB TV boxes.
      const useKick = preferKick ?? Boolean(vod.linkedKick);
      navigate(buildVodPath(vod, useKick));
    },
    [navigate]
  );

  const submitCustomVod = useCallback(async () => {
    const trimmed = customVodUrl.trim();
    if (!trimmed) {
      setCustomVodError('Enter a YouTube, Kick, Twitch, or Rumble VOD URL.');
      return;
    }
    let parsedStartMs: number | undefined;
    const rawStart = customVodStartText.trim();
    if (rawStart) {
      const normalized = rawStart.includes('T') ? rawStart : rawStart.replace(' ', 'T');
      const ms = Date.parse(normalized);
      if (Number.isNaN(ms)) {
        setCustomVodError('Invalid start date/time. Use format YYYY-MM-DD HH:MM (e.g. 2026-12-12 18:30).');
        return;
      }
      if (ms > Date.now() + 60_000) {
        setCustomVodError('Start time cannot be in the future.');
        return;
      }
      parsedStartMs = ms;
    }
    setCustomVodLoading(true);
    setCustomVodError(null);
    try {
      const vod = await api.resolveCustomVOD({ url: trimmed, startMs: parsedStartMs });
      navigate(buildCustomVodPath(vod, trimmed, parsedStartMs), { state: { resolvedCustomVod: vod } });
    } catch (err) {
      setCustomVodError(err instanceof Error ? err.message : 'Failed to resolve VOD URL');
    } finally {
      setCustomVodLoading(false);
    }
  }, [customVodUrl, customVodStartText, navigate]);

  const openContextMenu = useCallback((vod: VODListItem) => {
    setContextVod(vod);
    setContextIdx(0);
    setContextChapters(null);
    setContextChapterIdx(0);
  }, []);

  const closeContextMenu = useCallback(() => {
    setContextVod(null);
    setContextChapters(null);
  }, []);

  useEffect(() => {
    if (!contextChapters) return;
    contextChapterRefs.current[contextChapterIdx]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [contextChapters, contextChapterIdx]);

  const contextOptions = useMemo(() => {
    if (!contextVod) return [];
    const watched = isVodWatched(contextVod);
    const opts: { id: string; label: string; sublabel?: string; onSelect: () => void }[] = [];

    if (contextVod.source === 'kick' || contextVod.linkedKick) {
      opts.push({
        id: 'kick',
        label: 'Watch on Kick',
        sublabel: contextVod.linkedKick ? 'Default · smoother on TV' : undefined,
        onSelect: () => {
          closeContextMenu();
          openVod(contextVod, true);
        },
      });
    }
    if (contextVod.source === 'youtube') {
      opts.push({
        id: 'yt',
        label: 'Watch on YouTube',
        onSelect: () => {
          closeContextMenu();
          openVod(contextVod, false);
        },
      });
    }
    if (contextVod.source !== 'youtube' && contextVod.source !== 'kick') {
      opts.push({
        id: 'play',
        label: 'Watch VOD',
        onSelect: () => {
          closeContextMenu();
          openVod(contextVod, false);
        },
      });
    }
    if (contextVod.chapterCount > 0) {
      opts.push({
        id: 'chapters',
        label: `Chapters (${contextVod.chapterCount})`,
        sublabel: 'Jump to topic',
        onSelect: () => {
          setContextChaptersLoading(true);
          void api
            .getVODChapters(contextVod.id)
            .then((res) => {
              setContextChapters(res.chapters ?? []);
              setContextChapterIdx(0);
            })
            .catch(() => setContextChapters([]))
            .finally(() => setContextChaptersLoading(false));
        },
      });
    }
    if (watched || contextVod.watchedSec > 0) {
      opts.push({
        id: 'reset',
        label: 'Reset Watch Progress',
        onSelect: () => {
          const id = contextVod.id;
          if (user) {
            clearCheckpoint(user.id, id);
            void api.clearVODProgress(id);
          } else {
            localStore.clearVodProgress(id);
          }
          setItems((prev) =>
            prev.map((v) => (v.id === id ? { ...v, watchedSec: 0, completed: false } : v))
          );
          closeContextMenu();
        },
      });
    }
    if (!watched) {
      opts.push({
        id: 'watched',
        label: 'Mark as Watched',
        onSelect: () => {
          const id = contextVod.id;
          if (user) {
            clearCheckpoint(user.id, id);
            void api.setVODCompleted(id, true);
          } else {
            localStore.setCompleted(id, true);
          }
          setItems((prev) =>
            prev.map((v) => (v.id === id ? { ...v, completed: true } : v))
          );
          closeContextMenu();
        },
      });
    }
    return opts;
  }, [contextVod, user, closeContextMenu, openVod]);

  useTvKeyHandler(
    (action, isRepeat) => {
      if (loginModalOpen) return false;

      if (bugModalOpen) {
        if (action === 'back' || action === 'select' || action === 'menu') {
          setBugModalOpen(false);
          return true;
        }
        return true;
      }

      if (updateModalOpen) {
        if (action === 'back' || action === 'menu') {
          setUpdateModalOpen(false);
          return true;
        }
        if (action === 'select' && !isRepeat) {
          if (updateInfo?.available && updateInfo.downloadUrl && updateProgress === null) {
            triggerInstallUpdate();
          } else if (!updateChecking && updateProgress === null) {
            triggerUpdateCheck();
          }
          return true;
        }
        return true;
      }

      // 0) Long-press / Menu VOD Context Modal
      if (contextVod) {
        if (contextChapters !== null) {
          if (action === 'up') {
            setContextChapterIdx((i) => Math.max(0, i - 1));
            return true;
          }
          if (action === 'down') {
            setContextChapterIdx((i) => Math.min(Math.max(0, contextChapters.length - 1), i + 1));
            return true;
          }
          if (action === 'select') {
            const ch = contextChapters[contextChapterIdx];
            if (ch) {
              const targetPath = `${buildVodPath(contextVod, Boolean(contextVod.linkedKick))}?t=${ch.startSec}`;
              closeContextMenu();
              navigate(targetPath);
            }
            return true;
          }
          if (action === 'back' || action === 'left') {
            setContextChapters(null);
            return true;
          }
          return true;
        }

        if (action === 'up') {
          setContextIdx((i) => Math.max(0, i - 1));
          return true;
        }
        if (action === 'down') {
          setContextIdx((i) => Math.min(Math.max(0, contextOptions.length - 1), i + 1));
          return true;
        }
        if (action === 'select' && !isRepeat) {
          contextOptions[contextIdx]?.onSelect();
          return true;
        }
        if (action === 'back' || action === 'menu') {
          closeContextMenu();
          return true;
        }
        return true;
      }

      // 1) Left Rail Navigation
      if (zone === 'rail') {
        if (action === 'up') {
          setRailIdx((i) => Math.max(0, i - 1));
          return true;
        }
        if (action === 'down') {
          setRailIdx((i) => Math.min(railItems.length - 1, i + 1));
          return true;
        }
        if (action === 'select' || action === 'right') {
          const tab = railItems[railIdx]?.id ?? 'library';
          if (tab === 'live') {
            navigate('/live');
            return true;
          }
          if (tab === 'update') {
            setUpdateModalOpen(true);
            if (!updateInfo) triggerUpdateCheck();
            return true;
          }
          if (tab === 'bug') {
            setBugModalOpen(true);
            return true;
          }
          setActiveTab(tab);
          if (tab === 'library') {
            if (action === 'select') {
              setPage(0);
              setGridIdx(0);
              mainRef.current?.scrollTo({ top: 0, behavior: 'auto' });
            }
            if (items.length > 0) setZone('grid');
          } else if (tab === 'search') {
            setSearchBarIdx(0);
            setZone('search_bar');
          } else if (tab === 'filters') {
            setFilterRow(0);
            setFilterCol(0);
            setZone('filters');
          } else if (tab === 'custom_vod') {
            setCustomVodFocusIdx(0);
            setZone('custom_vod');
          } else if (tab === 'account') {
            setAccountBtnIdx(0);
            setZone('account');
          }
          return true;
        }
        if (action === 'back') {
          window.OmniVodsTV?.exitApp?.();
          return true;
        }
        return true;
      }

      // 2) Search Bar Row
      if (zone === 'search_bar') {
        if (action === 'left') {
          if (searchBarIdx === 0) {
            focusRailTab('search');
          } else {
            setSearchBarIdx((i) => i - 1);
          }
          return true;
        }
        if (action === 'right') {
          setSearchBarIdx((i) => Math.min(2, i + 1));
          return true;
        }
        if (action === 'down') {
          if (items.length > 0) {
            setGridIdx(0);
            setZone('grid');
          }
          return true;
        }
        if (action === 'select') {
          if (searchBarIdx === 0) {
            searchInputRef.current?.focus();
          } else if (searchBarIdx === 1) {
            setAppliedQuery(queryInput);
            setPage(0);
          } else {
            setQueryInput('');
            setAppliedQuery('');
            setPage(0);
          }
          return true;
        }
        if (action === 'back') {
          focusRailTab('search');
          return true;
        }
        return true;
      }

      // 3) Deterministic 3-Column VOD Grid
      if (zone === 'grid') {
        if (items.length === 0) {
          setZone('rail');
          return true;
        }
        const col = gridIdx % GRID_COLS;
        if (action === 'right') {
          if (gridIdx + 1 < items.length) setGridIdx(gridIdx + 1);
          return true;
        }
        if (action === 'left') {
          if (col === 0) {
            focusRailTab(activeTab === 'search' ? 'search' : 'library');
          } else {
            setGridIdx(gridIdx - 1);
          }
          return true;
        }
        if (action === 'up') {
          if (gridIdx - GRID_COLS >= 0) {
            setGridIdx(gridIdx - GRID_COLS);
          } else if (activeTab === 'search') {
            setZone('search_bar');
          }
          return true;
        }
        if (action === 'down') {
          if (gridIdx + GRID_COLS < items.length) {
            setGridIdx(gridIdx + GRID_COLS);
          } else if (hasPrev || hasNext) {
            setPageBtnIdx(hasNext ? 1 : 0);
            setZone('pagination');
          }
          return true;
        }
        if (action === 'select') {
          const vod = items[gridIdx];
          if (vod) openVod(vod);
          return true;
        }
        if (action === 'long_select' || action === 'menu') {
          const vod = items[gridIdx];
          if (vod) openContextMenu(vod);
          return true;
        }
        if (action === 'back') {
          focusRailTab(activeTab === 'search' ? 'search' : 'library');
          return true;
        }
        return true;
      }

      // 4) Pagination Bar
      if (zone === 'pagination') {
        if (action === 'up') {
          setZone('grid');
          return true;
        }
        if (action === 'left') {
          if (pageBtnIdx === 1 && hasPrev) {
            setPageBtnIdx(0);
          } else {
            setZone('rail');
          }
          return true;
        }
        if (action === 'right') {
          if (pageBtnIdx === 0 && hasNext) setPageBtnIdx(1);
          return true;
        }
        if (action === 'select') {
          if (pageBtnIdx === 0 && hasPrev) {
            setPage((p) => Math.max(0, p - 1));
            setZone('grid');
          } else if (pageBtnIdx === 1 && hasNext) {
            setPage((p) => p + 1);
            setZone('grid');
          }
          return true;
        }
        if (action === 'back') {
          setZone('rail');
          return true;
        }
        return true;
      }

      // 5) Filters Screen (deterministic row x col)
      if (zone === 'filters') {
        const curRow = filterRows[filterRow];
        if (action === 'up') {
          const nextRow = Math.max(0, filterRow - 1);
          setFilterRow(nextRow);
          setFilterCol((c) => Math.min(c, filterRows[nextRow].options.length - 1));
          return true;
        }
        if (action === 'down') {
          const nextRow = Math.min(filterRows.length - 1, filterRow + 1);
          setFilterRow(nextRow);
          setFilterCol((c) => Math.min(c, filterRows[nextRow].options.length - 1));
          return true;
        }
        if (action === 'left') {
          if (filterCol === 0) {
            focusRailTab('filters');
          } else {
            setFilterCol((c) => c - 1);
          }
          return true;
        }
        if (action === 'right') {
          setFilterCol((c) => Math.min(curRow.options.length - 1, c + 1));
          return true;
        }
        if (action === 'select') {
          curRow.options[filterCol]?.onSelect();
          return true;
        }
        if (action === 'back') {
          focusRailTab('filters');
          return true;
        }
        return true;
      }

      // 5b) Custom VOD Screen (0 = URL, 1 = Start Date/Time, 2 = Watch, 3 = Clear)
      if (zone === 'custom_vod') {
        if (action === 'left') {
          if (customVodFocusIdx === 3) {
            setCustomVodFocusIdx(2);
          } else {
            focusRailTab('custom_vod');
          }
          return true;
        }
        if (action === 'right') {
          if (customVodFocusIdx === 2) setCustomVodFocusIdx(3);
          return true;
        }
        if (action === 'up') {
          if (customVodFocusIdx === 2 || customVodFocusIdx === 3) setCustomVodFocusIdx(1);
          else if (customVodFocusIdx === 1) setCustomVodFocusIdx(0);
          return true;
        }
        if (action === 'down') {
          if (customVodFocusIdx === 0) setCustomVodFocusIdx(1);
          else if (customVodFocusIdx === 1) setCustomVodFocusIdx(2);
          return true;
        }
        if (action === 'select') {
          if (customVodFocusIdx === 0) {
            customVodInputRef.current?.focus();
          } else if (customVodFocusIdx === 1) {
            customVodStartRef.current?.focus();
          } else if (customVodFocusIdx === 2) {
            void submitCustomVod();
          } else {
            setCustomVodUrl('');
            setCustomVodStartText('');
            setCustomVodError(null);
          }
          return true;
        }
        if (action === 'back') {
          focusRailTab('custom_vod');
          return true;
        }
        return true;
      }

      // 6) Account Screen
      if (zone === 'account') {
        if (action === 'left' || action === 'back') {
          focusRailTab('account');
          return true;
        }
        if (action === 'select') {
          if (user) {
            void logout();
          } else {
            setLoginModalOpen(true);
          }
          return true;
        }
        return true;
      }

      return false;
    },
    !loginModalOpen
  );

  const renderRailIcon = (id: RailTab) => {
    switch (id) {
      case 'library': return <Home className="w-5 h-5 shrink-0" />;
      case 'live': return <Radio className={`w-5 h-5 shrink-0 ${dggIsLive ? 'text-red-400' : ''}`} />;
      case 'search': return <Search className="w-5 h-5 shrink-0" />;
      case 'filters': return <SlidersHorizontal className="w-5 h-5 shrink-0" />;
      case 'custom_vod': return <Tv className="w-5 h-5 shrink-0" />;
      case 'account': return user ? <UserIcon className="w-5 h-5 shrink-0" /> : <LogIn className="w-5 h-5 shrink-0" />;
      case 'update': return <Download className={`w-5 h-5 shrink-0 ${updateInfo?.available ? 'text-emerald-400' : ''}`} />;
      case 'bug': return <Bug className="w-5 h-5 shrink-0 text-amber-400" />;
    }
  };

  return (
    <div className="h-dvh w-screen bg-[#0b0c0e] text-zinc-100 flex overflow-hidden">
      {/* Left Navigation Rail (YouTube TV / SmartTube style) */}
      <aside className="w-60 shrink-0 bg-[#101217] border-r border-zinc-800/90 flex flex-col p-5 min-h-0">
        <div className="flex items-center gap-3 px-2 mb-5 shrink-0">
          <OmniVodsLogo className="w-8 h-8 shrink-0" />
          <span className="text-xl font-bold tracking-tight">
            Omni<span className="text-sky-400">VODs</span>
          </span>
        </div>

        <div className="relative flex-1 min-h-0 flex flex-col">
          {railScrollHint.up && (
            <div className="pointer-events-none absolute top-0 inset-x-0 z-10 h-6 bg-gradient-to-b from-[#101217] via-[#101217]/85 to-transparent flex items-start justify-center">
              <ChevronUp className="w-4 h-4 text-sky-400/90" />
            </div>
          )}
          <nav
            ref={navRef}
            onScroll={updateRailScrollHint}
            className="space-y-1.5 flex-1 min-h-0 overflow-y-auto px-1.5 py-1.5"
          >
            {railItems.map((item, idx) => {
            const focused = zone === 'rail' && railIdx === idx;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                ref={(el) => {
                  railRefs.current[idx] = el;
                }}
                type="button"
                onClick={() => {
                  setRailIdx(idx);
                  if (item.id === 'live') {
                    navigate('/live');
                    return;
                  }
                  if (item.id === 'update') {
                    setUpdateModalOpen(true);
                    if (!updateInfo) triggerUpdateCheck();
                    return;
                  }
                  if (item.id === 'bug') {
                    setBugModalOpen(true);
                    return;
                  }
                  setActiveTab(item.id);
                  if (item.id === 'library') {
                    setPage(0);
                    setGridIdx(0);
                    mainRef.current?.scrollTo({ top: 0, behavior: 'auto' });
                    setZone(items.length > 0 ? 'grid' : 'rail');
                  } else if (item.id === 'search') setZone('search_bar');
                  else if (item.id === 'filters') setZone('filters');
                  else if (item.id === 'custom_vod') setZone('custom_vod');
                  else setZone('account');
                }}
                className={`w-full flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl text-left font-medium cursor-pointer ${
                  focused
                    ? 'bg-sky-500 text-white ring-2 ring-sky-200'
                    : item.id === 'update'
                      ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-200'
                      : active
                        ? 'bg-zinc-800/90 text-white'
                        : 'text-zinc-400 hover:bg-zinc-800/50 hover:text-zinc-200'
                }`}
              >
                <span className="flex items-center gap-3 truncate">
                  {renderRailIcon(item.id)}
                  <span className="truncate">
                    {item.id === 'account' && user ? user.displayName : item.label}
                  </span>
                </span>
                {item.id === 'live' && dggIsLive && (
                  <span className="px-1.5 py-0.5 rounded bg-red-600 text-[10px] font-bold text-white">
                    LIVE
                  </span>
                )}
                {item.id === 'update' && updateInfo?.available && (
                  <span className="px-1.5 py-0.5 rounded bg-emerald-500 text-[10px] font-bold text-white">
                    NEW
                  </span>
                )}
                {item.id === 'filters' && activeFilterCount > 0 && (
                  <span
                    className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                      focused ? 'bg-black/25 text-white' : 'bg-sky-500/25 text-sky-300'
                    }`}
                  >
                    {activeFilterCount}
                  </span>
                )}
              </button>
            );
          })}
          </nav>
          {railScrollHint.down && (
            <div className="pointer-events-none absolute bottom-0 inset-x-0 z-10 h-7 bg-gradient-to-t from-[#101217] via-[#101217]/90 to-transparent flex items-end justify-center pb-0.5">
              <ChevronDown className="w-4 h-4 text-sky-400/90" />
            </div>
          )}
        </div>

        <div className="pt-4 border-t border-zinc-800/80 text-xs text-zinc-500 space-y-1 px-2">
          <div>D-pad: Navigate</div>
          <div>OK: Watch</div>
          <div>Hold OK / Menu: Options</div>
          <div>Back: Rail / Exit</div>
        </div>
      </aside>

      {/* Main Content Area */}
      <main ref={mainRef} className="flex-1 min-w-0 overflow-y-auto px-8 py-6">
        {/* Search Bar Header (Search Tab) */}
        {activeTab === 'search' && (
          <div className="mb-6">
            <h1 className="text-2xl font-bold mb-4">Search VODs & Chapters</h1>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setAppliedQuery(queryInput);
                setPage(0);
                searchInputRef.current?.blur();
                if (items.length > 0) setZone('grid');
              }}
              className="flex items-center gap-3"
            >
              <input
                ref={searchInputRef}
                type="text"
                value={queryInput}
                onChange={(e) => setQueryInput(e.target.value)}
                placeholder="Search titles or LWOD chapters…"
                className={`flex-1 px-4 py-3 rounded-xl bg-[#151820] border text-base text-white placeholder:text-zinc-500 ${
                  zone === 'search_bar' && searchBarIdx === 0
                    ? 'border-sky-400 ring-2 ring-sky-300'
                    : 'border-zinc-700'
                }`}
              />
              <button
                type="submit"
                className={`px-5 py-3 rounded-xl font-semibold flex items-center gap-2 cursor-pointer ${
                  zone === 'search_bar' && searchBarIdx === 1
                    ? 'bg-sky-500 text-white ring-2 ring-sky-200 scale-105'
                    : 'bg-zinc-800 text-zinc-200'
                }`}
              >
                <Search className="w-4 h-4" />
                Search
              </button>
              <button
                type="button"
                onClick={() => {
                  setQueryInput('');
                  setAppliedQuery('');
                  setPage(0);
                }}
                className={`px-4 py-3 rounded-xl font-medium flex items-center gap-1.5 cursor-pointer ${
                  zone === 'search_bar' && searchBarIdx === 2
                    ? 'bg-sky-500 text-white ring-2 ring-sky-200 scale-105'
                    : 'bg-zinc-800 text-zinc-300'
                }`}
              >
                <X className="w-4 h-4" />
                Clear
              </button>
            </form>
          </div>
        )}

        {/* Filters View */}
        {activeTab === 'filters' && (
          <div className="space-y-6 max-w-4xl">
            <h1 className="text-2xl font-bold">Filter Library</h1>
            {filterRows.map((row, rIdx) => (
              <div key={row.title}>
                <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-2.5">
                  {row.title}
                </div>
                <div className="flex flex-wrap gap-2.5">
                  {row.options.map((opt, cIdx) => {
                    const focused = zone === 'filters' && filterRow === rIdx && filterCol === cIdx;
                    return (
                      <button
                        key={opt.label}
                        type="button"
                        onClick={opt.onSelect}
                        className={`px-4 py-2.5 rounded-xl text-sm font-semibold transition-all cursor-pointer ${
                          focused
                            ? 'bg-sky-500 text-white ring-2 ring-sky-200 scale-105 shadow-lg shadow-sky-500/25'
                            : opt.active
                              ? 'bg-sky-500/25 text-sky-200 border border-sky-400/50'
                              : 'bg-zinc-800/90 text-zinc-300 border border-zinc-700/70'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Custom VOD View */}
        {activeTab === 'custom_vod' && (
          <div className="max-w-2xl space-y-5">
            <div>
              <h1 className="text-2xl font-bold">Watch Custom VOD</h1>
              <p className="text-sm text-zinc-400 mt-1">
                Paste any YouTube, Kick, Twitch, or Rumble VOD link to watch with synchronized DGG chat replay.
              </p>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                customVodInputRef.current?.blur();
                void submitCustomVod();
              }}
              className="rounded-2xl bg-[#14171f] border border-zinc-800 p-6 space-y-4"
            >
              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-1.5">VOD URL</label>
                <input
                  ref={customVodInputRef}
                  type="url"
                  value={customVodUrl}
                  onChange={(e) => setCustomVodUrl(e.target.value)}
                  placeholder="https://kick.com/destiny/videos/... or https://youtu.be/..."
                  className={`w-full px-4 py-3 rounded-xl bg-[#0e1016] border text-base text-white placeholder:text-zinc-500 ${
                    zone === 'custom_vod' && customVodFocusIdx === 0
                      ? 'border-sky-400 ring-2 ring-sky-300'
                      : 'border-zinc-700'
                  }`}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                  Optional Chat Start Date & Time (local, blank = auto-detect)
                </label>
                <input
                  ref={customVodStartRef}
                  type="text"
                  value={customVodStartText}
                  onChange={(e) => setCustomVodStartText(e.target.value)}
                  placeholder="YYYY-MM-DD HH:MM (e.g. 2026-12-12 18:30)"
                  className={`w-full px-4 py-3 rounded-xl bg-[#0e1016] border text-base font-mono text-white placeholder:text-zinc-500 ${
                    zone === 'custom_vod' && customVodFocusIdx === 1
                      ? 'border-sky-400 ring-2 ring-sky-300'
                      : 'border-zinc-700'
                  }`}
                />
              </div>
              {customVodError && (
                <div className="text-sm text-red-400 bg-red-500/10 border border-red-500/25 rounded-xl px-4 py-2.5">
                  {customVodError}
                </div>
              )}
              <div className="flex items-center gap-3">
                <button
                  type="submit"
                  disabled={customVodLoading}
                  className={`inline-flex items-center gap-2 px-6 py-3 rounded-xl font-semibold cursor-pointer disabled:opacity-60 ${
                    zone === 'custom_vod' && customVodFocusIdx === 2
                      ? 'bg-sky-500 text-white ring-2 ring-sky-200 scale-105'
                      : 'bg-sky-600 text-white'
                  }`}
                >
                  {customVodLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                  Watch VOD
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCustomVodUrl('');
                    setCustomVodStartText('');
                    setCustomVodError(null);
                  }}
                  className={`inline-flex items-center gap-1.5 px-5 py-3 rounded-xl font-medium cursor-pointer ${
                    zone === 'custom_vod' && customVodFocusIdx === 3
                      ? 'bg-sky-500 text-white ring-2 ring-sky-200 scale-105'
                      : 'bg-zinc-800 text-zinc-200'
                  }`}
                >
                  <X className="w-4 h-4" />
                  Clear
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Account View */}
        {activeTab === 'account' && (
          <div className="max-w-xl space-y-6">
            <h1 className="text-2xl font-bold">{user ? 'Account & Sync' : 'Sign in'}</h1>
            {user ? (
              <div className="rounded-2xl bg-[#14171f] border border-zinc-800 p-6 space-y-5">
                <div className="flex items-center gap-4">
                  {user.avatarUrl ? (
                    <img
                      src={user.avatarUrl}
                      alt={user.displayName}
                      className="w-14 h-14 rounded-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <div className="w-14 h-14 rounded-full bg-sky-500/20 text-sky-300 flex items-center justify-center">
                      <UserIcon className="w-7 h-7" />
                    </div>
                  )}
                  <div>
                    <div className="text-xl font-semibold">{user.displayName}</div>
                    <div className="text-sm text-zinc-400 capitalize">Signed in via {user.provider}</div>
                  </div>
                </div>
                <p className="text-sm text-zinc-400">
                  Watch progress, chat sync offsets, and chat settings automatically sync with your omnivods.com account.
                </p>
                <button
                  type="button"
                  onClick={() => void logout()}
                  className={`inline-flex items-center gap-2 px-5 py-3 rounded-xl font-semibold cursor-pointer ${
                    zone === 'account' && accountBtnIdx === 0
                      ? 'bg-red-500 text-white ring-2 ring-red-200 scale-105'
                      : 'bg-zinc-800 text-zinc-200'
                  }`}
                >
                  <LogOut className="w-4 h-4" />
                  Sign Out
                </button>
              </div>
            ) : (
              <div className="rounded-2xl bg-[#14171f] border border-zinc-800 p-6 space-y-5">
                <p className="text-zinc-300">
                  Sign in with a quick QR code scan on your phone to sync watch progress and chat settings across all your devices (supports Destiny.gg, Discord, and Google).
                </p>
                <button
                  type="button"
                  onClick={() => setLoginModalOpen(true)}
                  className={`inline-flex items-center gap-2.5 px-6 py-3.5 rounded-xl font-semibold cursor-pointer ${
                    zone === 'account' && accountBtnIdx === 0
                      ? 'bg-sky-500 text-white ring-2 ring-sky-200 scale-105'
                      : 'bg-sky-600 text-white'
                  }`}
                >
                  <LogIn className="w-5 h-5" />
                  Sign In with QR Code
                </button>
              </div>
            )}
          </div>
        )}

        {/* VOD Grid (Library & Search Tabs) */}
        {(activeTab === 'library' || activeTab === 'search') && (
          <>
            {activeTab === 'library' && (
              <div className="flex items-center justify-between gap-4 mb-5">
                <div>
                  <h1 className="text-2xl font-bold">
                    {appliedQuery ? `Results for “${appliedQuery}”` : 'VOD Library'}
                  </h1>
                  <div className="text-sm text-zinc-400 mt-0.5">
                    {total.toLocaleString()} VODs
                    {activeFilterCount > 0 && ` · ${activeFilterCount} filter${activeFilterCount > 1 ? 's' : ''} active`}
                  </div>
                </div>
                <div className="text-sm text-zinc-400">
                  Page {page + 1} / {totalPages}
                </div>
              </div>
            )}

            {loading ? (
              <div className="py-24 flex flex-col items-center gap-3 text-zinc-400">
                <Loader2 className="w-8 h-8 animate-spin text-sky-400" />
                <span>Loading VODs…</span>
              </div>
            ) : error ? (
              <div className="py-20 text-center text-red-400">{error}</div>
            ) : items.length === 0 ? (
              <div className="py-20 text-center text-zinc-400">
                No VODs matched your search or filters.
              </div>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-5">
                  {items.map((vod, idx) => {
                    const focused = zone === 'grid' && gridIdx === idx;
                    const watched = isVodWatched(vod);
                    const pct = progressPercent(vod);
                    const fallbackThumb = vod.linkedKick?.thumbnailUrl;
                    const thumb =
                      vod.source === 'youtube' && !vod.fromYoutubeRss && !vod.isLive && fallbackThumb
                        ? fallbackThumb
                        : vod.thumbnailUrl || fallbackThumb;

                    return (
                      <button
                        key={vod.id}
                        ref={(el) => {
                          cardRefs.current[idx] = el;
                        }}
                        type="button"
                        onClick={() => openVod(vod)}
                        className={`text-left rounded-2xl overflow-hidden bg-[#14171f] border flex flex-col cursor-pointer ${
                          focused
                            ? 'border-sky-400 ring-4 ring-sky-400/70 z-10'
                            : vod.isLive
                              ? 'border-red-500/60'
                              : 'border-zinc-800/90'
                        }`}
                      >
                        <div className="relative aspect-video w-full bg-zinc-900 overflow-hidden">
                          {thumb && (
                            <img
                              src={thumb}
                              alt=""
                              loading="lazy"
                              decoding="async"
                              className="w-full h-full object-cover"
                              onError={(e) => {
                                if (fallbackThumb && e.currentTarget.src !== fallbackThumb) {
                                  e.currentTarget.src = fallbackThumb;
                                }
                              }}
                              onLoad={(e) => {
                                if (
                                  fallbackThumb &&
                                  e.currentTarget.src !== fallbackThumb &&
                                  e.currentTarget.naturalWidth === 120 &&
                                  e.currentTarget.naturalHeight === 90
                                ) {
                                  e.currentTarget.src = fallbackThumb;
                                }
                              }}
                            />
                          )}
                          {/* Top-left source / LIVE badge */}
                          <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                            {vod.isLive && (
                              <span className="px-2 py-0.5 rounded bg-red-600 text-[11px] font-bold text-white">
                                LIVE
                              </span>
                            )}
                            <span className="p-1 rounded bg-black/75 backdrop-blur-sm flex items-center gap-1">
                              {vod.source === 'kick' ? (
                                <KickLogo className="w-3.5 h-3.5" />
                              ) : (
                                <>
                                  <YouTubeLogo className="w-3.5 h-3.5" />
                                  {vod.linkedKick && <KickLogo className="w-3.5 h-3.5" />}
                                </>
                              )}
                            </span>
                          </div>

                          {/* Bottom-right duration or Watched badge */}
                          <div className="absolute bottom-2.5 right-2.5 flex items-center gap-1.5">
                            {watched && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-600/90 text-[11px] font-semibold text-white">
                                <CheckCircle2 className="w-3 h-3" />
                                Watched
                              </span>
                            )}
                            {runtimeSec(vod) > 0 && (
                              <span className="px-2 py-0.5 rounded bg-black/80 font-mono text-xs text-white">
                                {formatHMS(runtimeSec(vod))}
                              </span>
                            )}
                          </div>

                          {/* Progress bar */}
                          {pct > 0 && (
                            <div className="absolute inset-x-0 bottom-0 h-1.5 bg-white/20">
                              <div className="h-full bg-sky-400" style={{ width: `${pct}%` }} />
                            </div>
                          )}
                        </div>

                        <div className="p-3.5 flex-1 flex flex-col justify-between gap-2">
                          <div className="text-sm font-semibold line-clamp-2 leading-snug text-zinc-100">
                            {vod.title}
                          </div>
                          <div className="flex items-center justify-between text-xs text-zinc-400">
                            <span className="inline-flex items-center gap-1">
                              <Clock className="w-3.5 h-3.5" />
                              {vod.date || 'Unknown date'}
                            </span>
                            {vod.chapterCount > 0 && (
                              <span className="inline-flex items-center gap-1 text-sky-300/90">
                                <ListVideo className="w-3.5 h-3.5" />
                                {vod.chapterCount}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Pagination Row */}
                {(hasPrev || hasNext) && (
                  <div className="mt-8 pb-4 flex items-center justify-center gap-4">
                    <button
                      type="button"
                      disabled={!hasPrev}
                      onClick={() => setPage((p) => Math.max(0, p - 1))}
                      className={`px-5 py-2.5 rounded-xl font-semibold transition-all cursor-pointer disabled:opacity-35 ${
                        zone === 'pagination' && pageBtnIdx === 0
                          ? 'bg-sky-500 text-white ring-2 ring-sky-200 scale-105'
                          : 'bg-zinc-800 text-zinc-200'
                      }`}
                    >
                      ◀ Previous Page
                    </button>
                    <span className="text-sm text-zinc-400">
                      Page {page + 1} of {totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={!hasNext}
                      onClick={() => setPage((p) => p + 1)}
                      className={`px-5 py-2.5 rounded-xl font-semibold transition-all cursor-pointer disabled:opacity-35 ${
                        zone === 'pagination' && pageBtnIdx === 1
                          ? 'bg-sky-500 text-white ring-2 ring-sky-200 scale-105'
                          : 'bg-zinc-800 text-zinc-200'
                      }`}
                    >
                      Next Page ▶
                    </button>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </main>

      <TvLoginModal open={loginModalOpen} onClose={() => setLoginModalOpen(false)} />

      {/* Long-press / Menu VOD Context Modal */}
      {contextVod && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-6"
          role="dialog"
          aria-modal="true"
          aria-label="VOD Options"
        >
          <div className="w-full max-w-lg max-h-[82vh] rounded-2xl bg-[#12151c] border border-zinc-700/80 shadow-2xl p-6 flex flex-col">
            <div className="mb-4">
              <div className="text-lg font-semibold line-clamp-2 text-white">{contextVod.title}</div>
              <div className="text-xs text-zinc-400 mt-1 flex items-center gap-3">
                <span>{contextVod.date}</span>
                {runtimeSec(contextVod) > 0 && <span>{formatHMS(runtimeSec(contextVod))}</span>}
                <span>Back to close</span>
              </div>
            </div>

            {contextChaptersLoading ? (
              <div className="py-10 flex items-center justify-center gap-2 text-zinc-400">
                <Loader2 className="w-5 h-5 animate-spin text-sky-400" />
                <span>Loading chapters…</span>
              </div>
            ) : contextChapters !== null ? (
              <div className="flex-1 overflow-y-auto space-y-2 pr-1">
                {contextChapters.length === 0 ? (
                  <div className="py-8 text-center text-sm text-zinc-400">No chapters found.</div>
                ) : (
                  contextChapters.map((ch, idx) => {
                    const focused = idx === contextChapterIdx;
                    return (
                      <button
                        key={`${ch.id}-${ch.startSec}`}
                        ref={(el) => {
                          contextChapterRefs.current[idx] = el;
                        }}
                        type="button"
                        onClick={() => {
                          closeContextMenu();
                          navigate(`${buildVodPath(contextVod, Boolean(contextVod.linkedKick))}?t=${ch.startSec}`);
                        }}
                        className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-left transition-all ${
                          focused
                            ? 'bg-sky-500 text-white ring-2 ring-sky-200'
                            : 'bg-zinc-800/80 text-zinc-200'
                        }`}
                      >
                        <span
                          className={`font-mono text-xs px-2 py-0.5 rounded shrink-0 ${
                            focused ? 'bg-black/25 text-white' : 'bg-black/40 text-sky-300'
                          }`}
                        >
                          {formatHMS(ch.startSec)}
                        </span>
                        <span className="text-sm font-medium truncate flex-1">
                          {ch.topic || ch.subject}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                {contextOptions.map((opt, idx) => {
                  const focused = idx === contextIdx;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={opt.onSelect}
                      className={`w-full flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl text-left font-medium transition-all cursor-pointer ${
                        focused
                          ? 'bg-sky-500 text-white ring-2 ring-sky-200 scale-[1.02]'
                          : 'bg-zinc-800/90 text-zinc-200'
                      }`}
                    >
                      <span className="flex items-center gap-3">
                        {opt.id === 'yt' && <YouTubeLogo className="w-4 h-4 shrink-0" />}
                        {opt.id === 'kick' && <KickLogo className="w-4 h-4 shrink-0" />}
                        {opt.id === 'play' && <Play className="w-4 h-4 shrink-0" />}
                        {opt.id === 'chapters' && <ListVideo className="w-4 h-4 shrink-0" />}
                        {opt.id === 'reset' && <RotateCcw className="w-4 h-4 shrink-0" />}
                        {opt.id === 'watched' && <CheckCircle2 className="w-4 h-4 shrink-0" />}
                        <span>{opt.label}</span>
                      </span>
                      {opt.sublabel && (
                        <span className={`text-xs ${focused ? 'text-sky-100' : 'text-zinc-400'}`}>
                          {opt.sublabel}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* In-App Update Modal */}
      {updateModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-8"
          onClick={() => setUpdateModalOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-[#13161e] border border-zinc-700 p-7 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2.5">
                <Download className="w-6 h-6 text-emerald-400" />
                <h2 className="text-2xl font-bold text-white">OmniVODs TV Updates</h2>
              </div>
              <span className="text-xs font-mono text-zinc-400">
                v{updateInfo?.currentVersion || window.OmniVodsTV?.getAppVersion?.() || '0.0.1'}
              </span>
            </div>

            {updateChecking ? (
              <div className="py-8 flex items-center justify-center gap-3 text-zinc-300">
                <Loader2 className="w-5 h-5 animate-spin text-sky-400" />
                <span>Checking GitHub Releases…</span>
              </div>
            ) : updateInfo?.available ? (
              <div className="space-y-4">
                <div className="p-3.5 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-200 text-sm">
                  New version available: <strong>v{updateInfo.latestVersion}</strong>
                </div>
                {updateInfo.notes && (
                  <pre className="max-h-40 overflow-y-auto p-3 rounded-xl bg-zinc-900/90 border border-zinc-800 text-xs text-zinc-300 whitespace-pre-wrap font-sans">
                    {updateInfo.notes}
                  </pre>
                )}
                {updateProgress !== null && (
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs text-sky-300 font-mono">
                      <span>{updateProgress >= 100 ? 'Opening Android installer…' : 'Downloading update…'}</span>
                      <span>{updateProgress}%</span>
                    </div>
                    <div className="h-2 rounded-full bg-zinc-800 overflow-hidden">
                      <div
                        className="h-full bg-sky-400"
                        style={{ width: `${updateProgress}%` }}
                      />
                    </div>
                  </div>
                )}
                {updateError && <div className="text-xs text-amber-300">{updateError}</div>}
                <div className="flex items-center justify-between pt-2">
                  <span className="text-xs text-zinc-400">Back to close</span>
                  <button
                    type="button"
                    disabled={updateProgress !== null}
                    onClick={triggerInstallUpdate}
                    className="px-5 py-2.5 rounded-xl bg-emerald-500 text-white font-semibold ring-2 ring-emerald-200 cursor-pointer disabled:opacity-50"
                  >
                    {updateProgress !== null ? 'Downloading…' : `Install v${updateInfo.latestVersion}`}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <p className="text-sm text-zinc-300">
                  {updateError
                    ? updateError
                    : `You're up to date on v${updateInfo?.currentVersion || window.OmniVodsTV?.getAppVersion?.() || '0.0.1'}.`}
                </p>
                <div className="flex items-center justify-between pt-2">
                  <span className="text-xs text-zinc-400">Back to close</span>
                  <button
                    type="button"
                    onClick={triggerUpdateCheck}
                    className="px-5 py-2.5 rounded-xl bg-sky-500 text-white font-semibold ring-2 ring-sky-200 cursor-pointer"
                  >
                    Check Again
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Report Bug / Feedback QR Modal */}
      {bugModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-8"
          onClick={() => setBugModalOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-[#13161e] border border-zinc-700 p-7 shadow-2xl text-center"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-center gap-2.5 mb-2">
              <Bug className="w-6 h-6 text-amber-400" />
              <h2 className="text-2xl font-bold text-white">Report a Bug / Feedback</h2>
            </div>
            <p className="text-sm text-zinc-400 mb-6">
              Scan with your phone to open a GitHub issue for OmniVODs TV.
            </p>
            <div className="inline-block p-4 rounded-2xl bg-white shadow-lg mb-5">
              <svg
                viewBox={bugQr.viewBox}
                className="w-52 h-52 text-black"
                shapeRendering="crispEdges"
                aria-label="QR code to report a bug on GitHub"
              >
                <path d={bugQr.path} fill="currentColor" />
              </svg>
            </div>
            <div className="text-xs font-mono text-sky-300 mb-5 break-all">
              github.com/Qwal-1/OmniVODs-TV/issues
            </div>
            <button
              type="button"
              onClick={() => setBugModalOpen(false)}
              className="px-6 py-2.5 rounded-xl bg-sky-500 text-white font-semibold ring-2 ring-sky-200 cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
