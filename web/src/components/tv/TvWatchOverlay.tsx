import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  Clock,
  FastForward,
  Gauge,
  Layers,
  ListVideo,
  MessageSquare,
  MessageSquareOff,
  Move,
  Pause,
  Play,
  Radio,
  RotateCcw,
  RotateCw,
  Settings,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Subtitles,
} from 'lucide-react';
import type { Chapter, UserPreferences } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useTvKeyHandler, useTvMode } from '../../context/TvModeContext';
import { formatHMS } from '../../lib/format';
import { LIVE_TOLERANCE_SEC } from '../../lib/livePlayback';
import { KickLogo, YouTubeLogo } from '../BrandLogos';
import { findActiveChapterIndex } from '../chapters/ChapterPanel';
import type { PlayerQualityState } from '../player/types';

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 1.75, 2];
export const TV_CHAT_WIDTH_OPTIONS = [20, 24, 28, 32, 36, 42] as const;
export const TV_CHAT_OPACITY_OPTIONS = [0, 25, 45, 65, 85] as const;
export const TV_CHAT_FONT_OPTIONS: { key: 'xs' | 'sm' | 'md' | 'lg' | 'xl'; label: string; px: number }[] = [
  { key: 'xs', label: 'XS', px: 9 },
  { key: 'sm', label: 'Small', px: 11 },
  { key: 'md', label: 'Normal', px: 13 },
  { key: 'lg', label: 'Large', px: 15 },
  { key: 'xl', label: 'XL', px: 18 },
];

export type TvChatMode = 'side' | 'overlay';
export type TvChatFontSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';
export type TvChatAnchor =
  | 'right-center'
  | 'right-bottom'
  | 'bottom-center'
  | 'left-bottom'
  | 'left-center'
  | 'left-top'
  | 'top-center'
  | 'right-top';

export const TV_CHAT_ANCHOR_RING: { key: TvChatAnchor; label: string }[] = [
  { key: 'right-center', label: 'Right Edge' },
  { key: 'right-bottom', label: 'Bottom-Right' },
  { key: 'bottom-center', label: 'Bottom Edge' },
  { key: 'left-bottom', label: 'Bottom-Left' },
  { key: 'left-center', label: 'Left Edge' },
  { key: 'left-top', label: 'Top-Left' },
  { key: 'top-center', label: 'Top Edge' },
  { key: 'right-top', label: 'Top-Right' },
];

export const TV_CHAT_SIZE_STEPS = [20, 25, 30, 35, 40, 50] as const;

export interface TvChatLayoutSettings {
  mode: TvChatMode;
  anchor: TvChatAnchor;
  sizePct: number; // width % (15..85)
  heightPct: number; // height % in overlay mode (6..100, where 6% ≈ 1 line)
  overlayOpacityPct: number;
  fontSize: TvChatFontSize;
}

const LS_TV_CHAT_LAYOUT = 'omnivods:tv-chat-layout:v3';

export const DEFAULT_TV_CHAT_LAYOUT: TvChatLayoutSettings = {
  mode: 'overlay',
  anchor: 'right-center',
  sizePct: 28,
  heightPct: 60,
  overlayOpacityPct: 45,
  fontSize: 'md',
};

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback;
}

export function readTvChatLayout(): TvChatLayoutSettings {
  try {
    const raw = window.localStorage.getItem(LS_TV_CHAT_LAYOUT);
    if (raw) {
      const p = JSON.parse(raw);
      const validAnchor = TV_CHAT_ANCHOR_RING.some((a) => a.key === p.anchor)
        ? (p.anchor as TvChatAnchor)
        : 'right-center';
      return {
        mode: p.mode === 'side' ? 'side' : 'overlay',
        anchor: validAnchor,
        sizePct: clampInt(p.sizePct, 15, 85, 28),
        heightPct: clampInt(p.heightPct, 6, 100, 60),
        overlayOpacityPct: TV_CHAT_OPACITY_OPTIONS.includes(p.overlayOpacityPct) ? p.overlayOpacityPct : 45,
        fontSize: ['xs', 'sm', 'md', 'lg', 'xl'].includes(p.fontSize) ? p.fontSize : 'md',
      };
    }
  } catch {
    // ignore storage errors
  }
  return { ...DEFAULT_TV_CHAT_LAYOUT };
}

export function computeTvOverlayBoxStyle(layout: TvChatLayoutSettings): Record<string, string> {
  const w = `${layout.sizePct}vw`;
  const h = `${layout.heightPct}vh`;

  switch (layout.anchor) {
    case 'right-center':
      return layout.heightPct >= 98
        ? { right: '0px', top: '0px', bottom: '0px', width: w }
        : { right: '0px', top: '50%', transform: 'translateY(-50%)', width: w, height: h };
    case 'right-bottom':
      return { right: '0px', bottom: '0px', width: w, height: h };
    case 'bottom-center':
      return { left: '50%', bottom: '0px', transform: 'translateX(-50%)', width: w, height: h };
    case 'left-bottom':
      return { left: '0px', bottom: '0px', width: w, height: h };
    case 'left-center':
      return layout.heightPct >= 98
        ? { left: '0px', top: '0px', bottom: '0px', width: w }
        : { left: '0px', top: '50%', transform: 'translateY(-50%)', width: w, height: h };
    case 'left-top':
      return { left: '0px', top: '0px', width: w, height: h };
    case 'top-center':
      return { left: '50%', top: '0px', transform: 'translateX(-50%)', width: w, height: h };
    case 'right-top':
      return { right: '0px', top: '0px', width: w, height: h };
  }
}

export function writeTvChatLayout(next: TvChatLayoutSettings) {
  try {
    window.localStorage.setItem(LS_TV_CHAT_LAYOUT, JSON.stringify(next));
  } catch {
    // ignore
  }
}

export interface TvWatchOverlayProps {
  title: string;
  isPlaying: boolean;
  currentTimeSec: number;
  durationSec: number;
  isLive?: boolean;
  onGoLive?: () => void;
  onCatchUp?: () => void;
  chapters: Chapter[];
  activeChapterIdx: number;
  chatVisible: boolean;
  onToggleChat: () => void;
  chatSide: 'left' | 'right';
  onToggleChatSide: () => void;
  tvChatLayout: TvChatLayoutSettings;
  onChangeTvChatLayout: (patch: Partial<TvChatLayoutSettings>) => void;
  onChatEditModeChange?: (editing: boolean) => void;
  onTogglePlay: () => void;
  onSeekBy: (deltaSec: number) => void;
  onSeekTo: (seconds: number) => void;
  playbackRate: number;
  onSelectPlaybackRate: (rate: number) => void;
  qualityState?: PlayerQualityState | null;
  onSelectQuality?: (id: string) => void;
  canSwitchSource: boolean;
  activeSourceLabel: string;
  otherSourceLabel: string;
  onSwitchSource: () => void;
  chatDelaySec: number;
  onNudgeChatDelay: (deltaSec: number) => void;
  onResetChatDelay: () => void;
  canToggleCaptions: boolean;
  onToggleCaptions: () => void;
  onBackToHome: () => void;
}

