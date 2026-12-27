import { ActivityProvider } from '../components/player/ChatActivity';
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Bug, Check, ChevronLeft, ChevronRight, Clock, ExternalLink, FastForward, FileSpreadsheet, ListVideo, Loader2, MessageSquare, RectangleHorizontal, PanelsTopLeft, Rewind, RotateCcw, Settings, Share2, X } from 'lucide-react';
import { api, type Chapter, type KickStoryboardSpec, type StoryboardSpec, type VODDetail } from '../api/client';
import { AuthMenu } from '../components/AuthMenu';
import { KickLogo, OmniVodsLogo, YouTubeLogo } from '../components/BrandLogos';
import { ActiveChapterBar, ChapterList, detectIncompleteLwod, findActiveChapterIndex } from '../components/chapters/ChapterPanel';
import { ChatReplay, type ChatTimeGap } from '../components/chat/ChatReplay';
import { loadDggAssets } from '../components/chat/dggAssets';
import { RumblePlayer } from '../components/player/RumblePlayer';
import { preloadThumbnailSheet, resolveKickSpriteUrl, type StoryboardSegment } from '../components/player/SeekbarTooltip';
import { TwitchPlayer } from '../components/player/TwitchPlayer';
import type { PlayerHandle, PlayerQualityState } from '../components/player/types';
import { YouTubePlayer } from '../components/player/YouTubePlayer';
import { ThemeToggle } from '../components/ThemeToggle';
import {
  TV_CHAT_FONT_OPTIONS,
  TvWatchOverlay,
  computeTvOverlayBoxStyle,
  readTvChatLayout,
  writeTvChatLayout,
  type TvChatLayoutSettings,
} from '../components/tv/TvWatchOverlay';
import { useAuth } from '../context/AuthContext';
import { useTvMode } from '../context/TvModeContext';
import { useMediaSession } from '../hooks/useMediaSession';
import { useWakeLock } from '../hooks/useWakeLock';
import {
  buildVodPath,
  resolveCustomUrlFromRoute,
  resolveLibraryVodFromRoute,
} from '../lib/customVodUrl';
import { formatHMS } from '../lib/format';
import { canResumeAt, runtimeSec } from '../lib/libraryProgress';
import { resumePosition, saveCheckpoint } from '../lib/playbackCheckpoint';
import { localStore } from '../lib/localStore';
import { importKickHlsPlayer, scheduleBackgroundPreload } from '../lib/preload';

const KickHlsPlayer = lazy(() =>
  importKickHlsPlayer().then((m) => ({ default: m.KickHlsPlayer }))
);

const MIN_CHAT_WIDTH = 180;
const MAX_CHAT_WIDTH = 1600;
const MIN_PLAYER_WIDTH = 160;
const EMPTY_CHAPTERS: Chapter[] = [];
const SEEK_UNDO_THRESHOLD_SEC = 60;
const SEEK_UNDO_TOAST_MS = 10_000;
const SEEK_UNDO_CHAIN_MS = 2_500;
const SEEK_UNDO_COOLDOWN_MS = 120_000;
const SEEK_PROGRESS_HOLD_MS = 10_000;

function formatJumpDelta(deltaSec: number): string {
  const sign = deltaSec >= 0 ? '+' : '-';
  const abs = Math.abs(Math.round(deltaSec));
  const h = Math.floor(abs / 3600);
  const m = Math.floor((abs % 3600) / 60);
  if (h > 0 && m > 0) return `${sign}${h}h ${m}m`;
  if (h > 0) return `${sign}${h}h`;
  return `${sign}${Math.max(1, m)}m`;
}

function resolvePrefChatWidth(val?: number): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) return null;
  return Math.min(MAX_CHAT_WIDTH, Math.max(MIN_CHAT_WIDTH, Math.round(val)));
}

