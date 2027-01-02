import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  FastForward,
  Gauge,
  Layers,
  ListVideo,
  MessageSquare,
  MessageSquareOff,
  Move,
  Radio,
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
import { KickMark, YouTubeMark } from '../BrandLogos';
import { findActiveChapterIndex } from '../chapters/ChapterPanel';
import { PlayEye } from '../Eye';
import type { PlayerQualityState } from '../player/types';
import { TvActionRow, type TvAction } from './TvActionRow';
import { TvChatEditGuide } from './TvChatEditGuide';
import { TvDrawer, TvSettingRows, type TvSettingRow } from './TvDrawer';
import { TvTimeline } from './TvTimeline';
import {
  DEFAULT_TV_CHAT_LAYOUT,
  TV_CHAT_ANCHOR_RING,
  TV_CHAT_FONT_OPTIONS,
  TV_CHAT_OPACITY_OPTIONS,
  TV_CHAT_SIZE_STEPS,
  type TvChatLayoutSettings,
} from './tvChatLayout';
import { tvFocus, tvOn, tvRest } from './tvStyles';
import { useTvSeek } from './useTvSeek';

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 1.75, 2];
/** The bar opens on the button used last for this long. After that it opens on play. */
const REMEMBER_BUTTON_MS = 10_000;
/** The players report play and pause late. Until then the screen shows what the viewer asked for. */
const PLAY_REPORT_MS = 1500;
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
  onSetPlaying: (play: boolean) => void;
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

type ActivePanel = 'none' | 'speed' | 'quality' | 'chapters' | 'chat_settings' | 'chat_edit';
type BarFocusRow = 'seekbar' | 'actions';