interface BarAction {
  id: string;
  label: string;
  sublabel?: string;
  icon: ReactNode;
  active?: boolean;
  onSelect: () => void;
}

type ActivePanel = 'none' | 'speed' | 'quality' | 'chapters' | 'chat_settings' | 'chat_edit';
type BarFocusRow = 'seekbar' | 'actions';

export function TvWatchOverlay({
  title,
  isPlaying,
  currentTimeSec,
  durationSec,
  isLive = false,
  onGoLive,
  onCatchUp,
  chapters,
  activeChapterIdx,
  chatVisible,
  onToggleChat,
  chatSide,
  onToggleChatSide,
  tvChatLayout,
  onChangeTvChatLayout,
  onChatEditModeChange,
  onTogglePlay,
  onSeekBy,
  onSeekTo,
  playbackRate,
  onSelectPlaybackRate,
  qualityState = null,
  onSelectQuality,
  canSwitchSource,
  activeSourceLabel,
  otherSourceLabel,
  onSwitchSource,
  chatDelaySec,
  onNudgeChatDelay,
  onResetChatDelay,
  canToggleCaptions,
  onToggleCaptions,
  onBackToHome,
}: TvWatchOverlayProps) {
  const { isTvMode, setKeepScreenOn } = useTvMode();
  const { preferences, defaults, updatePreferences } = useAuth();

  const [barOpen, setBarOpen] = useState(false);
  const [barRow, setBarRow] = useState<BarFocusRow>('actions');
  const [barFocusedIdx, setBarFocusedIdx] = useState(0);
  const [scrubTimeSec, setScrubTimeSec] = useState<number | null>(null);
  const [panel, setPanel] = useState<ActivePanel>('none');
  const [preciseEdit, setPreciseEdit] = useState(false);
  const [speedIdx, setSpeedIdx] = useState(() => {
    const found = SPEED_OPTIONS.findIndex((r) => Math.abs(r - playbackRate) < 0.01);
    return found >= 0 ? found : 1;
  });
  const [qualityIdx, setQualityIdx] = useState(0);
  const [chapterIdx, setChapterIdx] = useState(0);
  const [chatSettingIdx, setChatSettingIdx] = useState(0);
  const [chatResetFlash, setChatResetFlash] = useState(false);
  const [centerFeedback, setCenterFeedback] = useState<
    | { kind: 'play' }
    | { kind: 'pause' }
    | { kind: 'seek'; delta: number; targetSec?: number }
    | null
  >(null);

  const autoHideRef = useRef<number | null>(null);
  const centerBadgeTimerRef = useRef<number | null>(null);
  const scrubCommitTimerRef = useRef<number | null>(null);
  const quickSeekAccumRef = useRef<number>(0);
  const quickSeekBaseRef = useRef<number | null>(null);
  const quickSeekTimerRef = useRef<number | null>(null);
  const currentTimeSecRef = useRef(currentTimeSec);
  currentTimeSecRef.current = currentTimeSec;
  const durationSecRef = useRef(durationSec);
  durationSecRef.current = durationSec;
  const chapterRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const chatSettingRefs = useRef<(HTMLDivElement | null)[]>([]);

  const hideDggBadges = preferences.hideDggBadges ?? true;
  const showTimestamps = preferences.showTimestamps ?? defaults.chatShowTimestamps;
  const highlightDestiny = preferences.highlightDestiny ?? defaults.chatHighlightDestiny;
  const hideNsfw = preferences.hideNsfw ?? defaults.chatHideNsfw;
  const hideNsfl = preferences.hideNsfl ?? defaults.chatHideNsfl;

  const updatePref = useCallback(
    (patch: Partial<UserPreferences>) => {
      void updatePreferences(patch);
    },
    [updatePreferences]
  );

  const scheduleAutoHide = useCallback((ms = 5500) => {
    if (autoHideRef.current !== null) window.clearTimeout(autoHideRef.current);
    autoHideRef.current = window.setTimeout(() => {
      setBarOpen(false);
      setScrubTimeSec(null);
    }, ms);
  }, []);

  const clearAutoHide = useCallback(() => {
    if (autoHideRef.current !== null) {
      window.clearTimeout(autoHideRef.current);
      autoHideRef.current = null;
    }
  }, []);

  const openBar = useCallback(
    (initialRow: BarFocusRow = 'actions') => {
      setBarRow(initialRow);
      setScrubTimeSec(null);
      setBarOpen(true);
      scheduleAutoHide();
    },
    [scheduleAutoHide]
  );

  const flashCenterFeedback = useCallback(
    (
      feedback: { kind: 'play' } | { kind: 'pause' } | { kind: 'seek'; delta: number; targetSec?: number },
      ms = 850
    ) => {
      setCenterFeedback(feedback);
      if (centerBadgeTimerRef.current !== null) window.clearTimeout(centerBadgeTimerRef.current);
      centerBadgeTimerRef.current = window.setTimeout(() => setCenterFeedback(null), ms);
    },
    []
  );

  const queueQuickSeek = useCallback(
    (stepSec: number) => {
      if (quickSeekBaseRef.current === null) {
        quickSeekBaseRef.current = currentTimeSecRef.current;
      }
      const nextDelta = quickSeekAccumRef.current + stepSec;
      quickSeekAccumRef.current = nextDelta;
      const dur = durationSecRef.current;
      const max = dur > 0 ? dur : Number.POSITIVE_INFINITY;
      const targetSec = Math.max(0, Math.min(max, quickSeekBaseRef.current + nextDelta));

      flashCenterFeedback({ kind: 'seek', delta: nextDelta, targetSec }, 1200);

      if (quickSeekTimerRef.current !== null) window.clearTimeout(quickSeekTimerRef.current);
      quickSeekTimerRef.current = window.setTimeout(() => {
        const finalBase = quickSeekBaseRef.current;
        const finalDelta = quickSeekAccumRef.current;
        quickSeekBaseRef.current = null;
        quickSeekAccumRef.current = 0;
        quickSeekTimerRef.current = null;
        if (finalBase !== null && finalDelta !== 0) {
          const finalDur = durationSecRef.current;
          const finalMax = finalDur > 0 ? finalDur : Number.POSITIVE_INFINITY;
          const finalTarget = Math.max(0, Math.min(finalMax, finalBase + finalDelta));
          onSeekTo(finalTarget);
        }
      }, 750);
    },
    [flashCenterFeedback, onSeekTo]
  );

  useEffect(() => {
    if (!isTvMode) return;
    setKeepScreenOn(isPlaying);
    return () => setKeepScreenOn(false);
  }, [isTvMode, isPlaying, setKeepScreenOn]);

  useEffect(() => {
    return () => {
      clearAutoHide();
      if (centerBadgeTimerRef.current !== null) window.clearTimeout(centerBadgeTimerRef.current);
      if (scrubCommitTimerRef.current !== null) window.clearTimeout(scrubCommitTimerRef.current);
      if (quickSeekTimerRef.current !== null) window.clearTimeout(quickSeekTimerRef.current);
    };
  }, [clearAutoHide]);

  useEffect(() => {
    onChatEditModeChange?.(panel === 'chat_edit');
    return () => onChatEditModeChange?.(false);
  }, [panel, onChatEditModeChange]);

  // Browser-only (?tv=1) test shortcuts: 'c' toggles Modify Chat, 'o' cycles Side/Overlay/Off.
  useEffect(() => {
    if (window.OmniVodsTV) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target as HTMLElement | null)?.isContentEditable) return;
      const k = e.key.toLowerCase();
      if (k === 'c') {
        e.preventDefault();
        if (!chatVisible) onToggleChat();
        setPreciseEdit(false);
        setBarOpen(false);
        setPanel((p) => (p === 'chat_edit' ? 'none' : 'chat_edit'));
      } else if (k === 'o') {
        e.preventDefault();
        if (!chatVisible) {
          onChangeTvChatLayout({ mode: 'side' });
          onToggleChat();
        } else if (tvChatLayout.mode === 'side') {
          onChangeTvChatLayout({ mode: 'overlay' });
        } else {
          onToggleChat();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [chatVisible, tvChatLayout.mode, onToggleChat, onChangeTvChatLayout]);

  useEffect(() => {
    if (panel !== 'none') {
      clearAutoHide();
    } else if (barOpen) {
      scheduleAutoHide();
    }
  }, [panel, barOpen, clearAutoHide, scheduleAutoHide]);

  useEffect(() => {
    if (panel !== 'chapters') return;
    chapterRefs.current[chapterIdx]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [panel, chapterIdx]);

  useEffect(() => {
    if (panel !== 'chat_settings') return;
    chatSettingRefs.current[chatSettingIdx]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [panel, chatSettingIdx]);

  const behindLiveSec = isLive && durationSec > 0 ? Math.max(0, durationSec - currentTimeSec) : 0;
  const atLive = isLive && behindLiveSec <= LIVE_TOLERANCE_SEC;

  const prevChapter = activeChapterIdx > 0 ? chapters[activeChapterIdx - 1] : null;
  const nextChapter = activeChapterIdx >= 0 && activeChapterIdx + 1 < chapters.length
    ? chapters[activeChapterIdx + 1]
    : activeChapterIdx < 0 && chapters.length > 0
      ? chapters[0]
      : null;

  const actions = useMemo<BarAction[]>(() => {
    const list: BarAction[] = [
      {
        id: 'play',
        label: isPlaying ? 'Pause' : 'Play',
        icon: isPlaying ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5 ml-0.5" />,
        onSelect: () => {
          onTogglePlay();
          scheduleAutoHide();
        },
      },
    ];

    if (isLive && !atLive) {
      list.push({
        id: 'go_live',
        label: 'Go Live',
        icon: <Radio className="w-5 h-5" />,
        onSelect: () => {
          onGoLive?.();
          scheduleAutoHide();
        },
      });
      list.push({
        id: 'catch_up',
        label: 'Catch Up',
        sublabel: playbackRate > 1 ? `${playbackRate}x until live` : '1.5x until live',
        icon: <FastForward className="w-5 h-5" />,
        active: playbackRate > 1,
        onSelect: () => {
          onCatchUp?.();
          scheduleAutoHide();
        },
      });
    }

    if (chapters.length > 0) {
      list.push({
        id: 'prev_chapter',
        label: 'Prev Chapter',
        sublabel: prevChapter ? prevChapter.topic || prevChapter.subject : 'Start',
        icon: <SkipBack className="w-5 h-5" />,
        onSelect: () => {
          onSeekTo(prevChapter ? prevChapter.startSec : 0);
          scheduleAutoHide();
        },
      });
      list.push({
        id: 'next_chapter',
        label: 'Next Chapter',
        sublabel: nextChapter ? nextChapter.topic || nextChapter.subject : 'End',
        icon: <SkipForward className="w-5 h-5" />,
        onSelect: () => {
          if (nextChapter) onSeekTo(nextChapter.startSec);
          scheduleAutoHide();
        },
      });
      list.push({
        id: 'chapters',
        label: 'Chapters',
        sublabel: String(chapters.length),
        icon: <ListVideo className="w-5 h-5" />,
        active: panel === 'chapters',
        onSelect: () => {
          setChapterIdx(activeChapterIdx >= 0 ? activeChapterIdx : 0);
          setPanel('chapters');
        },
      });
    }

    list.push({
      id: 'chat',
      label: !chatVisible
        ? 'Chat: Off'
        : tvChatLayout.mode === 'overlay'
          ? 'Chat: Overlay'
          : 'Chat: Side',
      sublabel: !chatVisible
        ? 'Click for Side-by-Side'
        : tvChatLayout.mode === 'side'
          ? 'Click for Overlay'
          : 'Click to Hide',
      icon: !chatVisible ? (
        <MessageSquareOff className="w-5 h-5" />
      ) : tvChatLayout.mode === 'overlay' ? (
        <Layers className="w-5 h-5" />
      ) : (
        <MessageSquare className="w-5 h-5" />
      ),
      active: chatVisible,
      onSelect: () => {
        if (!chatVisible) {
          onChangeTvChatLayout({ mode: 'side' });
          onToggleChat();
        } else if (tvChatLayout.mode === 'side') {
          onChangeTvChatLayout({ mode: 'overlay' });
        } else {
          onToggleChat();
        }
        scheduleAutoHide();
      },
    });

    if (chatVisible) {
      const anchorLabel =
        TV_CHAT_ANCHOR_RING.find((a) => a.key === tvChatLayout.anchor)?.label ?? 'Right Edge';
      list.push({
        id: 'chat_edit',
        label: 'Chat Size & Position',
        sublabel:
          tvChatLayout.mode === 'overlay'
            ? `${anchorLabel} · ${tvChatLayout.sizePct}%`
            : `${tvChatLayout.sizePct}%`,
        icon: <Move className="w-5 h-5" />,
        active: panel === 'chat_edit',
        onSelect: () => {
          setPreciseEdit(false);
          setBarOpen(false);
          setPanel('chat_edit');
        },
      });
    }

    list.push({
      id: 'chat_settings',
      label: 'Chat Settings',
      sublabel: chatDelaySec !== 0 ? `${chatDelaySec > 0 ? '+' : ''}${chatDelaySec}s` : undefined,
      icon: <SlidersHorizontal className="w-5 h-5" />,
      active: panel === 'chat_settings',
      onSelect: () => {
        setChatSettingIdx(0);
        setPanel('chat_settings');
      },
    });

    list.push({
      id: 'speed',
      label: 'Speed',
      sublabel: `${playbackRate}x`,
      icon: <Gauge className="w-5 h-5" />,
      active: panel === 'speed',
      onSelect: () => {
        const found = SPEED_OPTIONS.findIndex((r) => Math.abs(r - playbackRate) < 0.01);
        setSpeedIdx(found >= 0 ? found : 1);
        setPanel('speed');
      },
    });

    if (qualityState && qualityState.options.length > 1 && onSelectQuality) {
      list.push({
        id: 'quality',
        label: 'Quality',
        sublabel: qualityState.activeLabel,
        icon: <Settings className="w-5 h-5" />,
        active: panel === 'quality',
        onSelect: () => {
          const found = qualityState.options.findIndex((o) => o.id === qualityState.selectedId);
          setQualityIdx(found >= 0 ? found : 0);
          setPanel('quality');
        },
      });
    }

    if (canSwitchSource) {
      list.push({
        id: 'source',
        label: `Switch to ${otherSourceLabel}`,
        sublabel: `Now: ${activeSourceLabel}`,
        icon:
          otherSourceLabel === 'Kick' ? (
            <KickLogo className="w-5 h-5" />
          ) : (
            <YouTubeLogo className="w-5 h-5" />
          ),
        onSelect: () => {
          onSwitchSource();
          setBarOpen(false);
        },
      });
    }

    if (canToggleCaptions) {
      list.push({
        id: 'captions',
        label: 'Captions',
        icon: <Subtitles className="w-5 h-5" />,
        onSelect: () => {
          onToggleCaptions();
          scheduleAutoHide();
        },
      });
    }

    list.push({
      id: 'back',
      label: 'Library',
      icon: <ArrowLeft className="w-5 h-5" />,
      onSelect: onBackToHome,
    });

    return list;
  }, [
    isPlaying,
    isLive,
    atLive,
    onGoLive,
    onCatchUp,
    chapters.length,
    prevChapter,
    nextChapter,
    activeChapterIdx,
    chatVisible,
    tvChatLayout.mode,
    tvChatLayout.anchor,
    tvChatLayout.sizePct,
    panel,
    chatDelaySec,
    playbackRate,
    qualityState,
    onSelectQuality,
    canSwitchSource,
    activeSourceLabel,
    otherSourceLabel,
    canToggleCaptions,
    onTogglePlay,
    onSeekTo,
    onToggleChat,
    onChangeTvChatLayout,
    onSwitchSource,
    onToggleCaptions,
    onBackToHome,
    scheduleAutoHide,
  ]);

  useEffect(() => {
    if (barFocusedIdx >= actions.length) {
      setBarFocusedIdx(Math.max(0, actions.length - 1));
    }
  }, [actions.length, barFocusedIdx]);

  const chatSettingRows = useMemo(
    () => [
      {
        id: 'fontSize',
        label: 'Chat Text Size',
        value: TV_CHAT_FONT_OPTIONS.find((f) => f.key === tvChatLayout.fontSize)?.label ?? 'Normal',
        onLeft: () => {
          const i = TV_CHAT_FONT_OPTIONS.findIndex((f) => f.key === tvChatLayout.fontSize);
          onChangeTvChatLayout({ fontSize: TV_CHAT_FONT_OPTIONS[Math.max(0, i - 1)].key });
        },
        onRight: () => {
          const i = TV_CHAT_FONT_OPTIONS.findIndex((f) => f.key === tvChatLayout.fontSize);
          onChangeTvChatLayout({ fontSize: TV_CHAT_FONT_OPTIONS[Math.min(TV_CHAT_FONT_OPTIONS.length - 1, i + 1)].key });
        },
        onSelect: () => {
          const i = TV_CHAT_FONT_OPTIONS.findIndex((f) => f.key === tvChatLayout.fontSize);
          onChangeTvChatLayout({ fontSize: TV_CHAT_FONT_OPTIONS[(i + 1) % TV_CHAT_FONT_OPTIONS.length].key });
        },
      },
      {
        id: 'opacity',
        label: 'Overlay Background',
        value: tvChatLayout.overlayOpacityPct === 0 ? 'Clear (0%)' : `${tvChatLayout.overlayOpacityPct}%`,
        hint: '◀ More transparent · ▶ Darker',
        onLeft: () => {
          const i = TV_CHAT_OPACITY_OPTIONS.indexOf(
            tvChatLayout.overlayOpacityPct as (typeof TV_CHAT_OPACITY_OPTIONS)[number]
          );
          const next = TV_CHAT_OPACITY_OPTIONS[Math.max(0, (i < 0 ? 2 : i) - 1)];
          onChangeTvChatLayout({ overlayOpacityPct: next });
        },
        onRight: () => {
          const i = TV_CHAT_OPACITY_OPTIONS.indexOf(
            tvChatLayout.overlayOpacityPct as (typeof TV_CHAT_OPACITY_OPTIONS)[number]
          );
          const next = TV_CHAT_OPACITY_OPTIONS[Math.min(TV_CHAT_OPACITY_OPTIONS.length - 1, (i < 0 ? 2 : i) + 1)];
          onChangeTvChatLayout({ overlayOpacityPct: next });
        },
        onSelect: () => {
          const i = TV_CHAT_OPACITY_OPTIONS.indexOf(
            tvChatLayout.overlayOpacityPct as (typeof TV_CHAT_OPACITY_OPTIONS)[number]
          );
          const next = TV_CHAT_OPACITY_OPTIONS[((i < 0 ? 2 : i) + 1) % TV_CHAT_OPACITY_OPTIONS.length];
          onChangeTvChatLayout({ overlayOpacityPct: next });
        },
      },
      {
        id: 'delay',
        label: 'Chat Sync Offset',
        value: `${chatDelaySec >= 0 ? '+' : ''}${chatDelaySec}s`,
        hint: '◀ -1s · ▶ +1s · OK Reset',
        onLeft: () => onNudgeChatDelay(-1),
        onRight: () => onNudgeChatDelay(1),
        onSelect: () => onResetChatDelay(),
      },
      {
        id: 'delay5',
        label: 'Coarse Sync (±5s)',
        value: 'Jump 5s',
        hint: '◀ -5s · ▶ +5s',
        onLeft: () => onNudgeChatDelay(-5),
        onRight: () => onNudgeChatDelay(5),
        onSelect: () => onNudgeChatDelay(5),
      },
      {
        id: 'timestamps',
        label: 'Show Timestamps',
        value: showTimestamps ? 'On' : 'Off',
        onLeft: () => updatePref({ showTimestamps: !showTimestamps }),
        onRight: () => updatePref({ showTimestamps: !showTimestamps }),
        onSelect: () => updatePref({ showTimestamps: !showTimestamps }),
      },
      {
        id: 'badges',
        label: 'Match DGG badge visibility',
        value: hideDggBadges ? 'On' : 'Off',
        onLeft: () => updatePref({ hideDggBadges: !hideDggBadges }),
        onRight: () => updatePref({ hideDggBadges: !hideDggBadges }),
        onSelect: () => updatePref({ hideDggBadges: !hideDggBadges }),
      },
      {
        id: 'highlight',
        label: 'Highlight Destiny',
        value: highlightDestiny ? 'On' : 'Off',
        onLeft: () => updatePref({ highlightDestiny: !highlightDestiny }),
        onRight: () => updatePref({ highlightDestiny: !highlightDestiny }),
        onSelect: () => updatePref({ highlightDestiny: !highlightDestiny }),
      },
      {
        id: 'nsfw',
        label: 'Hide NSFW Links',
        value: hideNsfw ? 'On' : 'Off',
        onLeft: () => updatePref({ hideNsfw: !hideNsfw }),
        onRight: () => updatePref({ hideNsfw: !hideNsfw }),
        onSelect: () => updatePref({ hideNsfw: !hideNsfw }),
      },
      {
        id: 'nsfl',
        label: 'Hide NSFL Links',
        value: hideNsfl ? 'On' : 'Off',
        onLeft: () => updatePref({ hideNsfl: !hideNsfl }),
        onRight: () => updatePref({ hideNsfl: !hideNsfl }),
        onSelect: () => updatePref({ hideNsfl: !hideNsfl }),
      },
      {
        id: 'reset',
        label: 'Reset Chat Settings',
        hint: 'Restore default layout, size, opacity & filters',
        value: chatResetFlash ? 'Reset!' : 'Reset',
        onLeft: () => {},
        onRight: () => {},
        onSelect: () => {
          onChangeTvChatLayout({ ...DEFAULT_TV_CHAT_LAYOUT });
          onResetChatDelay();
          updatePref({
            hideDggBadges: true,
            showTimestamps: defaults.chatShowTimestamps,
            highlightDestiny: defaults.chatHighlightDestiny,
            hideNsfw: defaults.chatHideNsfw,
            hideNsfl: defaults.chatHideNsfl,
          });
          setChatResetFlash(true);
          window.setTimeout(() => setChatResetFlash(false), 1500);
        },
      },
    ],
    [
      chatDelaySec,
      showTimestamps,
      hideDggBadges,
      highlightDestiny,
      hideNsfw,
      hideNsfl,
      tvChatLayout.fontSize,
      tvChatLayout.overlayOpacityPct,
      chatResetFlash,
      defaults,
      onNudgeChatDelay,
      onResetChatDelay,
      updatePref,
      onChangeTvChatLayout,
    ]
  );

  useTvKeyHandler(
    (action, isRepeat) => {
      // Dedicated media keys act directly without popping open the full bar
      if (action === 'play_pause') {
        onTogglePlay();
        flashCenterFeedback({ kind: isPlaying ? 'pause' : 'play' }, 750);
        return true;
      }
      if (action === 'play') {
        if (!isPlaying) onTogglePlay();
        flashCenterFeedback({ kind: 'play' }, 750);
        return true;
      }
      if (action === 'pause') {
        if (isPlaying) onTogglePlay();
        flashCenterFeedback({ kind: 'pause' }, 750);
        return true;
      }
      if (action === 'rewind') {
        queueQuickSeek(-10);
        return true;
      }
      if (action === 'fast_forward') {
        queueQuickSeek(10);
        return true;
      }

      // 1) Inline Speed Picker open
      if (panel === 'speed') {
        if (action === 'left') {
          setSpeedIdx((i) => Math.max(0, i - 1));
          return true;
        }
        if (action === 'right') {
          setSpeedIdx((i) => Math.min(SPEED_OPTIONS.length - 1, i + 1));
          return true;
        }
        if (action === 'select') {
          onSelectPlaybackRate(SPEED_OPTIONS[speedIdx]);
          setPanel('none');
          return true;
        }
        if (action === 'back' || action === 'down' || action === 'menu') {
          setPanel('none');
          return true;
        }
        return true;
      }

      // 1b) Inline Quality Picker open
      if (panel === 'quality') {
        const opts = qualityState?.options ?? [];
        if (opts.length === 0) {
          setPanel('none');
          return true;
        }
        if (action === 'left') {
          setQualityIdx((i) => Math.max(0, i - 1));
          return true;
        }
        if (action === 'right') {
          setQualityIdx((i) => Math.min(opts.length - 1, i + 1));
          return true;
        }
        if (action === 'select') {
          const chosen = opts[qualityIdx];
          if (chosen) onSelectQuality?.(chosen.id);
          setPanel('none');
          return true;
        }
        if (action === 'back' || action === 'down' || action === 'menu') {
          setPanel('none');
          return true;
        }
        return true;
      }

      // 2) Chapters Drawer open
      if (panel === 'chapters') {
        if (action === 'up') {
          setChapterIdx((i) => Math.max(0, i - 1));
          return true;
        }
        if (action === 'down') {
          setChapterIdx((i) => Math.min(chapters.length - 1, i + 1));
          return true;
        }
        if (action === 'select') {
          const ch = chapters[chapterIdx];
          if (ch) onSeekTo(ch.startSec);
          setPanel('none');
          setBarOpen(false);
          return true;
        }
        if (action === 'back' || action === 'left' || action === 'menu') {
          setPanel('none');
          return true;
        }
        return true;
      }

      // 3) Chat Settings Drawer open
      if (panel === 'chat_settings') {
        if (action === 'up') {
          setChatSettingIdx((i) => Math.max(0, i - 1));
          return true;
        }
        if (action === 'down') {
          setChatSettingIdx((i) => Math.min(chatSettingRows.length - 1, i + 1));
          return true;
        }
        if (action === 'left') {
          chatSettingRows[chatSettingIdx]?.onLeft();
          return true;
        }
        if (action === 'right') {
          chatSettingRows[chatSettingIdx]?.onRight();
          return true;
        }
        if (action === 'select') {
          chatSettingRows[chatSettingIdx]?.onSelect();
          return true;
        }
        if (action === 'back' || action === 'menu') {
          setPanel('none');
          return true;
        }
        return true;
      }

      // 3b) S0undTV-style Modify Chat:
      // Overlay default: ◀/▶ loops 8 edge/corner positions, ▲/▼ scales height (100% down to 1 line 6%), OK toggles Precise (◀/▶ Width, ▲/▼ Height)
      // Side-by-Side: ◀/▶ switches Left/Right side, ▲/▼ scales width, OK/Back finishes
      if (panel === 'chat_edit') {
        if (action === 'back') {
          setPreciseEdit(false);
          setPanel('none');
          return true;
        }
        if (action === 'select') {
          if (tvChatLayout.mode === 'overlay') {
            setPreciseEdit((p) => !p);
          } else {
            setPanel('none');
          }
          return true;
        }
        if (action === 'menu') {
          const i = TV_CHAT_OPACITY_OPTIONS.indexOf(
            tvChatLayout.overlayOpacityPct as (typeof TV_CHAT_OPACITY_OPTIONS)[number]
          );
          const next = TV_CHAT_OPACITY_OPTIONS[((i < 0 ? 2 : i) + 1) % TV_CHAT_OPACITY_OPTIONS.length];
          onChangeTvChatLayout({ overlayOpacityPct: next });
          return true;
        }

        if (tvChatLayout.mode === 'side') {
          if (action === 'left' || action === 'right') {
            onToggleChatSide();
            return true;
          }
          if (action === 'up' || action === 'down') {
            const idx = TV_CHAT_SIZE_STEPS.indexOf(tvChatLayout.sizePct as (typeof TV_CHAT_SIZE_STEPS)[number]);
            const cur = idx < 0 ? 2 : idx;
            const next =
              action === 'up'
                ? TV_CHAT_SIZE_STEPS[Math.min(TV_CHAT_SIZE_STEPS.length - 1, cur + 1)]
                : TV_CHAT_SIZE_STEPS[Math.max(0, cur - 1)];
            onChangeTvChatLayout({ sizePct: next });
            return true;
          }
          return true;
        }

        // Overlay mode
        if (preciseEdit) {
          if (action === 'left' || action === 'right') {
            const step = isRepeat ? 6 : 3;
            const nextW = Math.min(85, Math.max(15, tvChatLayout.sizePct + (action === 'right' ? step : -step)));
            onChangeTvChatLayout({ sizePct: nextW });
            return true;
          }
          if (action === 'up' || action === 'down') {
            const step = isRepeat ? 10 : 5;
            const nextH = Math.min(100, Math.max(6, tvChatLayout.heightPct + (action === 'up' ? step : -step)));
            onChangeTvChatLayout({ heightPct: nextH });
            return true;
          }
          return true;
        }

        // Default Overlay mode: ◀/▶ loops all 8 edge/corner positions, ▲/▼ scales height from 100% down to 1 line (6%)
        if (action === 'left' || action === 'right') {
          const idx = TV_CHAT_ANCHOR_RING.findIndex((a) => a.key === tvChatLayout.anchor);
          const cur = idx < 0 ? 0 : idx;
          const delta = action === 'right' ? 1 : -1;
          const next =
            TV_CHAT_ANCHOR_RING[(cur + delta + TV_CHAT_ANCHOR_RING.length) % TV_CHAT_ANCHOR_RING.length];
          onChangeTvChatLayout({ anchor: next.key });
          return true;
        }
        if (action === 'up' || action === 'down') {
          const step = isRepeat ? 12 : 6;
          const nextH = Math.min(100, Math.max(6, tvChatLayout.heightPct + (action === 'up' ? step : -step)));
          onChangeTvChatLayout({ heightPct: nextH });
          return true;
        }
        return true;
      }

      // 4) SmartTube Bottom Player Bar open
      if (barOpen) {
        if (barRow === 'seekbar') {
          const base = scrubTimeSec ?? currentTimeSec;
          const max = durationSec > 0 ? durationSec : Number.POSITIVE_INFINITY;
          if (action === 'left' || action === 'right') {
            const dir = action === 'left' ? -1 : 1;
            if (!isRepeat && scrubTimeSec === null) {
              // Single tap: instant ±15s seek
              const next = Math.max(0, Math.min(max, currentTimeSec + dir * 15));
              onSeekTo(next);
            } else {
              // Held / long-press: preview scrub in ±60s steps, commit ~380ms after release
              const step = isRepeat ? 60 : 15;
              const next = Math.max(0, Math.min(max, base + dir * step));
              setScrubTimeSec(next);
              if (scrubCommitTimerRef.current !== null) window.clearTimeout(scrubCommitTimerRef.current);
              scrubCommitTimerRef.current = window.setTimeout(() => {
                onSeekTo(next);
                setScrubTimeSec(null);
                scrubCommitTimerRef.current = null;
              }, 380);
            }
            scheduleAutoHide();
            return true;
          }
          if (action === 'select') {
            if (scrubCommitTimerRef.current !== null) {
              window.clearTimeout(scrubCommitTimerRef.current);
              scrubCommitTimerRef.current = null;
            }
            if (scrubTimeSec !== null) {
              onSeekTo(scrubTimeSec);
              setScrubTimeSec(null);
            } else {
              onTogglePlay();
            }
            scheduleAutoHide();
            return true;
          }
          if (action === 'down') {
            if (scrubCommitTimerRef.current !== null) {
              window.clearTimeout(scrubCommitTimerRef.current);
              scrubCommitTimerRef.current = null;
            }
            if (scrubTimeSec !== null) {
              onSeekTo(scrubTimeSec);
              setScrubTimeSec(null);
            }
            setBarRow('actions');
            scheduleAutoHide();
            return true;
          }
          if (action === 'back' || action === 'menu' || action === 'up') {
            if (scrubCommitTimerRef.current !== null) {
              window.clearTimeout(scrubCommitTimerRef.current);
              scrubCommitTimerRef.current = null;
            }
            setBarOpen(false);
            setScrubTimeSec(null);
            return true;
          }
          return true;
        }

        // Row 1: Action Icons
        if (action === 'left') {
          setBarFocusedIdx((i) => (i - 1 + actions.length) % actions.length);
          scheduleAutoHide();
          return true;
        }
        if (action === 'right') {
          setBarFocusedIdx((i) => (i + 1) % actions.length);
          scheduleAutoHide();
          return true;
        }
        if (action === 'up') {
          setBarRow('seekbar');
          setScrubTimeSec(null);
          scheduleAutoHide();
          return true;
        }
        if (action === 'select') {
          actions[barFocusedIdx]?.onSelect();
          return true;
        }
        if (action === 'back' || action === 'down' || action === 'menu') {
          setBarOpen(false);
          return true;
        }
        return true;
      }

      // 5) Bar hidden (watching video): OK opens bar (Play/Pause focused); ±10s accumulates until release
      switch (action) {
        case 'select':
          openBar('actions');
          return true;
        case 'left':
          queueQuickSeek(-10);
          return true;
        case 'right':
          queueQuickSeek(10);
          return true;
        case 'up':
          openBar('seekbar');
          return true;
        case 'down':
        case 'menu':
          openBar('actions');
          return true;
        case 'back':
          onBackToHome();
          return true;
      }
      return false;
    },
    isTvMode
  );

  if (!isTvMode) return null;

  const displayTimeSec = barRow === 'seekbar' && scrubTimeSec !== null ? scrubTimeSec : currentTimeSec;
  const displayChapterIdx =
    barRow === 'seekbar' && scrubTimeSec !== null
      ? findActiveChapterIndex(chapters, scrubTimeSec)
      : activeChapterIdx;
  const activeChapter = displayChapterIdx >= 0 ? chapters[displayChapterIdx] : null;
  const displayAtLive = isLive && durationSec > 0 && durationSec - displayTimeSec <= LIVE_TOLERANCE_SEC;
  const pct = displayAtLive ? 100 : durationSec > 0 ? Math.min(100, Math.max(0, (displayTimeSec / durationSec) * 100)) : 0;
  const seekbarFocused = barOpen && panel === 'none' && barRow === 'seekbar';

  return (
    <>
      {/* Player-styled center feedback indicator for silent Play/Pause & ±10s seek */}
      {centerFeedback && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center">
          {centerFeedback.kind === 'seek' ? (
            <div className="inline-flex flex-col items-center gap-0.5 px-6 py-3 rounded-2xl bg-black/80 border border-white/15 backdrop-blur-md text-white shadow-2xl">
              <div className="inline-flex items-center gap-2.5 text-xl font-semibold">
                {centerFeedback.delta < 0 ? (
                  <RotateCcw className="w-6 h-6 text-sky-400" />
                ) : (
                  <RotateCw className="w-6 h-6 text-sky-400" />
                )}
                <span className="font-mono tabular-nums">
                  {centerFeedback.delta > 0 ? `+${centerFeedback.delta}s` : `${centerFeedback.delta}s`}
                </span>
              </div>
              {centerFeedback.targetSec !== undefined && (
                <div className="font-mono text-xs text-zinc-300 tabular-nums">
                  {formatHMS(centerFeedback.targetSec)}
                </div>
              )}
            </div>
          ) : (
            <div className="w-20 h-20 rounded-full bg-black/75 border border-white/15 backdrop-blur-md flex items-center justify-center shadow-2xl">
              {centerFeedback.kind === 'play' ? (
                <Play className="w-9 h-9 fill-white text-white ml-1" />
              ) : (
                <Pause className="w-9 h-9 fill-white text-white" />
              )}
            </div>
          )}
        </div>
      )}

      {/* S0undTV-style Modify Chat Visual Guide Overlay */}
      {panel === 'chat_edit' && (
        <div className="pointer-events-none fixed inset-0 z-50 flex flex-col items-center justify-between py-12 px-10 text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.95)]">
          <div className="text-center">
            <div className="text-3xl font-bold tracking-tight">Modify Chat</div>
            <div className="mt-1.5 inline-flex items-center gap-2 px-3 py-1 rounded-full bg-black/65 border border-white/15 text-xs font-mono text-sky-300">
              <span>
                {tvChatLayout.mode === 'overlay'
                  ? TV_CHAT_ANCHOR_RING.find((a) => a.key === tvChatLayout.anchor)?.label ?? 'Right Edge'
                  : chatSide === 'left'
                    ? 'Left Sidebar'
                    : 'Right Sidebar'}
              </span>
              <span>·</span>
              <span>
                W {tvChatLayout.sizePct}%{tvChatLayout.mode === 'overlay' ? ` × H ${tvChatLayout.heightPct}%` : ''}
              </span>
              {tvChatLayout.mode === 'overlay' && (
                <>
                  <span>·</span>
                  <span>BG {tvChatLayout.overlayOpacityPct}%</span>
                </>
              )}
            </div>
          </div>

          <div className="w-full max-w-3xl flex items-center justify-between gap-8">
            <div className="flex flex-col items-center gap-1 bg-black/55 backdrop-blur-sm rounded-2xl px-6 py-4 border border-white/15">
              <div className="text-3xl font-black tracking-widest">◀ ▶</div>
              <div className="text-base font-bold uppercase tracking-wider text-sky-300">
                {tvChatLayout.mode === 'overlay' ? (preciseEdit ? 'Width' : 'Position') : 'Side'}
              </div>
            </div>

            <div className="text-center bg-black/55 backdrop-blur-sm rounded-2xl px-5 py-3 border border-white/15">
              <div className="text-sm font-semibold">Finish editing with [BACK]</div>
              {tvChatLayout.mode === 'overlay' && (
                <div className="text-xs text-zinc-300 mt-1">Menu: Cycle background opacity</div>
              )}
            </div>

            <div className="flex flex-col items-center gap-1 bg-black/55 backdrop-blur-sm rounded-2xl px-6 py-4 border border-white/15">
              <div className="text-3xl font-black leading-none">▲</div>
              <div className="text-base font-bold uppercase tracking-wider text-sky-300">
                {tvChatLayout.mode === 'overlay' ? (preciseEdit ? 'Height' : 'Size') : 'Width'}
              </div>
              <div className="text-3xl font-black leading-none">▼</div>
            </div>
          </div>

          <div className="bg-black/60 backdrop-blur-sm rounded-2xl px-6 py-3 border border-white/15 text-center">
            {tvChatLayout.mode === 'overlay' ? (
              <div className="text-sm font-semibold">
                Press <span className="text-sky-300">[CENTER / OK]</span> to switch to{' '}
                {preciseEdit ? 'POSITION & SIZE' : 'HEIGHT & WIDTH'}
              </div>
            ) : (
              <div className="text-sm font-semibold">
                Press <span className="text-sky-300">[CENTER / OK]</span> or [BACK] to finish
              </div>
            )}
          </div>
        </div>
      )}

      {/* Chapters Side Drawer */}
      {panel === 'chapters' && (
        <div className="fixed inset-y-0 right-0 z-50 w-[440px] max-w-[90vw] bg-[#101319]/95 backdrop-blur-md border-l border-zinc-700/80 shadow-2xl flex flex-col p-6 text-zinc-100">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2.5">
              <ListVideo className="w-5 h-5 text-sky-400" />
              <h2 className="text-lg font-semibold">Chapters ({chapters.length})</h2>
            </div>
            <span className="text-xs text-zinc-400">Back to close</span>
          </div>
          <div className="flex-1 overflow-y-auto space-y-2 px-2 py-1.5">
            {chapters.map((ch, idx) => {
              const focused = idx === chapterIdx;
              const isCurrent = idx === activeChapterIdx;
              return (
                <button
                  key={`${ch.id}-${ch.startSec}`}
                  ref={(el) => {
                    chapterRefs.current[idx] = el;
                  }}
                  type="button"
                  onClick={() => {
                    onSeekTo(ch.startSec);
                    setPanel('none');
                  }}
                  className={`w-full flex items-center gap-3 px-3.5 py-3 rounded-xl text-left ${
                    focused
                      ? 'bg-sky-500 text-white ring-2 ring-sky-200'
                      : isCurrent
                        ? 'bg-sky-500/20 border border-sky-500/50 text-sky-100'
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
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium truncate">{ch.topic || ch.subject}</div>
                    {ch.subject && ch.topic && (
                      <div className={`text-xs truncate ${focused ? 'text-sky-100' : 'text-zinc-400'}`}>
                        {ch.subject}
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Chat Settings Side Drawer */}
      {panel === 'chat_settings' && (
        <div className="fixed inset-y-0 right-0 z-50 w-[440px] max-w-[90vw] bg-[#101319]/95 backdrop-blur-md border-l border-zinc-700/80 shadow-2xl flex flex-col p-6 text-zinc-100">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2.5">
              <SlidersHorizontal className="w-5 h-5 text-sky-400" />
              <h2 className="text-lg font-semibold">Chat Settings</h2>
            </div>
            <span className="text-xs text-zinc-400">◀/▶ adjust · Back close</span>
          </div>
          <div className="flex-1 overflow-y-auto space-y-2.5 px-2 py-1.5">
            {chatSettingRows.map((row, idx) => {
              const focused = idx === chatSettingIdx;
              return (
                <div
                  key={row.id}
                  ref={(el) => {
                    chatSettingRefs.current[idx] = el;
                  }}
                  onClick={() => row.onSelect()}
                  className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl cursor-pointer ${
                    focused
                      ? 'bg-sky-500 text-white ring-2 ring-sky-200'
                      : row.id === 'reset'
                        ? 'bg-red-500/15 border border-red-500/35 text-red-200'
                        : 'bg-zinc-800/80 text-zinc-200'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium">{row.label}</div>
                    {row.hint && (
                      <div className={`text-xs ${focused ? 'text-sky-100' : 'text-zinc-400'}`}>{row.hint}</div>
                    )}
                  </div>
                  <span
                    className={`font-mono text-sm font-semibold px-2.5 py-1 rounded-lg shrink-0 ${
                      focused ? 'bg-black/25 text-white' : 'bg-zinc-900 text-sky-300'
                    }`}
                  >
                    {row.value}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* SmartTube-style Unified Bottom Player Bar */}
      {barOpen && (
        <div className="fixed left-0 right-0 bottom-0 z-40 bg-gradient-to-t from-black/95 via-black/80 to-transparent px-8 pb-6 pt-20 text-white">
          {/* Inline Speed Picker pill row right above the bar */}
          {panel === 'speed' && (
            <div className="mb-4 flex items-center gap-2 bg-[#12161f]/95 border border-zinc-700/80 rounded-2xl p-2 w-fit shadow-2xl">
              <span className="text-xs font-medium text-zinc-400 px-2.5 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" /> Speed
              </span>
              {SPEED_OPTIONS.map((rate, idx) => {
                const focused = idx === speedIdx;
                const current = Math.abs(rate - playbackRate) < 0.01;
                return (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => {
                      onSelectPlaybackRate(rate);
                      setPanel('none');
                    }}
                    className={`px-4 py-2 rounded-xl text-sm font-semibold transition-all ${
                      focused
                        ? 'bg-sky-500 text-white ring-2 ring-sky-300 scale-105'
                        : current
                          ? 'bg-sky-500/25 text-sky-300'
                          : 'bg-zinc-800 text-zinc-200'
                    }`}
                  >
                    {rate}x
                  </button>
                );
              })}
            </div>
          )}

          {/* Inline Quality Picker pill row right above the bar */}
          {panel === 'quality' && qualityState && qualityState.options.length > 1 && (
            <div className="mb-4 flex items-center gap-2 flex-wrap bg-[#12161f]/95 border border-zinc-700/80 rounded-2xl p-2 w-fit max-w-full shadow-2xl">
              <span className="text-xs font-medium text-zinc-400 px-2.5 flex items-center gap-1.5">
                <Settings className="w-3.5 h-3.5" /> Quality
              </span>
              {qualityState.options.map((opt, idx) => {
                const focused = idx === qualityIdx;
                const current = opt.id === qualityState.selectedId;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      onSelectQuality?.(opt.id);
                      setPanel('none');
                    }}
                    className={`px-4 py-2 rounded-xl text-sm font-semibold transition-all ${
                      focused
                        ? 'bg-sky-500 text-white ring-2 ring-sky-300 scale-105'
                        : current
                          ? 'bg-sky-500/25 text-sky-300'
                          : 'bg-zinc-800 text-zinc-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          )}

          {/* Title + Active/Scrubbed Chapter + Time */}
          <div className="flex items-end justify-between gap-6 mb-3">
            <div className="min-w-0">
              <div className="text-base font-semibold truncate drop-shadow">{title}</div>
              {activeChapter && (
                <div className="text-sm text-sky-300 truncate mt-0.5">
                  {activeChapter.topic || activeChapter.subject}
                </div>
              )}
            </div>
            <div className="flex items-center gap-2.5 shrink-0 font-mono text-sm">
              <span
                className={`px-2.5 py-1 rounded-lg ${
                  seekbarFocused ? 'bg-sky-500 text-white font-semibold' : 'bg-white/10'
                }`}
              >
                {!isLive
                  ? `${formatHMS(displayTimeSec)} / ${formatHMS(durationSec)}`
                  : displayAtLive
                    ? 'LIVE'
                    : `LIVE -${formatHMS(durationSec - displayTimeSec)}`}
              </span>
              {playbackRate !== 1 && (
                <span className="px-2.5 py-1 rounded-lg bg-sky-500/30 text-sky-200">{playbackRate}x</span>
              )}
            </div>
          </div>

          {/* Row 0: Focusable Chapter-Segmented Seekbar */}
          <div className="relative py-2 mb-1">
            {seekbarFocused && (
              <div className="text-[11px] text-sky-300 mb-1.5 font-medium">
                ◀/▶ Tap ±15s · Hold to scrub ±60s · ▼ Buttons
              </div>
            )}
            <div
              className={`relative w-full rounded-full overflow-visible transition-all ${
                seekbarFocused ? 'h-3 bg-white/30 ring-2 ring-sky-400/70' : 'h-2 bg-white/20'
              }`}
            >
              <div
                className="h-full rounded-full bg-sky-400 transition-all duration-100"
                style={{ width: `${pct}%` }}
              />
              {durationSec > 0 &&
                chapters.map((ch) => {
                  const left = (ch.startSec / durationSec) * 100;
                  if (left <= 0 || left >= 100) return null;
                  return (
                    <span
                      key={`tick-${ch.id}-${ch.startSec}`}
                      className="absolute inset-y-0 w-[2px] bg-black/80"
                      style={{ left: `${left}%` }}
                    />
                  );
                })}
              {/* Glowing scrub thumb when seekbar is focused */}
              {seekbarFocused && (
                <span
                  className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-5 h-5 rounded-full bg-white ring-4 ring-sky-400 shadow-lg"
                  style={{ left: `${pct}%` }}
                />
              )}
            </div>
          </div>

          {/* Row 1: SmartTube-style Compact Circular Icon Row (label shown only on focused button) */}
          <div className="flex items-center gap-3 pt-7">
            {actions.map((act, idx) => {
              const focused = panel === 'none' && barRow === 'actions' && idx === barFocusedIdx;
              const tooltipText = act.sublabel ? `${act.label} · ${act.sublabel}` : act.label;
              return (
                <div key={act.id} className="relative flex flex-col items-center shrink-0">
                  {focused && (
                    <div className="pointer-events-none absolute -top-9 left-1/2 -translate-x-1/2 px-2.5 py-1 rounded-lg bg-zinc-900/95 border border-sky-400/50 text-white text-xs font-semibold whitespace-nowrap shadow-xl">
                      {tooltipText}
                    </div>
                  )}
                  <button
                    type="button"
                    aria-label={tooltipText}
                    onClick={act.onSelect}
                    className={`w-11 h-11 rounded-full flex items-center justify-center transition-all cursor-pointer ${
                      focused
                        ? 'bg-sky-500 text-white ring-2 ring-sky-200 scale-115 shadow-lg shadow-sky-500/40'
                        : act.active
                          ? 'bg-white/25 text-white border border-white/30'
                          : 'bg-white/10 text-zinc-200 border border-white/10'
                    }`}
                  >
                    {act.icon}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
}