export function WatchPage() {
  const { id, source: routeSource, externalId: routeExternalId } = useParams<{
    id?: string;
    source?: string;
    externalId?: string;
  }>();
  const { user, loading: authLoading, authRevision, preferences, defaults, progressVersion, updatePreferences } = useAuth();
  const { isTvMode } = useTvMode();
  const [tvChatVisible, setTvChatVisible] = useState(true);
  const [tvChatEditing, setTvChatEditing] = useState(false);
  const [tvChatLayout, setTvChatLayout] = useState<TvChatLayoutSettings>(() => readTvChatLayout());
  const updateTvChatLayout = useCallback((patch: Partial<TvChatLayoutSettings>) => {
    setTvChatLayout((prev) => {
      const next = { ...prev, ...patch };
      writeTvChatLayout(next);
      return next;
    });
  }, []);
  const [tvPlaybackRate, setTvPlaybackRate] = useState(1);
  const [tvQualityState, setTvQualityState] = useState<PlayerQualityState | null>(null);
  const userRef = useRef(user);
  userRef.current = user;
  const authLoadingRef = useRef(authLoading);
  authLoadingRef.current = authLoading;
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const hasExplicitTime = searchParams.has('t');
  const querySec = Math.max(0, Number(searchParams.get('t') || '0') || 0);
  const isCustomRoute = location.pathname.startsWith('/watch/custom');
  const customUrl = searchParams.get('url');

  useEffect(() => {
    void loadDggAssets();
    scheduleBackgroundPreload();
  }, []);
  const customStartMsRaw = searchParams.get('startMs');
  const resolvedCustomUrl = isCustomRoute
    ? resolveCustomUrlFromRoute(routeSource, routeExternalId, customUrl)
    : null;
  const isCustomVod = Boolean(isCustomRoute && resolvedCustomUrl);
  const libraryRoute = !isCustomRoute
    ? resolveLibraryVodFromRoute(routeSource, routeExternalId)
    : null;
  const apiVodId = isCustomRoute ? undefined : libraryRoute ? libraryRoute.apiId : id;
  const preferKick = libraryRoute
    ? libraryRoute.routePreferKick
    : searchParams.get('player') === 'kick';
  const isLegacyRoute = Boolean(!isCustomRoute && !libraryRoute && id && id !== 'custom');

  const [vod, setVod] = useState<VODDetail | null>(null);
  const vodRef = useRef<VODDetail | null>(null);
  vodRef.current = vod;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [startSec, setStartSec] = useState(querySec);
  const [currentTimeSec, setCurrentTimeSec] = useState(querySec);
  const [isPlaying, setIsPlaying] = useState(false);
  const [replayOrigin, setReplayOrigin] = useState<number>();
  const [playerDurationSec, setPlayerDurationSec] = useState(0);
  const [rightTab, setRightTab] = useState<'chat' | 'chapters'>('chat');
  const [chatSettingsOpen, setChatSettingsOpen] = useState(false);
  const [copiedAtSec, setCopiedAtSec] = useState<number | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const [seekUndo, setSeekUndo] = useState<{ fromSec: number; toSec: number } | null>(null);
  const seekUndoTimerRef = useRef<number | null>(null);
  const seekUndoPendingVisibleRef = useRef<boolean>(false);
  const seekUndoLastJumpAtRef = useRef<number>(0);
  const seekUndoCooldownUntilRef = useRef<number>(0);
  const lastObservedSecRef = useRef<number | null>(null);
  const suppressJumpUntilRef = useRef<number>(0);
  const progressHoldUntilRef = useRef<number>(0);
  const startSecRef = useRef<number>(querySec);
  startSecRef.current = startSec;
  const [chapterBarPos, setChapterBarPos] = useState<'video' | 'sidebar'>(
    () => (preferences.chapterBarPos ?? defaults.chapterBarPos) === 'video' ? 'video' : 'sidebar'
  );
  const [theaterEnabled, setTheaterEnabled] = useState(() => {
    try {
      return localStorage.getItem('omnivods.theaterMode') === 'true';
    } catch {
      return false;
    }
  });
  // Portrait stacks chat below the video. Keep the saved side-by-side choice for rotation.
  const portraitQuery = useMemo(() => window.matchMedia('(width < 64rem) and (orientation: portrait)'), []);
  const [mobilePortrait, setMobilePortrait] = useState(portraitQuery.matches);
  useEffect(() => {
    const syncLayout = () => setMobilePortrait(portraitQuery.matches);
    portraitQuery.addEventListener('change', syncLayout);
    syncLayout();
    return () => portraitQuery.removeEventListener('change', syncLayout);
  }, [portraitQuery]);
  const theaterMode = !isTvMode && !mobilePortrait && theaterEnabled;
  const TheaterIcon = theaterMode ? PanelsTopLeft : RectangleHorizontal;
  const theaterLabel = theaterMode ? 'Exit theater mode' : 'Theater mode';
  const [chatSide, setChatSide] = useState<'left' | 'right'>(
    () => (preferences.chatSide === 'left' ? 'left' : 'right')
  );
  const [chatWidth, setChatWidth] = useState<number | null>(() => resolvePrefChatWidth(preferences.chatWidth));
  const [isResizingChat, setIsResizingChat] = useState(false);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const resizeCleanupRef = useRef<(() => void) | null>(null);
  const [kickThumbTemplate, setKickThumbTemplate] = useState<string | undefined>(undefined);
  const [kickStoryboard, setKickStoryboard] = useState<KickStoryboardSpec | undefined>(undefined);
  const [kickStoryboardSegments, setKickStoryboardSegments] = useState<StoryboardSegment[] | undefined>(undefined);
  const [kickThumbDurationSec, setKickThumbDurationSec] = useState<number | undefined>(undefined);
  const [ytStoryboard, setYtStoryboard] = useState<StoryboardSpec | undefined>(undefined);
  const [ytStoryboardFailed, setYtStoryboardFailed] = useState(false);
  const [syncingChapters, setSyncingChapters] = useState(false);
  const attemptedChapterSyncRef = useRef<Set<string>>(new Set());

  const playerRef = useRef<PlayerHandle | null>(null);
  const chatSettingsBtnRef = useRef<HTMLButtonElement | null>(null);
  const durationRef = useRef<number>(0);
  const lastSavedSecRef = useRef<number>(0);
  const lastCheckpointRef = useRef({ at: 0, sec: -1 });
  const pendingAuthResumeRef = useRef(false);
  const lastSaveTimeRef = useRef<number>(0);
  const latestSecRef = useRef<number>(0);
  const dirtyProgressRef = useRef<boolean>(false);
  const dirtyOwnerRef = useRef<string | null>(null);
  const prevLoadCtxRef = useRef<{
    authRevision: number;
    progressVersion: number;
    hasExplicitTime: boolean;
    querySec: number;
  }>({
    authRevision,
    progressVersion,
    hasExplicitTime,
    querySec,
  });

  useEffect(() => {
    if (!apiVodId && !isCustomVod) {
      setError(isCustomRoute ? 'Missing custom video URL' : 'Invalid VOD URL');
      setLoading(false);
      return;
    }

    // Start loading the lazy Kick HLS player chunk in parallel with VOD metadata
    // so direct Kick loads don't hit a metadata -> JS chunk -> manifest waterfall.
    if (
      preferKick ||
      apiVodId?.startsWith('kick:') ||
      (isCustomVod && resolvedCustomUrl && /kick\.com/i.test(resolvedCustomUrl))
    ) {
      void importKickHlsPlayer().catch(() => undefined);
    }

    const prevCtx = prevLoadCtxRef.current;
    const authChanged =
      prevCtx.authRevision !== authRevision || prevCtx.progressVersion !== progressVersion;
    const timeParamChanged = prevCtx.hasExplicitTime !== hasExplicitTime || prevCtx.querySec !== querySec;
    prevLoadCtxRef.current = { authRevision, progressVersion, hasExplicitTime, querySec };

    // When switching between YouTube <-> Kick on the same canonical VOD, keep existing state & chat intact.
    const existing = vodRef.current;
    if (!isCustomVod && existing && apiVodId) {
      const sameCanonical =
        existing.id === apiVodId ||
        (apiVodId.startsWith('kick:') &&
          (existing.kickVodId === apiVodId.slice(5) ||
            existing.linkedKick?.uuid === apiVodId.slice(5) ||
            Boolean(existing.kickVodIds?.includes(apiVodId.slice(5)))));
      if (sameCanonical && !authChanged) {
        if (timeParamChanged && hasExplicitTime) {
          suppressJumpUntilRef.current = Date.now() + 1500;
          lastObservedSecRef.current = querySec;
          playerRef.current?.seekTo(querySec);
          setCurrentTimeSec(querySec);
          latestSecRef.current = querySec;
        }
        return;
      }
      // Flush pending progress for the previous VOD before switching to a different VOD.
      if (!sameCanonical && !authChanged && dirtyProgressRef.current && Date.now() >= progressHoldUntilRef.current) {
        const targetSec = latestSecRef.current;
        if (targetSec >= 3 && Math.abs(targetSec - lastSavedSecRef.current) >= 1) {
          dirtyProgressRef.current = false;
          lastSavedSecRef.current = targetSec;
          if (user && dirtyOwnerRef.current === user.id) {
            void api.updateVODProgress(existing.id, targetSec);
          } else if (!user && dirtyOwnerRef.current === null) {
            localStore.setProgress(existing.id, targetSec);
          }
        }
      }
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    const applyDetail = (rawDetail: VODDetail) => {
      if (cancelled) return;
      const detail =
        !isCustomVod && !authLoadingRef.current && !userRef.current
          ? localStore.applyGuestStateToDetail(rawDetail)
          : rawDetail;
      setVod(detail);
      durationRef.current = detail.durationSec || 0;
      setPlayerDurationSec(runtimeSec(detail));
      setIsPlaying(false);
      pendingAuthResumeRef.current = authLoadingRef.current && !isCustomVod && !hasExplicitTime;
      const watchedSec = userRef.current && !isCustomVod
        ? resumePosition(userRef.current.id, detail)
        : detail.watchedSec;
      const canResume =
        !isCustomVod &&
        !hasExplicitTime &&
        canResumeAt(detail, watchedSec);
      let partOffsetSec = 0;
      if (apiVodId?.startsWith('kick:') && detail.linkedKick?.parts && detail.linkedKick.parts.length > 1) {
        const reqUuid = apiVodId.slice(5);
        const idx = detail.linkedKick.parts.findIndex((p) => p.uuid === reqUuid);
        if (idx > 0) {
          for (let i = 0; i < idx; i++) {
            partOffsetSec += detail.linkedKick.parts[i].durationSec;
          }
        }
      }
      const resumeAt = canResume ? watchedSec : partOffsetSec + querySec;
      setStartSec(resumeAt);
      setCurrentTimeSec(resumeAt);
      latestSecRef.current = resumeAt;
      lastSavedSecRef.current = resumeAt;
      lastCheckpointRef.current = { at: 0, sec: Math.floor(resumeAt) };
      dirtyProgressRef.current = false;

      // Silently upgrade legacy /watch/yt%3A<id> or ?player=kick URLs to /watch/youtube/<id> or /watch/kick/<uuid>
      if (isLegacyRoute) {
        const cleanPath = buildVodPath(detail, preferKick);
        const nextParams = new URLSearchParams(searchParams);
        nextParams.delete('player');
        const qs = nextParams.toString();
        const target = qs ? `${cleanPath}?${qs}` : cleanPath;
        if (target !== `${location.pathname}${location.search}`) {
          navigate(target, { replace: true });
        }
      }
    };

    if (isCustomVod && resolvedCustomUrl) {
      const preloaded = (location.state as { customVod?: VODDetail } | null)?.customVod;
      if (preloaded) {
        applyDetail(preloaded);
        setLoading(false);
        return;
      }
      const parsedStartMs = customStartMsRaw ? Number(customStartMsRaw) : undefined;
      api
        .resolveCustomVOD({
          url: resolvedCustomUrl,
          startMs: parsedStartMs && Number.isFinite(parsedStartMs) ? parsedStartMs : undefined,
        })
        .then(applyDetail)
        .catch((e) => {
          if (!cancelled) setError(e instanceof Error ? e.message : 'Failed to load custom URL');
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }

    if (!apiVodId) return;

    const controller = new AbortController();
    api
      .getVOD(apiVodId, { signal: controller.signal })
      .then(applyDetail)
      .catch((e) => {
        if (controller.signal.aborted || (e instanceof DOMException && e.name === 'AbortError')) return;
        if (!cancelled) setError(e instanceof Error ? e.message : 'Failed to load VOD');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [apiVodId, isCustomVod, resolvedCustomUrl, customStartMsRaw, location.state, hasExplicitTime, querySec, authRevision, progressVersion]);

  // If getVOD resolved before /api/auth/me finished and the visitor turns out to be a guest,
  // apply local guest progress/sync in-memory without refetching or flashing the skeleton.
  useEffect(() => {
    if (authLoading || isCustomVod) return;
    const current = vodRef.current;
    if (!current) return;
    const pending = pendingAuthResumeRef.current;
    pendingAuthResumeRef.current = false;
    if (user) {
      if (!pending || hasExplicitTime || dirtyProgressRef.current) return;
      const sec = resumePosition(user.id, current);
      if (sec === current.watchedSec || !canResumeAt(current, sec)) return;
      suppressJumpUntilRef.current = Date.now() + 1500;
      lastObservedSecRef.current = latestSecRef.current = lastSavedSecRef.current = sec;
      setStartSec(sec);
      setCurrentTimeSec(sec);
      playerRef.current?.seekTo(sec);
      return;
    }
    localStore.adoptKickProgress(current);
    const guestProgress = localStore.getProgress(current.id);
    const guestSync = localStore.getSyncOverride(current.id);
    if (!guestProgress && !guestSync) return;
    const next = localStore.applyGuestStateToDetail(current);
    setVod(next);
    if (
      canResumeAt(next, guestProgress) &&
      !hasExplicitTime &&
      latestSecRef.current < 3
    ) {
      suppressJumpUntilRef.current = Date.now() + 1500;
      lastObservedSecRef.current = guestProgress;
      setStartSec(guestProgress);
      setCurrentTimeSec(guestProgress);
      latestSecRef.current = guestProgress;
      lastSavedSecRef.current = guestProgress;
      playerRef.current?.seekTo(guestProgress);
    }
  }, [authLoading, user, isCustomVod, hasExplicitTime]);

  // Update browser tab title to match the current VOD
  useEffect(() => {
    if (vod?.title) {
      document.title = vod.date
        ? `${vod.title} (${vod.date}) — OmniVODs`
        : `${vod.title} — OmniVODs`;
    } else {
      document.title = 'OmniVODs';
    }
    return () => {
      document.title = 'OmniVODs';
    };
  }, [vod?.title, vod?.date]);

  // On-demand background LWOD lookup when a VOD initially has 0 chapters in Postgres,
  // so the video player mounts immediately without waiting on Google Sheets.
  useEffect(() => {
    const cur = vodRef.current;
    if (!cur?.id || isCustomVod || cur.chapters.length > 0 || !cur.date) {
      setSyncingChapters(false);
      return;
    }
    const vodId = cur.id;
    if (attemptedChapterSyncRef.current.has(vodId)) return;
    attemptedChapterSyncRef.current.add(vodId);

    let cancelled = false;
    setSyncingChapters(true);
    api
      .getVOD(vodId, { refresh: true })
      .then((rawFresh) => {
        if (cancelled) return;
        const fresh = !userRef.current ? localStore.applyGuestStateToDetail(rawFresh) : rawFresh;
        setVod((prev) => {
          if (!prev || prev.id !== fresh.id) return prev;
          const nextChatStart = prev.hasPersonalSync ? prev.chatStartMs : (fresh.chatStartMs ?? prev.chatStartMs);
          const nextStartSource = prev.hasPersonalSync ? prev.startTimeSource : (fresh.startTimeSource || prev.startTimeSource);
          return {
            ...prev,
            chapters: fresh.chapters,
            chapterCount: fresh.chapterCount,
            title: fresh.title || prev.title,
            durationSec: fresh.durationSec || prev.durationSec,
            sheetUrl: fresh.sheetUrl || prev.sheetUrl,
            sheetStartMs: fresh.sheetStartMs ?? prev.sheetStartMs,
            chatStartMs: nextChatStart,
            startTimeSource: nextStartSource,
            kickVodId: fresh.kickVodId || prev.kickVodId,
            kickStartMs: fresh.kickStartMs ?? prev.kickStartMs,
            linkedKick: fresh.linkedKick ?? prev.linkedKick,
            isLive: fresh.isLive ?? prev.isLive,
          };
        });
      })
      .catch(() => {
        // Ignore transient background lookup errors; playback is unaffected.
      })
      .finally(() => {
        if (!cancelled) setSyncingChapters(false);
      });

    return () => {
      cancelled = true;
      setSyncingChapters(false);
    };
  }, [vod?.id, vod?.date, isCustomVod]);

  // Periodically refresh chapters/metadata in the background for live or recent VODs (last 48h)
  // without interrupting video playback or chat replay.
  const isRecentOrLive = Boolean(
    vod &&
      !isCustomVod &&
      (vod.isLive ||
        (vod.chatStartMs !== undefined && Date.now() - vod.chatStartMs < 48 * 60 * 60 * 1000) ||
        (vod.date &&
          !Number.isNaN(Date.parse(`${vod.date}T23:59:59Z`)) &&
          Date.now() - Date.parse(`${vod.date}T23:59:59Z`) < 48 * 60 * 60 * 1000))
  );

  useEffect(() => {
    if (!vod?.id || !isRecentOrLive) return;
    const vodId = vod.id;
    let cancelled = false;
    let lastCheckedAt = Date.now();
    const POLL_MS = 5 * 60 * 1000;

    const refreshChapters = () => {
      if (cancelled || document.visibilityState !== 'visible') return;
      lastCheckedAt = Date.now();
      api
        .getVOD(vodId, { refresh: true })
        .then((fresh) => {
          if (cancelled) return;
          setVod((prev) => {
            if (!prev || prev.id !== fresh.id) return prev;
            const prevCh = prev.chapters;
            const nextCh = fresh.chapters;
            const chaptersChanged =
              prevCh.length !== nextCh.length ||
              prevCh.some(
                (c, i) =>
                  c.startSec !== nextCh[i].startSec ||
                  c.topic !== nextCh[i].topic ||
                  c.subject !== nextCh[i].subject ||
                  c.lengthLabel !== nextCh[i].lengthLabel
              );
            const metaChanged =
              prev.title !== fresh.title ||
              prev.durationSec !== fresh.durationSec ||
              prev.sheetUrl !== fresh.sheetUrl ||
              prev.isLive !== fresh.isLive;
            if (!chaptersChanged && !metaChanged) return prev;
            return {
              ...prev,
              chapters: fresh.chapters,
              title: fresh.title,
              durationSec: fresh.durationSec || prev.durationSec,
              sheetUrl: fresh.sheetUrl || prev.sheetUrl,
              isLive: fresh.isLive,
            };
          });
        })
        .catch(() => {
          // Ignore transient background refresh errors
        });
    };

    const timer = window.setInterval(refreshChapters, POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastCheckedAt >= POLL_MS) {
        refreshChapters();
      }
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [vod?.id, isRecentOrLive]);

  const persistProgress = useCallback(
    (sec: number, force = false, bypassHold = false) => {
      if (!vod || isCustomVod || authLoadingRef.current || sec < 3) return;
      const now = Date.now();
      if (!bypassHold && now < progressHoldUntilRef.current) {
        return;
      }
      const checkpoint = lastCheckpointRef.current;
      const wholeSec = Math.floor(sec);
      if (force || (now - checkpoint.at >= 1000 && wholeSec !== checkpoint.sec)) {
        lastCheckpointRef.current = { at: now, sec: wholeSec };
        if (user) {
          saveCheckpoint(user.id, vod.id, sec, now);
        } else {
          lastSavedSecRef.current = sec;
          dirtyProgressRef.current = false;
          localStore.setProgress(vod.id, sec);
        }
      }
      if (user) {
        if (!force && (now - lastSaveTimeRef.current < 20_000 || Math.abs(sec - lastSavedSecRef.current) < 3)) return;
        lastSaveTimeRef.current = now;
        const vodId = vod.id;
        void api.updateVODProgress(vodId, sec).then((ok) => {
          if (!ok) return;
          lastSavedSecRef.current = sec;
          if (Math.abs(latestSecRef.current - sec) < 1) {
            dirtyProgressRef.current = false;
          }
        });
      }
    },
    [vod, isCustomVod, user]
  );

  // Flush final watch position on unmount or tab close only if local playback has unsaved progress.
  // A paused tab that already saved its position must not overwrite newer progress from another device.
  useEffect(() => {
    if (!vod || isCustomVod) return;
    const onHide = () => {
      if (Date.now() < progressHoldUntilRef.current) return;
      const targetSec = latestSecRef.current;
      if (
        dirtyProgressRef.current &&
        targetSec >= 3 &&
        Math.abs(targetSec - lastSavedSecRef.current) >= 1
      ) {
        if (user) {
          if (userRef.current?.id !== user.id || dirtyOwnerRef.current !== user.id) return;
          void api.updateVODProgress(vod.id, targetSec).then((ok) => {
            if (!ok) return;
            lastSavedSecRef.current = targetSec;
            if (Math.abs(latestSecRef.current - targetSec) < 1) {
              dirtyProgressRef.current = false;
            }
          });
        } else if (dirtyOwnerRef.current === null) {
          dirtyProgressRef.current = false;
          lastSavedSecRef.current = targetSec;
          localStore.setProgress(vod.id, targetSec);
        }
      }
    };
    window.addEventListener('pagehide', onHide);
    return () => {
      window.removeEventListener('pagehide', onHide);
      onHide();
    };
  }, [vod, isCustomVod, user]);

  const clearSeekUndo = useCallback(() => {
    if (seekUndoTimerRef.current !== null) {
      window.clearTimeout(seekUndoTimerRef.current);
      seekUndoTimerRef.current = null;
    }
    seekUndoPendingVisibleRef.current = false;
    setSeekUndo(null);
  }, []);

  const scheduleSeekUndoDismiss = useCallback(() => {
    if (seekUndoTimerRef.current !== null) {
      window.clearTimeout(seekUndoTimerRef.current);
    }
    seekUndoTimerRef.current = window.setTimeout(() => {
      seekUndoTimerRef.current = null;
      seekUndoPendingVisibleRef.current = false;
      setSeekUndo(null);
    }, SEEK_UNDO_TOAST_MS);
  }, []);

  const recordPotentialJump = useCallback(
    (fromSec: number, toSec: number) => {
      if (isTvMode) return;
      const now = Date.now();
      if (now < suppressJumpUntilRef.current) return;
      if (Math.abs(toSec - fromSec) < SEEK_UNDO_THRESHOLD_SEC) return;
      // Ignore initial player boot jump from 0 to startSec
      if (fromSec < 2 && Math.abs(toSec - startSecRef.current) < 5) return;

      const isActiveToast = seekUndoTimerRef.current !== null || seekUndoPendingVisibleRef.current;
      const chained = isActiveToast && now - seekUndoLastJumpAtRef.current <= SEEK_UNDO_CHAIN_MS;

      if (!chained && now < seekUndoCooldownUntilRef.current) {
        // User is actively skipping around: keep extending the 2m quiet-watching cooldown.
        seekUndoCooldownUntilRef.current = now + SEEK_UNDO_COOLDOWN_MS;
        return;
      }

      const isHidden = document.visibilityState === 'hidden';
      seekUndoLastJumpAtRef.current = now;
      seekUndoCooldownUntilRef.current = isHidden ? 0 : now + SEEK_UNDO_COOLDOWN_MS;
      progressHoldUntilRef.current = now + (isHidden ? 60_000 : SEEK_PROGRESS_HOLD_MS);

      setSeekUndo((prev) => ({
        fromSec: chained && prev ? prev.fromSec : Math.max(0, Math.floor(fromSec)),
        toSec: Math.max(0, Math.floor(toSec)),
      }));

      if (isHidden) {
        // Wait until the user returns to the app / unlocks screen before starting the 10s countdown.
        if (seekUndoTimerRef.current !== null) {
          window.clearTimeout(seekUndoTimerRef.current);
          seekUndoTimerRef.current = null;
        }
        seekUndoPendingVisibleRef.current = true;
      } else {
        seekUndoPendingVisibleRef.current = false;
        scheduleSeekUndoDismiss();
      }
    },
    [isTvMode, scheduleSeekUndoDismiss]
  );

  // Reset cooldown when backgrounding / locking screen, and start any deferred toast countdown on return.
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        seekUndoCooldownUntilRef.current = 0;
      } else if (seekUndoPendingVisibleRef.current) {
        seekUndoPendingVisibleRef.current = false;
        progressHoldUntilRef.current = Date.now() + SEEK_PROGRESS_HOLD_MS;
        scheduleSeekUndoDismiss();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [scheduleSeekUndoDismiss]);

  useEffect(() => {
    lastObservedSecRef.current = null;
    progressHoldUntilRef.current = 0;
    seekUndoCooldownUntilRef.current = 0;
    clearSeekUndo();
  }, [vod?.id, clearSeekUndo]);

  useEffect(() => () => clearSeekUndo(), [clearSeekUndo]);

  const handleTimeUpdate = useCallback(
    (sec: number, playing: boolean) => {
      const prev = lastObservedSecRef.current;
      if (prev !== null) {
        recordPotentialJump(prev, sec);
      }
      lastObservedSecRef.current = sec;
      setCurrentTimeSec(sec);
      setIsPlaying(playing);
      latestSecRef.current = sec;
      const delta = Math.abs(sec - lastSavedSecRef.current);
      if (playing) {
        if (delta >= 1) {
          dirtyProgressRef.current = true;
          dirtyOwnerRef.current = userRef.current?.id ?? null;
        }
        persistProgress(sec, false);
      } else if (dirtyProgressRef.current || delta >= 3) {
        dirtyOwnerRef.current = userRef.current?.id ?? null;
        persistProgress(sec, true);
      }
    },
    [persistProgress, recordPotentialJump]
  );

  const handleDuration = useCallback((dur: number) => {
    if (dur > 0) {
      durationRef.current = Math.floor(dur);
      setPlayerDurationSec(dur);
    }
  }, []);

  const handleSeek = useCallback(
    (sec: number) => {
      const prev = lastObservedSecRef.current;
      if (prev !== null) {
        recordPotentialJump(prev, sec);
      }
      lastObservedSecRef.current = sec;
      playerRef.current?.seekTo(sec);
      setCurrentTimeSec(sec);
      latestSecRef.current = sec;
      persistProgress(sec, true);
    },
    [persistProgress, recordPotentialJump]
  );

  const handleIntentionalSkip = useCallback(() => {
    suppressJumpUntilRef.current = Date.now() + 1500;
  }, []);

  const handleChapterSeek = useCallback((sec: number) => {
    clearSeekUndo();
    progressHoldUntilRef.current = 0;
    // Ignore the jump and any delayed time updates from the player.
    handleIntentionalSkip();
    handleSeek(sec);
  }, [clearSeekUndo, handleIntentionalSkip, handleSeek]);

  const handleUndoSeek = useCallback(() => {
    if (!seekUndo) return;
    const target = seekUndo.fromSec;
    clearSeekUndo();
    progressHoldUntilRef.current = 0;
    seekUndoCooldownUntilRef.current = 0;
    suppressJumpUntilRef.current = Date.now() + 1500;
    lastObservedSecRef.current = target;
    playerRef.current?.seekTo(target);
    setCurrentTimeSec(target);
    latestSecRef.current = target;
    persistProgress(target, true, true);
  }, [seekUndo, clearSeekUndo, persistProgress]);

  const handleMediaPlay = useCallback(() => {
    playerRef.current?.play?.();
  }, []);

  const handleMediaPause = useCallback(() => {
    playerRef.current?.pause?.();
  }, []);

  const handleSaveSync = useCallback(
    async (payload: {
      manualOffsetSec?: number;
      manualStartMs?: number;
      clearManual?: boolean;
      scope?: 'user' | 'global';
    }) => {
      if (!vod) return;
      if (isCustomVod || !user) {
        if (!isCustomVod) {
          localStore.setSyncOverride(vod.id, payload, vod.manualOffsetSec, vod.manualStartMs);
        }
        setVod((prev) => {
          if (!prev) return prev;
          const nextManualStart = payload.clearManual
            ? undefined
            : payload.manualStartMs !== undefined
              ? payload.manualStartMs
              : prev.manualStartMs;
          const nextOffset =
            payload.manualOffsetSec !== undefined ? payload.manualOffsetSec : prev.manualOffsetSec;
          const base = nextManualStart ?? prev.kickStartMs ?? prev.sheetStartMs;
          const startTimeSource: VODDetail['startTimeSource'] =
            nextManualStart !== undefined
              ? 'manual'
              : prev.kickStartMs !== undefined
                ? 'kick'
                : prev.sheetStartMs !== undefined
                  ? 'sheet'
                  : 'none';
          return {
            ...prev,
            manualStartMs: nextManualStart,
            manualOffsetSec: nextOffset,
            chatStartMs: base !== undefined ? base - nextOffset * 1000 : undefined,
            startTimeSource,
            hasPersonalSync: !isCustomVod,
          };
        });
        return;
      }
      const updated = await api.updateVODSync(vod.id, payload);
      setVod(updated);
    },
    [vod, isCustomVod, user]
  );

  useEffect(() => {
    setChapterBarPos(
      (preferences.chapterBarPos ?? defaults.chapterBarPos) === 'video' ? 'video' : 'sidebar'
    );
  }, [user?.id, preferences.chapterBarPos, defaults.chapterBarPos]);

  useEffect(() => {
    setChatSide(preferences.chatSide === 'left' ? 'left' : 'right');
  }, [user?.id, preferences.chatSide]);

  useEffect(() => {
    setChatWidth(resolvePrefChatWidth(preferences.chatWidth));
  }, [user?.id, preferences.chatWidth]);

  const handleShareAtTimestamp = useCallback(() => {
    const sec = Math.max(0, Math.floor(latestSecRef.current));
    const url = new URL(window.location.href);
    if (sec > 0) {
      url.searchParams.set('t', String(sec));
    } else {
      url.searchParams.delete('t');
    }
    const text = url.toString();
    const markCopied = () => {
      setCopiedAtSec(sec);
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => {
        setCopiedAtSec(null);
      }, 2000);
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(markCopied).catch(() => {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        markCopied();
      });
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      markCopied();
    }
  }, []);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const toggleChapterBarPos = useCallback(() => {
    const next = chapterBarPos === 'video' ? 'sidebar' : 'video';
    setChapterBarPos(next);
    void updatePreferences({ chapterBarPos: next });
  }, [chapterBarPos, updatePreferences]);

  const toggleChatSide = useCallback(() => {
    const next = chatSide === 'left' ? 'right' : 'left';
    setChatSide(next);
    void updatePreferences({ chatSide: next });
  }, [chatSide, updatePreferences]);

  useEffect(() => {
    return () => {
      resizeCleanupRef.current?.();
    };
  }, []);

  const handleChatResizeStart = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      resizeCleanupRef.current?.();

      const startX = e.clientX;
      const rect = splitContainerRef.current?.getBoundingClientRect();
      const containerLeft = rect?.left ?? 0;
      const containerRight = rect?.right ?? window.innerWidth;
      const containerWidth = rect?.width ?? window.innerWidth;
      const maxWidth = Math.min(
        MAX_CHAT_WIDTH,
        Math.max(MIN_CHAT_WIDTH, Math.floor(containerWidth - MIN_PLAYER_WIDTH))
      );

      let dragging = false;
      let latestWidth: number | null = null;

      const onMove = (ev: PointerEvent) => {
        if (!dragging) {
          if (Math.abs(ev.clientX - startX) < 3) return;
          dragging = true;
          setIsResizingChat(true);
        }
        const raw = chatSide === 'left' ? ev.clientX - containerLeft : containerRight - ev.clientX;
        const clamped = Math.round(Math.min(maxWidth, Math.max(MIN_CHAT_WIDTH, raw)));
        latestWidth = clamped;
        setChatWidth(clamped);
      };

      const finish = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        resizeCleanupRef.current = null;
        if (dragging) {
          setIsResizingChat(false);
        }
        if (latestWidth !== null) {
          void updatePreferences({ chatWidth: latestWidth });
        }
      };

      resizeCleanupRef.current = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        resizeCleanupRef.current = null;
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
    },
    [chatSide, updatePreferences]
  );

  const handleChatResizeReset = useCallback(() => {
    setChatWidth(null);
    void updatePreferences({ chatWidth: 0 });
  }, [updatePreferences]);

  const useKickPlayer = Boolean(
    vod && (vod.source === 'kick' || (vod.source === 'rumble' && vod.playbackUrl) || (preferKick && vod.linkedKick))
  );
  const kickUUID = vod ? (vod.source === 'kick' ? vod.externalId : vod.linkedKick?.uuid ?? '') : '';
  const staticKickUrl = vod
    ? vod.source === 'kick' || vod.source === 'rumble'
      ? vod.playbackUrl
      : vod.linkedKick?.sourceUrl
    : undefined;
  const kickParts = vod?.linkedKick?.parts && vod.linkedKick.parts.length > 1 ? vod.linkedKick.parts : null;
  const kickPlaybackUrl =
    kickParts
      ? `/api/kick/stitch/manifest.m3u8?uuids=${kickParts.map((p) => encodeURIComponent(p.uuid)).join(',')}`
      : staticKickUrl ||
        (useKickPlayer && kickUUID ? `/api/kick/${encodeURIComponent(kickUUID)}/manifest.m3u8` : undefined);
  const chatTimeGaps = useMemo<ChatTimeGap[] | undefined>(() => {
    if (!kickParts || kickParts.length < 2) return undefined;
    const baseStartMs = kickParts[0].startMs;
    let cumVideoSec = 0;
    let prevExtraMs = 0;
    const gaps: ChatTimeGap[] = [];
    for (let i = 1; i < kickParts.length; i++) {
      cumVideoSec += kickParts[i - 1].durationSec;
      const expectedWallMs = baseStartMs + cumVideoSec * 1000;
      const extraMs = kickParts[i].startMs - expectedWallMs;
      const thisGapMs = extraMs - prevExtraMs;
      if (thisGapMs > 5000) {
        gaps.push({
          atVideoSec: cumVideoSec,
          extraMs,
          gapDurationSec: Math.round(thisGapMs / 1000),
          partIndex: i + 1,
          totalParts: kickParts.length,
        });
        prevExtraMs = extraMs;
      }
    }
    return gaps.length > 0 ? gaps : undefined;
  }, [kickParts]);
  const needsSeekbarThumbnails = Boolean(
    kickUUID && !kickUUID.startsWith('hls-') && (useKickPlayer || ytStoryboardFailed)
  );

  useEffect(() => {
    setKickThumbTemplate(undefined);
    setKickStoryboard(undefined);
    setKickStoryboardSegments(undefined);
    setKickThumbDurationSec(undefined);
    if (!needsSeekbarThumbnails || !kickUUID) return;

    let cancelled = false;
    async function loadSinglePart(uuid: string) {
      const info = await api.getKickPlayback(uuid).catch(() => undefined);
      if (info?.thumbnailTemplate?.includes('{index}')) {
        return { thumbnailTemplate: info.thumbnailTemplate, durationSec: info.durationSec };
      }
      const storyboard = await api.getKickStoryboard(uuid).catch(() => undefined);
      if (storyboard) {
        return { storyboard };
      }
      return {};
    }

    async function loadKickThumbnails() {
      if (kickParts && kickParts.length > 1) {
        const results = await Promise.all(kickParts.map((p) => loadSinglePart(p.uuid)));
        if (cancelled) return;
        let offsetSec = 0;
        const segments: StoryboardSegment[] = [];
        for (let i = 0; i < kickParts.length; i++) {
          const part = kickParts[i];
          const res = results[i];
          const segDur = res.durationSec || part.durationSec;
          segments.push({
            startSec: offsetSec,
            durationSec: segDur,
            storyboard: res.storyboard,
            thumbnailTemplate: res.thumbnailTemplate,
          });
          offsetSec += part.durationSec;
        }
        if (segments.some((s) => s.storyboard || s.thumbnailTemplate)) {
          setKickStoryboardSegments(segments);
          const first = segments[0];
          if (first.thumbnailTemplate) {
            preloadThumbnailSheet(resolveKickSpriteUrl(first.thumbnailTemplate, 0));
          } else if (first.storyboard?.sheets[0]) {
            preloadThumbnailSheet(first.storyboard.sheets[0]);
          }
        }
        return;
      }

      const single = await loadSinglePart(kickUUID);
      if (cancelled) return;
      if (single.thumbnailTemplate) {
        setKickThumbTemplate(single.thumbnailTemplate);
        setKickThumbDurationSec(single.durationSec || vod?.linkedKick?.durationSec || vod?.durationSec);
        preloadThumbnailSheet(resolveKickSpriteUrl(single.thumbnailTemplate, 0));
        return;
      }
      if (single.storyboard) {
        setKickStoryboard(single.storyboard);
        if (single.storyboard.sheets[0]) {
          preloadThumbnailSheet(single.storyboard.sheets[0]);
        }
      }
    }
    void loadKickThumbnails();

    return () => {
      cancelled = true;
    };
  }, [kickUUID, kickParts, needsSeekbarThumbnails, vod?.linkedKick?.durationSec, vod?.durationSec]);

  useEffect(() => {
    setYtStoryboard(undefined);
    setYtStoryboardFailed(false);
    if (!vod || vod.source !== 'youtube' || !vod.externalId) return;

    let cancelled = false;
    api
      .getYouTubeStoryboard(vod.externalId)
      .then((sb) => {
        if (cancelled) return;
        if (!sb) {
          setYtStoryboardFailed(true);
          return;
        }
        setYtStoryboard(sb);
        preloadThumbnailSheet(resolveKickSpriteUrl(sb.urlTemplate, 0));
      })
      .catch(() => {
        if (!cancelled) setYtStoryboardFailed(true);
      });

    return () => {
      cancelled = true;
    };
  }, [vod?.source, vod?.externalId]);

  const switchPlayer = useCallback(
    (toKick: boolean) => {
      if (!vod) return;
      lastObservedSecRef.current = null;
      suppressJumpUntilRef.current = Date.now() + 2000;
      clearSeekUndo();
      setStartSec(latestSecRef.current);
      const nextPath = buildVodPath(vod, toKick);
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete('player');
      const qs = nextParams.toString();
      navigate(qs ? `${nextPath}?${qs}` : nextPath, { replace: true });
    },
    [vod, searchParams, navigate, clearSeekUndo]
  );

  const handleSwitchToKick = useCallback(() => {
    switchPlayer(true);
  }, [switchPlayer]);

  const handleEnterPictureInPicture = useCallback(() => {
    playerRef.current?.enterPictureInPicture?.();
  }, []);

  const vodChapters = useMemo(
    () => (isCustomVod ? EMPTY_CHAPTERS : (vod?.chapters ?? EMPTY_CHAPTERS)),
    [isCustomVod, vod?.chapters]
  );
  const wholeTimeSec = Math.floor(currentTimeSec);
  const activeChapterIdx = useMemo(
    () => findActiveChapterIndex(vodChapters, wholeTimeSec),
    [vodChapters, wholeTimeSec]
  );
  const effectiveDurationSec = playerDurationSec || (vod ? runtimeSec(vod) : 0) || kickThumbDurationSec || 0;
  const incompleteLwod = useMemo(
    () =>
      !isCustomVod && vod
        ? detectIncompleteLwod(vodChapters, effectiveDurationSec, Boolean(vod.isLive))
        : null,
    [isCustomVod, vod, vodChapters, effectiveDurationSec]
  );

  const mediaThumbnailUrl = useKickPlayer
    ? vod?.linkedKick?.thumbnailUrl || vod?.thumbnailUrl
    : vod?.source === 'youtube' && !vod.fromYoutubeRss && !vod.isLive && vod.linkedKick?.thumbnailUrl
      ? vod.linkedKick.thumbnailUrl
      : vod?.thumbnailUrl || vod?.linkedKick?.thumbnailUrl;

  useMediaSession({
    title: vod?.title,
    date: vod?.date,
    thumbnailUrl: mediaThumbnailUrl,
    chapters: vodChapters,
    currentTimeSec: wholeTimeSec,
    activeChapterIdx,
    durationSec: effectiveDurationSec,
    isPlaying,
    playbackRate: playerRef.current?.getPlaybackRate?.() ?? 1,
    onPlay: handleMediaPlay,
    onPause: handleMediaPause,
    onSeek: handleSeek,
    onEnterPictureInPicture: useKickPlayer ? handleEnterPictureInPicture : undefined,
  });

  useWakeLock(isPlaying);

  if (loading) {
    const nickWidths = ['w-12', 'w-16', 'w-10', 'w-14', 'w-12', 'w-16', 'w-11', 'w-14'];
    const msgWidths = ['w-44', 'w-32', 'w-52', 'w-28', 'w-48', 'w-36', 'w-40', 'w-56', 'w-24', 'w-44'];
    return (
      <div
        className="h-dvh bg-zinc-50 dark:bg-[#0b0c0e] flex flex-col overflow-hidden"
        aria-busy="true"
        aria-label="Loading VOD"
      >
        {/* Top bar skeleton */}
        <div className={`${theaterMode ? 'hidden' : 'flex'} h-11 shrink-0 border-b border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#111318] px-3 items-center justify-between gap-3`}>
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <div className="h-6 w-16 rounded-md skeleton-shimmer shrink-0" />
            <div className="h-4 w-56 max-w-full rounded skeleton-shimmer" />
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <div className="h-6 w-20 rounded-md skeleton-shimmer hidden sm:block" />
            <div className="h-6 w-6 rounded-md skeleton-shimmer" />
          </div>
        </div>

        {/* Main player + chat skeleton */}
        <div className={`flex-1 min-h-0 flex flex-col ${chatSide === 'left' ? 'lg:flex-row-reverse' : 'lg:flex-row'}`}>
          <div className="flex-1 min-w-0 flex flex-col bg-black/95">
            <div className="flex-1 w-full skeleton-shimmer opacity-80" />
            <div className={`${theaterMode ? 'hidden' : 'flex'} h-10 shrink-0 bg-white dark:bg-[#111318] border-t border-zinc-200 dark:border-zinc-800/80 px-3 items-center gap-3`}>
              <div className="h-4 w-16 rounded skeleton-shimmer" />
              <div className="h-4 w-64 max-w-[60%] rounded skeleton-shimmer" />
            </div>
          </div>

          <div
            className={`${theaterMode ? 'hidden' : 'flex'} w-full h-[38dvh] lg:h-auto lg:w-[340px] shrink-0 bg-white dark:bg-[#111318] border-t lg:border-t-0 ${
              chatSide === 'left' ? 'lg:border-r' : 'lg:border-l'
            } border-zinc-200 dark:border-zinc-800/80 flex-col overflow-hidden`}
          >
            <div className="h-10 shrink-0 border-b border-zinc-200 dark:border-zinc-800/80 px-3 flex items-center justify-between">
              <div className="h-4 w-24 rounded skeleton-shimmer" />
              <div className="flex items-center gap-1.5">
                <div className="h-5 w-5 rounded skeleton-shimmer" />
                <div className="h-5 w-5 rounded skeleton-shimmer" />
              </div>
            </div>
            <div className="flex-1 p-3 space-y-2.5 overflow-hidden">
              {Array.from({ length: 70 }).map((_, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <div className="h-3 w-9 rounded skeleton-shimmer shrink-0" />
                  <div className={`h-3.5 ${nickWidths[idx % nickWidths.length]} rounded skeleton-shimmer shrink-0`} />
                  <div className={`h-3.5 ${msgWidths[(idx * 3) % msgWidths.length]} max-w-full rounded skeleton-shimmer`} />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (error || !vod) {
    return (
      <div className="h-dvh bg-zinc-50 dark:bg-[#0b0c0e] text-zinc-700 dark:text-zinc-300 flex flex-col items-center justify-center gap-3">
        <p className="text-red-600 dark:text-red-400">{error || 'VOD not found'}</p>
        <Link to="/" className="text-sky-600 dark:text-sky-400 hover:underline text-sm">
          Back to library
        </Link>
      </div>
    );
  }

  // External embeds and the missing-stream fallback have no custom controls.
  const hasPlayerBar = vod.source !== 'twitch' &&
    (Boolean(kickPlaybackUrl) || (!useKickPlayer && vod.source !== 'rumble'));
  const theaterToggle = !isTvMode && !mobilePortrait && (
    <button
      type="button"
      aria-label={theaterLabel}
      title={theaterLabel}
      onClick={() => {
        setChatSettingsOpen(false);
        setTheaterEnabled(!theaterEnabled);
        try {
          localStorage.setItem('omnivods.theaterMode', String(!theaterEnabled));
        } catch {
          // Keep the toggle usable when storage is disabled.
        }
      }}
      className={hasPlayerBar
        ? 'theater-toggle p-1 hover:text-white cursor-pointer'
        : 'inline-flex items-center justify-center h-7 w-7 rounded border transition-colors cursor-pointer bg-zinc-100 hover:bg-zinc-200 border-zinc-300 text-zinc-700 dark:bg-zinc-800/90 dark:hover:bg-zinc-700 dark:border-zinc-700/80 dark:text-zinc-200'
      }
    >
      <TheaterIcon className="w-4 h-4" />
    </button>
  );

  return (
    <div className="h-dvh flex flex-col bg-zinc-50 text-zinc-900 dark:bg-[#0b0c0e] dark:text-[#e4e6eb] overflow-hidden">
      {/* Compact Top Bar */}
      <header
        data-tv-hide
        data-theater={theaterMode || undefined}
        className="h-11 max-lg:landscape:h-9 shrink-0 bg-white dark:bg-[#111216] border-b border-zinc-200 dark:border-zinc-800/90 px-2 sm:px-3 flex items-center justify-between gap-1.5 sm:gap-3"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <Link
            to="/"
            className="inline-flex items-center gap-2 text-xs text-zinc-700 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white shrink-0 group"
            title="Back to OmniVODs library"
          >
            <OmniVodsLogo className="w-6 h-6 shrink-0 transition-transform duration-200 group-hover:scale-105" />
            <span className="hidden sm:inline font-semibold tracking-tight">
              Omni<span className="text-sky-600 dark:text-sky-400">VODs</span>
            </span>
          </Link>
          <span className="text-zinc-300 dark:text-zinc-700">/</span>
          {vod.isLive && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-600 text-[10px] font-bold tracking-wide text-white shrink-0">
              <span className="relative flex h-1.5 w-1.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75" />
                <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-white" />
              </span>
              LIVE
            </span>
          )}
          <h1 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">{vod.title}</h1>
          {vod.date && <span className="text-xs text-zinc-500 shrink-0 hidden md:inline">{vod.date}</span>}
          {vod.isLive && (
            <div className="hidden lg:flex items-center gap-1.5 shrink-0 text-[11px] ml-1">
              <span className="text-zinc-400 dark:text-zinc-600">·</span>
              <span className="text-red-600 dark:text-red-400 font-semibold">Watch live:</span>
              <a
                href="https://www.destiny.gg/bigscreen"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-500/15 hover:bg-sky-500/25 text-sky-700 dark:text-sky-300 font-medium transition-colors"
                title="Watch live on destiny.gg"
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
                  title="Watch live on YouTube"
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
                title="Watch live on Kick"
              >
                Kick
                <ExternalLink className="w-2.5 h-2.5" />
              </a>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={handleShareAtTimestamp}
            className={`inline-flex items-center gap-1.5 h-7 px-2 sm:px-2.5 rounded border text-xs cursor-pointer transition-colors ${
              copiedAtSec !== null
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                : 'bg-zinc-100 hover:bg-zinc-200 border-zinc-300 text-zinc-700 dark:bg-zinc-800/80 dark:hover:bg-zinc-700 dark:border-transparent dark:text-zinc-200'
            }`}
            title={`Copy link at current timestamp (${formatHMS(Math.floor(currentTimeSec))})`}
            aria-label="Copy link at current timestamp"
          >
            {copiedAtSec !== null ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span className="hidden sm:inline">Copied @</span>
                <span className="hidden sm:inline font-mono tabular-nums">
                  {formatHMS(copiedAtSec)}
                </span>
              </>
            ) : (
              <>
                <Share2 className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                <span className="hidden sm:inline">
                  Share <span className="text-zinc-400 dark:text-zinc-500">@</span>
                </span>
                <span className="hidden sm:inline font-mono tabular-nums text-[11px] text-zinc-500 dark:text-zinc-400">
                  {formatHMS(Math.floor(currentTimeSec))}
                </span>
              </>
            )}
          </button>
          {!isCustomVod && (
            <a
              href={vod.sheetUrl || 'https://drive.google.com/drive/folders/1aRv251i5bZIk223SDssmdvksKvrEYHdK'}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 h-7 px-2 sm:px-2.5 rounded bg-zinc-100 hover:bg-zinc-200 border border-zinc-300 text-zinc-700 dark:bg-zinc-800/80 dark:hover:bg-zinc-700 dark:border-transparent dark:text-zinc-200 text-xs"
              title={vod.sheetUrl ? 'Open this VOD section in the LWOD Google Sheet' : 'Open the LWOD Google Drive archive'}
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span className="hidden sm:inline">LWOD</span>
            </a>
          )}
          {vod.source === 'twitch' ? (
            <a
              href={`https://www.twitch.tv/videos/${encodeURIComponent(vod.externalId)}?t=${Math.floor(currentTimeSec)}s`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 h-7 px-2 sm:px-2.5 rounded bg-zinc-100 hover:bg-zinc-200 border border-zinc-300 text-zinc-700 dark:bg-zinc-800/80 dark:hover:bg-zinc-700 dark:border-transparent dark:text-zinc-200 text-xs"
              title="Open this VOD on Twitch"
            >
              <ExternalLink className="w-3.5 h-3.5 text-purple-500" />
              <span className="hidden sm:inline">Twitch</span>
            </a>
          ) : vod.source === 'rumble' ? (
            <a
              href={`https://rumble.com/${encodeURIComponent(vod.externalId)}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 h-7 px-2 sm:px-2.5 rounded bg-zinc-100 hover:bg-zinc-200 border border-zinc-300 text-zinc-700 dark:bg-zinc-800/80 dark:hover:bg-zinc-700 dark:border-transparent dark:text-zinc-200 text-xs"
              title="Open this video on Rumble"
            >
              <ExternalLink className="w-3.5 h-3.5 text-emerald-500" />
              <span className="hidden sm:inline">Rumble</span>
            </a>
          ) : useKickPlayer && kickUUID && !kickUUID.startsWith('hls-') ? (
            <a
              href={`https://kick.com/${encodeURIComponent(vod.linkedKick?.slug || 'destiny')}/videos/${encodeURIComponent(kickUUID)}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 h-7 px-2 sm:px-2.5 rounded bg-zinc-100 hover:bg-zinc-200 border border-zinc-300 text-zinc-700 dark:bg-zinc-800/80 dark:hover:bg-zinc-700 dark:border-transparent dark:text-zinc-200 text-xs"
              title="Open this VOD on Kick.com"
            >
              <ExternalLink className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" />
              <span className="hidden sm:inline">Kick</span>
            </a>
          ) : (
            !useKickPlayer &&
            vod.source === 'youtube' && (
              <a
                href={`https://youtu.be/${encodeURIComponent(vod.externalId)}?t=${Math.floor(currentTimeSec)}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 h-7 px-2 sm:px-2.5 rounded bg-zinc-100 hover:bg-zinc-200 border border-zinc-300 text-zinc-700 dark:bg-zinc-800/80 dark:hover:bg-zinc-700 dark:border-transparent dark:text-zinc-200 text-xs"
                title="Open this video on YouTube at the current timestamp"
              >
                <ExternalLink className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" />
                <span className="hidden sm:inline">YouTube</span>
              </a>
            )
          )}
          {vod.source === 'youtube' && vod.linkedKick && (
            <button
              onClick={() => switchPlayer(!preferKick)}
              className="inline-flex items-center gap-1 sm:gap-1.5 h-7 px-2 sm:px-2.5 rounded bg-zinc-100 hover:bg-zinc-200 border border-zinc-300 text-zinc-800 dark:bg-zinc-800 dark:hover:bg-zinc-700 dark:border-transparent dark:text-zinc-200 text-xs cursor-pointer"
              title="Toggle between OmniBased YouTube and matched Kick VOD"
            >
              {preferKick ? (
                <YouTubeLogo className="w-4 h-3 shrink-0" />
              ) : (
                <KickLogo className="w-3.5 h-3.5 shrink-0" />
              )}
              <span className="hidden sm:inline">
                Switch to {preferKick ? 'YouTube' : 'Kick'}
              </span>
            </button>
          )}
          {!hasPlayerBar && theaterToggle}
          <a
            href={`${(import.meta.env.VITE_APP_REPO_URL || 'https://github.com/Qwal-1/OmniVODs').replace(/\/+$/, '')}/issues/new/choose`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center justify-center h-7 w-7 rounded border transition-colors bg-zinc-100 hover:bg-zinc-200 border-zinc-300 text-zinc-700 dark:bg-zinc-800/90 dark:hover:bg-zinc-700 dark:border-zinc-700/80 dark:text-zinc-200"
            title="Report a bug or send feedback"
            aria-label="Report a bug or send feedback"
          >
            <Bug className="w-3.5 h-3.5" />
          </a>
          <ThemeToggle compact />
          <AuthMenu compact />
        </div>
        {theaterMode && (
          <button
            type="button"
            className="theater-reveal"
            aria-label="Show top bar"
            onClick={event => event.currentTarget.focus({ preventScroll: true })}
          />
        )}
      </header>

      {/* Main Theater Split */}
      <div
        ref={splitContainerRef}
        className={`flex-1 flex flex-col min-h-0 ${
          chatSide === 'left'
            ? 'max-lg:landscape:flex-row-reverse lg:flex-row-reverse'
            : 'max-lg:landscape:flex-row lg:flex-row'
        }`}
      >
        <ActivityProvider
          id={defaults.chatActivity && !isTvMode && !isCustomVod && ['youtube','kick'].includes(vod.source) ? vod.id : ''}
          player={useKickPlayer ? 'kick' : 'youtube'}
          currentTime={currentTimeSec}
          live={!!vod.isLive}
          origin={replayOrigin ?? 0} duration={effectiveDurationSec} gaps={chatTimeGaps} seek={handleSeek}
        >
        {/* Left: Player + Active Chapter Bar */}
        <div className="flex-1 max-lg:portrait:flex-none flex flex-col min-w-0 min-h-0 bg-black">
          <div className="flex-1 min-h-[240px] max-lg:min-h-0 max-lg:portrait:flex-none max-lg:portrait:w-full relative">
            {vod.source === 'twitch' ? (
              <TwitchPlayer
                ref={playerRef}
                externalId={vod.externalId}
                initialTimeSec={startSec}
                onTimeUpdate={handleTimeUpdate}
                onDuration={handleDuration}
                onIntentionalSkip={handleIntentionalSkip}
              />
            ) : vod.source === 'rumble' && !kickPlaybackUrl ? (
              <RumblePlayer
                ref={playerRef}
                externalId={vod.externalId}
                initialTimeSec={startSec}
                onTimeUpdate={handleTimeUpdate}
                onDuration={handleDuration}
                onIntentionalSkip={handleIntentionalSkip}
              />
            ) : !useKickPlayer ? (
              <YouTubePlayer
                theaterToggle={theaterToggle}
                ref={playerRef}
                externalId={vod.externalId}
                initialTimeSec={startSec}
                isLive={Boolean(vod.isLive)}
                chapters={vodChapters}
                storyboard={ytStoryboard ?? kickStoryboard}
                storyboardSegments={kickStoryboardSegments}
                thumbnailTemplate={kickThumbTemplate}
                thumbnailDurationSec={kickThumbDurationSec}
                onSwitchToKick={
                  vod.source === 'youtube' && vod.linkedKick ? handleSwitchToKick : undefined
                }
                onTimeUpdate={handleTimeUpdate}
                onDuration={handleDuration}
                onIntentionalSkip={handleIntentionalSkip}
              />
            ) : kickPlaybackUrl ? (
              <Suspense
                fallback={
                  <div className="w-full h-full max-lg:portrait:h-auto max-lg:portrait:aspect-video bg-black flex items-center justify-center">
                    <Loader2 className="w-6 h-6 text-zinc-400 animate-spin" />
                  </div>
                }
              >
                <KickHlsPlayer
                  theaterToggle={theaterToggle}
                  ref={playerRef}
                  externalId={kickUUID}
                  playbackUrl={kickPlaybackUrl}
                  initialTimeSec={startSec}
                  isLive={Boolean(vod.isLive)}
                  chapters={vodChapters}
                  thumbnailTemplate={kickThumbTemplate}
                  thumbnailDurationSec={kickThumbDurationSec}
                  storyboard={kickStoryboardSegments ? undefined : kickStoryboard}
                  storyboardSegments={kickStoryboardSegments}
                  posterUrl={vod.linkedKick?.thumbnailUrl || vod.thumbnailUrl}
                  onTimeUpdate={handleTimeUpdate}
                  onDuration={handleDuration}
                  onIntentionalSkip={handleIntentionalSkip}
                  onQualityStateChange={isTvMode ? setTvQualityState : undefined}
                />
              </Suspense>
            ) : (
              <div className="w-full h-full max-lg:portrait:h-auto max-lg:portrait:aspect-video flex flex-col items-center justify-center gap-3 p-6 text-center text-sm text-zinc-300">
                <p className="text-zinc-400">Could not resolve Kick HLS playback URL.</p>
                <a
                  href={`https://kick.com/destiny/videos/${encodeURIComponent(kickUUID)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#53FC18] text-black font-semibold text-xs hover:opacity-90"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Open VOD on Kick.com
                </a>
              </div>
            )}

            {seekUndo && !isTvMode && (
              <div
                role="status"
                aria-live="polite"
                className="pointer-events-auto absolute top-3 right-3 max-lg:top-2.5 max-lg:right-2.5 z-30 flex items-center gap-2.5 max-lg:gap-3 rounded-lg bg-zinc-900/70 border border-sky-400/45 text-zinc-100 shadow-xl shadow-black/50 backdrop-blur-md pl-3 pr-2 py-1.5 max-lg:pl-3.5 max-lg:pr-2.5 max-lg:py-2 text-xs max-lg:text-[13px] max-w-[calc(100%-1.5rem)]"
              >
                <span
                  className="inline-flex items-center gap-1.5 text-zinc-100 truncate"
                  title={`${formatHMS(seekUndo.fromSec)} → ${formatHMS(seekUndo.toSec)}`}
                >
                  {seekUndo.toSec >= seekUndo.fromSec ? (
                    <FastForward className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  ) : (
                    <Rewind className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  )}
                  <span className="truncate">
                    Jumped{' '}
                    <span className="tabular-nums font-semibold text-white">
                      {formatJumpDelta(seekUndo.toSec - seekUndo.fromSec)}
                    </span>
                  </span>
                </span>
                <button
                  type="button"
                  onClick={handleUndoSeek}
                  className="inline-flex items-center gap-1 rounded-md bg-sky-500/85 hover:bg-sky-400 active:bg-sky-300 text-zinc-950 px-2.5 py-1 max-lg:px-3 max-lg:py-1.5 font-semibold cursor-pointer transition-colors shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Accident? Undo
                </button>
                <button
                  type="button"
                  onClick={clearSeekUndo}
                  className="p-0.5 max-lg:p-1 text-zinc-400 hover:text-white cursor-pointer transition-colors shrink-0"
                  title="Dismiss"
                  aria-label="Dismiss"
                >
                  <X className="w-3.5 h-3.5 max-lg:w-4 max-lg:h-4" />
                </button>
              </div>
            )}
          </div>

          {!isCustomVod && !isTvMode && !theaterMode && chapterBarPos === 'video' && (
            <ActiveChapterBar
              chapters={vodChapters}
              currentTimeSec={wholeTimeSec}
              activeIdx={activeChapterIdx}
              durationSec={effectiveDurationSec}
              incompleteLwod={incompleteLwod}
              isLive={Boolean(vod.isLive)}
              onTogglePosition={toggleChapterBarPos}
              onSeek={handleChapterSeek}
            />
          )}
        </div>

        </ActivityProvider>

        {/* Draggable resize border between player and chat (desktop) */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize chat panel"
          title="Drag to resize chat (double-click to reset)"
          onPointerDown={handleChatResizeStart}
          onDoubleClick={handleChatResizeReset}
          className={`hidden ${theaterMode ? '' : 'lg:flex'} w-1.5 shrink-0 cursor-col-resize items-stretch justify-center group select-none touch-none bg-zinc-50 dark:bg-[#0e0f12] ${
            isResizingChat ? 'bg-sky-500/15' : ''
          }`}
        >
          <div
            className={`transition-colors ${
              isResizingChat
                ? 'w-0.5 bg-sky-500 dark:bg-sky-400'
                : 'w-px bg-zinc-200 dark:bg-zinc-800/90 group-hover:w-0.5 group-hover:bg-sky-500/80 dark:group-hover:bg-sky-400/80'
            }`}
          />
        </div>

        {/* Sidebar: DGG Chat Replay + Chapters Tabs */}
        {(!isTvMode || tvChatVisible) && (
        <aside
          style={
            isTvMode
              ? tvChatLayout.mode === 'overlay'
                ? ({
                    ...computeTvOverlayBoxStyle(tvChatLayout),
                    '--tv-chat-font-size': `${TV_CHAT_FONT_OPTIONS.find((f) => f.key === tvChatLayout.fontSize)?.px ?? 13}px`,
                    '--tv-chat-bg-opacity': String(tvChatLayout.overlayOpacityPct / 100),
                  } as CSSProperties)
                : ({
                    width: `${tvChatLayout.sizePct}vw`,
                    '--tv-chat-font-size': `${TV_CHAT_FONT_OPTIONS.find((f) => f.key === tvChatLayout.fontSize)?.px ?? 13}px`,
                  } as CSSProperties)
              : chatWidth !== null
                ? ({ '--chat-width': `${chatWidth}px` } as CSSProperties)
                : undefined
          }
          className={`${
            isTvMode
              ? tvChatLayout.mode === 'overlay'
                ? `tv-chat-pane tv-chat-overlay pointer-events-none fixed z-30 min-w-[200px] overflow-hidden ${
                    tvChatEditing ? 'ring-4 ring-sky-400 shadow-2xl shadow-sky-500/30' : ''
                  }`
                : `tv-chat-pane min-w-[200px] ${
                    tvChatEditing ? 'ring-4 ring-sky-400 ring-inset' : ''
                  }`
              : `w-full max-lg:landscape:w-[250px] md:max-lg:landscape:w-[300px] ${
                  chatWidth !== null ? 'lg:w-[var(--chat-width)] lg:max-w-[calc(100%-160px)]' : 'lg:w-[370px] xl:w-[400px]'
                }`
          } h-[45vh] max-lg:landscape:h-auto lg:h-auto shrink-0 max-lg:portrait:h-auto max-lg:portrait:flex-1 max-lg:portrait:shrink border-t max-lg:landscape:border-t-0 lg:border-t-0 ${
            chatSide === 'left' ? 'max-lg:landscape:border-r' : 'max-lg:landscape:border-l'
          } border-zinc-200 dark:border-zinc-800/90 ${theaterMode ? 'hidden' : 'flex'} flex-col min-h-0 bg-zinc-50 dark:bg-[#0e0f12]`}
        >
          {!isCustomVod && (isTvMode ? tvChatLayout.mode === 'side' : chapterBarPos === 'sidebar') && (
            <ActiveChapterBar
              chapters={vodChapters}
              currentTimeSec={wholeTimeSec}
              activeIdx={activeChapterIdx}
              durationSec={effectiveDurationSec}
              incompleteLwod={incompleteLwod}
              isLive={Boolean(vod.isLive)}
              compact
              tvMode={isTvMode}
              onTogglePosition={toggleChapterBarPos}
              onSeek={handleChapterSeek}
            />
          )}
          {!isCustomVod && (
            <div
              data-tv-hide
              className={`flex items-stretch ${
                chatSide === 'left' ? 'max-lg:landscape:flex-row-reverse lg:flex-row-reverse' : ''
              } border-b border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#13151a] shrink-0 text-xs font-medium`}
            >
              <button
                type="button"
                onClick={toggleChatSide}
                className={`hidden max-lg:landscape:inline-flex lg:inline-flex px-2 items-center justify-center ${
                  chatSide === 'left'
                    ? 'max-lg:landscape:border-l lg:border-l'
                    : 'max-lg:landscape:border-r lg:border-r'
                } border-zinc-200 dark:border-zinc-800/80 text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer shrink-0`}
                title={chatSide === 'left' ? 'Move chat to right side' : 'Move chat to left side'}
                aria-label={chatSide === 'left' ? 'Move chat to right side' : 'Move chat to left side'}
              >
                {chatSide === 'left' ? (
                  <ChevronRight className="w-3.5 h-3.5" />
                ) : (
                  <ChevronLeft className="w-3.5 h-3.5" />
                )}
              </button>
              <button
                onClick={() => setRightTab('chat')}
                className={`flex-1 min-w-0 overflow-hidden whitespace-nowrap px-1 py-2.5 max-lg:landscape:py-1.5 inline-flex items-center justify-center gap-1.5 border-b-2 transition-colors cursor-pointer ${
                  rightTab === 'chat'
                    ? 'border-sky-500 dark:border-sky-400 text-zinc-900 dark:text-white'
                    : 'border-transparent text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">DGG Chat</span>
              </button>
              <button
                onClick={() => {
                  setRightTab('chapters');
                  setChatSettingsOpen(false);
                }}
                className={`flex-1 min-w-0 overflow-hidden whitespace-nowrap px-1 py-2.5 max-lg:landscape:py-1.5 inline-flex items-center justify-center gap-1.5 border-b-2 transition-colors cursor-pointer ${
                  rightTab === 'chapters'
                    ? 'border-sky-500 dark:border-sky-400 text-zinc-900 dark:text-white'
                    : 'border-transparent text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
                }`}
              >
                <ListVideo className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">Chapters ({vod.chapters.length})</span>
                {syncingChapters ? (
                  <span
                    className="inline-flex text-sky-500 dark:text-sky-400"
                    title="Checking LWOD archive for chapters…"
                  >
                    <Loader2 className="w-3 h-3 animate-spin" />
                  </span>
                ) : incompleteLwod ? (
                  <span
                    className="inline-flex text-zinc-400 dark:text-zinc-500"
                    title={
                      vod.isLive
                        ? 'LWOD in progress — chapters auto-refresh every 5 min'
                        : `LWOD chapters currently end at ${formatHMS(incompleteLwod.coveredUntilSec)}`
                    }
                  >
                    <Clock className="w-3 h-3" />
                  </span>
                ) : null}
              </button>
              <button
                ref={chatSettingsBtnRef}
                type="button"
                onClick={() => {
                  if (rightTab !== 'chat') {
                    setRightTab('chat');
                    setChatSettingsOpen(true);
                  } else {
                    setChatSettingsOpen((v) => !v);
                  }
                }}
                className={`px-2.5 inline-flex items-center justify-center border-l ${
                  chatSide === 'left'
                    ? 'max-lg:landscape:border-l-0 max-lg:landscape:border-r lg:border-l-0 lg:border-r'
                    : ''
                } border-zinc-200 dark:border-zinc-800/80 transition-colors cursor-pointer shrink-0 ${
                  chatSettingsOpen && rightTab === 'chat'
                    ? 'bg-zinc-200 text-zinc-900 dark:bg-zinc-700 dark:text-white'
                    : 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-800'
                }`}
                title="Chat settings"
                aria-label="Chat settings"
              >
                <Settings className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div className="flex-1 min-h-0">
            <div className={isCustomVod || rightTab === 'chat' ? 'h-full' : 'hidden'}>
              <ChatReplay
                vodId={vod.id}
                vodDate={vod.date}
                chatStartMs={vod.chatStartMs}
                onReplayOrigin={setReplayOrigin}
                startTimeSource={vod.startTimeSource}
                manualOffsetSec={vod.manualOffsetSec}
                hasPersonalSync={Boolean(vod.hasPersonalSync)}
                currentTimeSec={currentTimeSec}
                timeGaps={chatTimeGaps}
                isPlaying={isPlaying}
                isAdmin={Boolean(user?.isAdmin) && !isCustomVod}
                settingsOpen={chatSettingsOpen}
                onSettingsOpenChange={setChatSettingsOpen}
                externalSettingsBtnRef={chatSettingsBtnRef}
                hideInternalSettingsButton={!isCustomVod}
                chatSide={chatSide}
                onToggleChatSide={toggleChatSide}
                onSeekToTime={handleSeek}
                onSaveSync={handleSaveSync}
              />
            </div>
            {/* Reopen with playback following and no filters hiding the current chapter. */}
            {!isCustomVod && rightTab === 'chapters' && (
              <div className="h-full">
                <ChapterList
                  key={vod.id}
                  chapters={vodChapters}
                  activeIdx={activeChapterIdx}
                  incompleteLwod={incompleteLwod}
                  isLive={Boolean(vod.isLive)}
                  lwodUrl={vod.sheetUrl}
                  isOpen={!theaterMode}
                  onSeek={handleChapterSeek}
                />
              </div>
            )}
          </div>
        </aside>
        )}
      </div>
      {isResizingChat && <div className="fixed inset-0 z-50 cursor-col-resize select-none" />}
      {isTvMode && (
        <TvWatchOverlay
          title={vod.title}
          isPlaying={isPlaying}
          currentTimeSec={currentTimeSec}
          durationSec={effectiveDurationSec}
          isLive={Boolean(vod.isLive)}
          onGoLive={() => playerRef.current?.goLive?.()}
          onCatchUp={() => playerRef.current?.cycleCatchUp?.()}
          chapters={vodChapters}
          activeChapterIdx={activeChapterIdx}
          chatVisible={tvChatVisible}
          onToggleChat={() => setTvChatVisible((v) => !v)}
          chatSide={chatSide}
          onToggleChatSide={toggleChatSide}
          tvChatLayout={tvChatLayout}
          onChangeTvChatLayout={updateTvChatLayout}
          onChatEditModeChange={setTvChatEditing}
          onTogglePlay={() => {
            if (isPlaying) playerRef.current?.pause?.();
            else playerRef.current?.play?.();
          }}
          onSeekBy={(delta) => {
            const cur = playerRef.current?.getCurrentTime?.() ?? currentTimeSec;
            const max = effectiveDurationSec > 0 ? effectiveDurationSec : Number.POSITIVE_INFINITY;
            const next = Math.max(0, Math.min(max, cur + delta));
            handleSeek(next);
          }}
          onSeekTo={handleSeek}
          playbackRate={playerRef.current?.getPlaybackRate?.() ?? tvPlaybackRate}
          onSelectPlaybackRate={(rate) => {
            playerRef.current?.setPlaybackRate?.(rate);
            setTvPlaybackRate(rate);
          }}
          qualityState={tvQualityState}
          onSelectQuality={(id) => {
            playerRef.current?.setQuality?.(id);
          }}
          canSwitchSource={Boolean(vod.source === 'youtube' && vod.linkedKick)}
          activeSourceLabel={preferKick ? 'Kick' : 'YouTube'}
          otherSourceLabel={preferKick ? 'YouTube' : 'Kick'}
          onSwitchSource={() => switchPlayer(!preferKick)}
          chatDelaySec={vod.manualOffsetSec ?? defaults.chatDelaySec}
          onNudgeChatDelay={(delta) => {
            const cur = vod.manualOffsetSec ?? defaults.chatDelaySec;
            void handleSaveSync({ manualOffsetSec: Math.max(-3600, Math.min(3600, cur + delta)) });
          }}
          onResetChatDelay={() => {
            void handleSaveSync({ manualOffsetSec: defaults.chatDelaySec, clearManual: true });
          }}
          canToggleCaptions={Boolean(vod.source === 'youtube' && !preferKick)}
          onToggleCaptions={() => playerRef.current?.toggleCaptions?.()}
          onBackToHome={() => navigate('/')}
        />
      )}
    </div>
  );
}