export function TvWatchOverlay({
  title,
  isPlaying: reportedPlaying,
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
  onSetPlaying,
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
  // By name, because buttons come and go while the bar is open.
  const [barFocusedId, setBarFocusedId] = useState('play');
  const barClosedAtRef = useRef(0);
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
  const [playFlash, setPlayFlash] = useState(false);
  const [askedPlaying, setAskedPlaying] = useState<boolean | null>(null);
  const isPlaying = askedPlaying ?? reportedPlaying;
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const seek = useTvSeek({ currentTimeSec, durationSec, onSeekTo });
  const cancelSeek = seek.cancel;

  const autoHideRef = useRef<number | null>(null);
  const playFlashTimerRef = useRef<number | undefined>(undefined);
  const askedPlayingTimerRef = useRef<number | undefined>(undefined);
  const chapterRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const hideDggBadges = preferences.hideDggBadges ?? true;
  const showTimestamps = preferences.showTimestamps ?? defaults.chatShowTimestamps;
  const highlightDestiny = preferences.highlightDestiny ?? defaults.chatHighlightDestiny;
  const hideNsfw = preferences.hideNsfw ?? defaults.chatHideNsfw;
  const hideNsfl = preferences.hideNsfl ?? defaults.chatHideNsfl;
  const hideSpoilers = preferences.hideSpoilers ?? false;

  const updatePref = useCallback(
    (patch: Partial<UserPreferences>) => {
      void updatePreferences(patch);
    },
    [updatePreferences]
  );

  const scheduleAutoHide = useCallback((ms = 5500) => {
    if (autoHideRef.current !== null) window.clearTimeout(autoHideRef.current);
    autoHideRef.current = window.setTimeout(() => setBarOpen(false), ms);
  }, []);

  const clearAutoHide = useCallback(() => {
    if (autoHideRef.current !== null) {
      window.clearTimeout(autoHideRef.current);
      autoHideRef.current = null;
    }
  }, []);

  const openBar = useCallback(
    (initialRow: BarFocusRow = 'actions') => {
      if (Date.now() - barClosedAtRef.current > REMEMBER_BUTTON_MS) setBarFocusedId('play');
      setBarRow(initialRow);
      setBarOpen(true);
      scheduleAutoHide();
    },
    [scheduleAutoHide]
  );

  useEffect(() => {
    if (!barOpen) return;
    return () => {
      barClosedAtRef.current = Date.now();
    };
  }, [barOpen]);

  const setPlaying = useCallback(
    (play: boolean, flash = false) => {
      // A second press can come before the page is drawn again.
      isPlayingRef.current = play;
      setAskedPlaying(play);
      onSetPlaying(play);
      window.clearTimeout(askedPlayingTimerRef.current);
      askedPlayingTimerRef.current = window.setTimeout(() => setAskedPlaying(null), PLAY_REPORT_MS);
      if (!flash) return;
      setPlayFlash(true);
      window.clearTimeout(playFlashTimerRef.current);
      playFlashTimerRef.current = window.setTimeout(() => setPlayFlash(false), 750);
    },
    [onSetPlaying]
  );

  const jumpTo = useCallback(
    (sec: number) => {
      cancelSeek();
      onSeekTo(sec);
    },
    [cancelSeek, onSeekTo]
  );

  useEffect(() => {
    if (!isTvMode) return;
    setKeepScreenOn(isPlaying);
    return () => setKeepScreenOn(false);
  }, [isTvMode, isPlaying, setKeepScreenOn]);

  useEffect(() => {
    return () => {
      clearAutoHide();
      window.clearTimeout(playFlashTimerRef.current);
      window.clearTimeout(askedPlayingTimerRef.current);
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
    chapterRefs.current[chapterIdx]?.scrollIntoView({ block: 'nearest' });
  }, [panel, chapterIdx]);

  const behindLiveSec = isLive && durationSec > 0 ? Math.max(0, durationSec - currentTimeSec) : 0;
  const atLive = isLive && behindLiveSec <= LIVE_TOLERANCE_SEC;

  const prevChapter = activeChapterIdx > 0 ? chapters[activeChapterIdx - 1] : null;
  const nextChapter = activeChapterIdx >= 0 && activeChapterIdx + 1 < chapters.length
    ? chapters[activeChapterIdx + 1]
    : activeChapterIdx < 0 && chapters.length > 0
      ? chapters[0]
      : null;

  const actions = useMemo<TvAction[]>(() => {
    const list: TvAction[] = [
      {
        id: 'play',
        label: isPlaying ? 'Pause' : 'Play',
        icon: <PlayEye playing={isPlaying} className="w-12 h-9" />,
        onSelect: () => {
          setPlaying(!isPlayingRef.current);
          scheduleAutoHide();
        },
      },
    ];

    if (isLive && !atLive) {
      list.push({
        id: 'go_live',
        label: 'Go Live',
        icon: <Radio className="w-6 h-6" />,
        onSelect: () => {
          onGoLive?.();
          scheduleAutoHide();
        },
      });
      list.push({
        id: 'catch_up',
        label: 'Catch Up',
        sublabel: playbackRate > 1 ? `${playbackRate}x until live` : '1.5x until live',
        icon: <FastForward className="w-6 h-6" />,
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
        icon: <SkipBack className="w-6 h-6" />,
        onSelect: () => {
          jumpTo(prevChapter ? prevChapter.startSec : 0);
          scheduleAutoHide();
        },
      });
      list.push({
        id: 'next_chapter',
        label: 'Next Chapter',
        sublabel: nextChapter ? nextChapter.topic || nextChapter.subject : 'End',
        icon: <SkipForward className="w-6 h-6" />,
        onSelect: () => {
          if (nextChapter) jumpTo(nextChapter.startSec);
          scheduleAutoHide();
        },
      });
      list.push({
        id: 'chapters',
        label: 'Chapters',
        sublabel: String(chapters.length),
        icon: <ListVideo className="w-6 h-6" />,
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
        ? 'OK for side by side'
        : tvChatLayout.mode === 'side'
          ? 'OK for overlay'
          : 'OK to hide',
      icon: !chatVisible ? (
        <MessageSquareOff className="w-6 h-6" />
      ) : tvChatLayout.mode === 'overlay' ? (
        <Layers className="w-6 h-6" />
      ) : (
        <MessageSquare className="w-6 h-6" />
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
        icon: <Move className="w-6 h-6" />,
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
      icon: <SlidersHorizontal className="w-6 h-6" />,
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
      icon: <Gauge className="w-6 h-6" />,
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
        icon: <Settings className="w-6 h-6" />,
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
            <KickMark className="w-5 h-5" />
          ) : (
            <YouTubeMark className="w-6 h-5" />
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
        icon: <Subtitles className="w-6 h-6" />,
        onSelect: () => {
          onToggleCaptions();
          scheduleAutoHide();
        },
      });
    }

    list.push({
      id: 'back',
      label: 'Library',
      icon: <ArrowLeft className="w-6 h-6" />,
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
    setPlaying,
    jumpTo,
    onToggleChat,
    onChangeTvChatLayout,
    onSwitchSource,
    onToggleCaptions,
    onBackToHome,
    scheduleAutoHide,
  ]);

  const barFocusedIdx = Math.max(0, actions.findIndex((act) => act.id === barFocusedId));

  const chatSettingRows = useMemo<TvSettingRow[]>(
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
        id: 'spoilers',
        label: 'Hide Spoilers',
        value: hideSpoilers ? 'On' : 'Off',
        onLeft: () => updatePref({ hideSpoilers: !hideSpoilers }),
        onRight: () => updatePref({ hideSpoilers: !hideSpoilers }),
        onSelect: () => updatePref({ hideSpoilers: !hideSpoilers }),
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
            hideSpoilers: false,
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
      hideSpoilers,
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
      // A held key would press the button again and again.
      if (isRepeat && ['select', 'back', 'menu', 'play_pause', 'play', 'pause'].includes(action)) return true;

      // The media keys work everywhere and leave the bar as it is
      if (action === 'play_pause' || action === 'play' || action === 'pause') {
        setPlaying(action === 'play_pause' ? !isPlayingRef.current : action === 'play', true);
        return true;
      }
      if (action === 'rewind' || action === 'fast_forward') {
        seek.skip(action === 'rewind' ? -1 : 1, 10, isRepeat);
        if (barOpen) scheduleAutoHide();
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
          if (ch) jumpTo(ch.startSec);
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
        scheduleAutoHide();
        if (action === 'back' || action === 'menu') {
          setBarOpen(false);
          return true;
        }
        if (barRow === 'seekbar') {
          if (action === 'left' || action === 'right') {
            seek.skip(action === 'left' ? -1 : 1, 15, isRepeat);
          } else if (action === 'select') {
            if (!seek.commit()) setPlaying(!isPlayingRef.current);
          } else if (action === 'down') {
            seek.commit();
            setBarRow('actions');
          }
          return true;
        }

        // Row 1: buttons
        if (action === 'left' || action === 'right') {
          const step = action === 'left' ? -1 : 1;
          setBarFocusedId((id) => {
            const idx = Math.max(0, actions.findIndex((act) => act.id === id));
            return actions[(idx + step + actions.length) % actions.length].id;
          });
        } else if (action === 'up') {
          setBarRow('seekbar');
        } else if (action === 'select') {
          actions[barFocusedIdx]?.onSelect();
        }
        return true;
      }

      // 5) Bar hidden (watching video): OK opens the bar on play and pause, the arrows skip
      switch (action) {
        case 'select':
          openBar('actions');
          return true;
        case 'left':
          seek.skip(-1, 10, isRepeat);
          return true;
        case 'right':
          seek.skip(1, 10, isRepeat);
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

  const displayTimeSec = seek.preview?.targetSec ?? currentTimeSec;
  const displayChapterIdx = seek.preview ? findActiveChapterIndex(chapters, displayTimeSec) : activeChapterIdx;
  const seekbarFocused = barOpen && panel === 'none' && barRow === 'seekbar';

  return (
    <>
      {playFlash && !barOpen && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center">
          <PlayEye playing={isPlaying} className="w-44 h-32" />
        </div>
      )}

      {panel === 'chat_edit' && <TvChatEditGuide layout={tvChatLayout} chatSide={chatSide} precise={preciseEdit} />}

      {panel === 'chapters' && (
        <TvDrawer icon={<ListVideo className="w-6 h-6" />} title={`Chapters (${chapters.length})`} hint="Back to close">
          {chapters.map((ch, idx) => {
            const focused = idx === chapterIdx;
            return (
              <button
                key={`${ch.id}-${ch.startSec}`}
                ref={(el) => {
                  chapterRefs.current[idx] = el;
                }}
                type="button"
                onClick={() => {
                  jumpTo(ch.startSec);
                  setPanel('none');
                }}
                className={`w-full flex items-baseline gap-3 px-4 py-3 rounded-2xl text-left ${
                  focused ? tvFocus : idx === activeChapterIdx ? tvOn : tvRest
                }`}
              >
                <span className={`w-16 tabular-nums font-semibold shrink-0 ${focused ? '' : 'text-sky-200'}`}>
                  {formatHMS(ch.startSec)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="font-semibold line-clamp-2 leading-snug">{ch.topic || ch.subject}</span>
                  {ch.subject && ch.topic && (
                    <span className={`block text-sm truncate ${focused ? 'opacity-80' : 'text-zinc-400'}`}>{ch.subject}</span>
                  )}
                </span>
              </button>
            );
          })}
        </TvDrawer>
      )}

      {panel === 'chat_settings' && (
        <TvDrawer icon={<SlidersHorizontal className="w-6 h-6" />} title="Chat Settings" hint="◀ ▶ change · Back to close">
          <TvSettingRows rows={chatSettingRows} focusedIdx={chatSettingIdx} />
        </TvDrawer>
      )}

      {/* Skipping with the bar closed only shows the line, so the picture stays free. */}
      {(barOpen || seek.preview) && (
        <div className="tv-bar">
          {barOpen && panel === 'speed' && (
            <OptionRow
              title="Speed"
              options={SPEED_OPTIONS.map((rate) => ({
                id: String(rate), label: `${rate}x`, current: Math.abs(rate - playbackRate) < 0.01,
              }))}
              focusedIdx={speedIdx}
              onSelect={(id) => {
                onSelectPlaybackRate(Number(id));
                setPanel('none');
              }}
            />
          )}
          {barOpen && panel === 'quality' && qualityState && (
            <OptionRow
              title="Quality"
              options={qualityState.options.map((opt) => ({
                id: opt.id, label: opt.label, current: opt.id === qualityState.selectedId,
              }))}
              focusedIdx={qualityIdx}
              onSelect={(id) => {
                onSelectQuality?.(id);
                setPanel('none');
              }}
            />
          )}
          <TvTimeline
            title={title}
            chapter={displayChapterIdx >= 0 ? chapters[displayChapterIdx] : null}
            chapters={chapters}
            timeSec={displayTimeSec}
            durationSec={durationSec}
            isLive={isLive}
            skippedSec={seek.preview?.deltaSec ?? null}
            playbackRate={playbackRate}
            focused={seekbarFocused || !barOpen}
          />
          {barOpen && (
            <div className="relative pt-11">
              {seekbarFocused && (
                <div className="absolute top-2 left-0 text-sm text-sky-200">
                  ◀ ▶ 15 seconds, hold to go faster · OK to {isPlaying ? 'pause' : 'play'}
                </div>
              )}
              <TvActionRow
                actions={actions}
                focusedIdx={panel === 'none' && barRow === 'actions' ? barFocusedIdx : -1}
              />
            </div>
          )}
        </div>
      )}
    </>
  );
}

function OptionRow({ title, options, focusedIdx, onSelect }: {
  title: string;
  options: { id: string; label: string; current: boolean }[];
  focusedIdx: number;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="mb-5 flex items-center gap-2 flex-wrap bg-menu rounded-3xl p-2.5 w-fit max-w-full shadow-2xl">
      <span className="font-semibold text-zinc-300 px-3">{title}</span>
      {options.map((opt, idx) => (
        <button
          key={opt.id}
          type="button"
          onClick={() => onSelect(opt.id)}
          className={`px-4 py-2 rounded-full font-semibold ${idx === focusedIdx ? tvFocus : opt.current ? tvOn : tvRest}`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}
