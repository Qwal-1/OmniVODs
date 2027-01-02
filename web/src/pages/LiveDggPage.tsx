import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Layers,
  MessageSquare,
  MessageSquareOff,
  Move,
  RefreshCw,
  SlidersHorizontal,
  Tv,
  Users,
} from 'lucide-react';
import type { UserPreferences } from '../api/client';
import { LiveDggChat } from '../components/chat/LiveDggChat';
import { TvActionRow, type TvAction } from '../components/tv/TvActionRow';
import { TvChatEditGuide } from '../components/tv/TvChatEditGuide';
import { TvDrawer, TvSettingRows, type TvSettingRow } from '../components/tv/TvDrawer';
import { tvField, tvFocus, tvOn, tvRest } from '../components/tv/tvStyles';
import {
  DEFAULT_TV_CHAT_LAYOUT,
  TV_CHAT_ANCHOR_RING,
  TV_CHAT_FONT_OPTIONS,
  TV_CHAT_OPACITY_OPTIONS,
  TV_CHAT_SIZE_STEPS,
  computeTvOverlayBoxStyle,
  readTvChatLayout,
  writeTvChatLayout,
  type TvChatLayoutSettings,
} from '../components/tv/tvChatLayout';
import { useAuth } from '../context/AuthContext';
import { useTvKeyHandler, useTvMode } from '../context/TvModeContext';
import {
  PLATFORM_LABELS,
  makeDggEmbed,
  normalizeDggPlatform,
  parseDggEmbedInput,
  type ParsedDggEmbed,
} from '../lib/dggEmbed';
import { useDggLiveFeed } from '../lib/dggLiveWs';

type LivePanel = 'none' | 'streams' | 'chat_settings' | 'chat_edit';

interface StreamOption {
  id: string;
  label: string;
  sublabel?: string;
  badge?: string;
  live?: boolean;
  previewUrl?: string;
  dggCount?: number;
  embed: ParsedDggEmbed | null; // null = No Embed (Chat Only)
}

export function LiveDggPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { isTvMode, setKeepScreenOn } = useTvMode();
  const { preferences, defaults, updatePreferences } = useAuth();

  const liveFeed = useDggLiveFeed();

  const [activeEmbed, setActiveEmbed] = useState<ParsedDggEmbed | null>(() => {
    const param = searchParams.get('embed');
    if (param === 'none') return null;
    return (param && parseDggEmbedInput(param)) || null;
  });
  const [customInput, setCustomInput] = useState('');
  const [customError, setCustomError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const embedIframeRef = useRef<HTMLIFrameElement | null>(null);
  const lastYtRecoveryAtRef = useRef(0);

  const [chatVisible, setChatVisible] = useState(true);
  const [chatSide, setChatSide] = useState<'left' | 'right'>('right');
  const [tvChatLayout, setTvChatLayout] = useState<TvChatLayoutSettings>(() => readTvChatLayout());

  const [barOpen, setBarOpen] = useState(false);
  const [barFocusedIdx, setBarFocusedIdx] = useState(0);
  const [panel, setPanel] = useState<LivePanel>(() => (searchParams.get('embed') ? 'none' : 'streams'));
  const [preciseEdit, setPreciseEdit] = useState(false);
  const [streamIdx, setStreamIdx] = useState(0);
  const [chatSettingIdx, setChatSettingIdx] = useState(0);
  const [chatResetFlash, setChatResetFlash] = useState(false);

  const autoHideRef = useRef<number | null>(null);
  const customInputRef = useRef<HTMLInputElement | null>(null);
  const streamRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const customFormRef = useRef<HTMLFormElement | null>(null);

  const updateTvChatLayout = useCallback((patch: Partial<TvChatLayoutSettings>) => {
    setTvChatLayout((prev) => {
      const next = { ...prev, ...patch };
      writeTvChatLayout(next);
      return next;
    });
  }, []);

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

  useEffect(() => {
    if (!isTvMode) return;
    setKeepScreenOn(true);
    return () => setKeepScreenOn(false);
  }, [isTvMode, setKeepScreenOn]);

  useEffect(() => {
    if (panel !== 'none') clearAutoHide();
    else if (barOpen) scheduleAutoHide();
  }, [panel, barOpen, clearAutoHide, scheduleAutoHide]);

  // Browser-only (?tv=1) test shortcuts: 'c' toggles Modify Chat, 'o' cycles Side/Overlay/Off.
  useEffect(() => {
    if (!isTvMode || window.OmniVodsTV) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target as HTMLElement | null)?.isContentEditable) return;
      const k = e.key.toLowerCase();
      if (k === 'c' && activeEmbed) {
        e.preventDefault();
        if (!chatVisible) setChatVisible(true);
        setPreciseEdit(false);
        setBarOpen(false);
        setPanel((p) => (p === 'chat_edit' ? 'none' : 'chat_edit'));
      } else if (k === 'o' && activeEmbed) {
        e.preventDefault();
        if (!chatVisible) {
          updateTvChatLayout({ mode: 'side' });
          setChatVisible(true);
        } else if (tvChatLayout.mode === 'side') {
          updateTvChatLayout({ mode: 'overlay' });
        } else {
          setChatVisible(false);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isTvMode, activeEmbed, chatVisible, tvChatLayout.mode, updateTvChatLayout]);

  // Build real-time list: No Embed (always available) -> Destiny live -> DGG Hosting -> DGG Top Embeds -> Fallback
  const streamOptions = useMemo<StreamOption[]>(() => {
    const list: StreamOption[] = [
      {
        id: 'no-embed',
        label: 'No Embed (Chat Only)',
        sublabel: 'Fullscreen live DGG chat',
        embed: null,
      },
    ];
    const seen = new Set<string>();
    const pushUnique = (opt: StreamOption) => {
      if (!opt.embed) return;
      if (seen.has(opt.embed.key)) return;
      seen.add(opt.embed.key);
      list.push(opt);
    };

    // 1) Destiny's own live streams
    for (const key of ['youtube', 'kick', 'rumble', 'twitch', 'facebook'] as const) {
      const s = liveFeed.streams[key];
      if (!s?.live) continue;
      const slug = s.id || (key === 'kick' ? 'destiny' : '');
      if (!slug) continue;
      pushUnique({
        id: `destiny-${key}`,
        label: `Destiny — ${PLATFORM_LABELS[key]}`,
        sublabel: s.status_text || 'LIVE',
        badge: 'DESTINY LIVE',
        live: true,
        previewUrl: s.preview || undefined,
        embed: makeDggEmbed(key, slug, `Destiny (${PLATFORM_LABELS[key]})`),
      });
    }

    // 2) Currently hosted stream on DGG
    if (liveFeed.hosting?.platform && liveFeed.hosting?.id) {
      const plat = normalizeDggPlatform(liveFeed.hosting.platform);
      if (plat) {
        const name = liveFeed.hosting.displayName || liveFeed.hosting.id;
        pushUnique({
          id: `hosting-${plat}-${liveFeed.hosting.id}`,
          label: `${name} (${PLATFORM_LABELS[plat]})`,
          sublabel: liveFeed.hosting.title || `#${plat}/${liveFeed.hosting.id}`,
          badge: 'HOSTED',
          live: Boolean(liveFeed.hosting.live),
          previewUrl: liveFeed.hosting.preview,
          embed: makeDggEmbed(plat, liveFeed.hosting.id, `${name} (${PLATFORM_LABELS[plat]})`),
        });
      }
    }

    // 3) DGG Top Embeds / Community Recommendations (linkers.ooo, angelthump, kick, twitch, youtube, etc.)
    const sortedEmbeds = [...liveFeed.embeds].sort((a, b) => (b.count || 0) - (a.count || 0));
    for (const item of sortedEmbeds) {
      const rawPlat = item.mediaItem?.identifier?.platform || item.platform;
      const rawId = item.mediaItem?.identifier?.mediaId || item.id;
      if (!rawPlat || !rawId) continue;
      const plat = normalizeDggPlatform(rawPlat);
      if (!plat) continue;
      const meta = item.mediaItem?.metadata;
      const name = meta?.displayName || rawId;
      pushUnique({
        id: `embed-${plat}-${rawId}`,
        label: `${name} · ${PLATFORM_LABELS[plat]}`,
        sublabel: meta?.title || `#${plat}/${rawId}`,
        live: Boolean(meta?.live),
        previewUrl: meta?.previewUrl,
        dggCount: item.count,
        embed: makeDggEmbed(plat, rawId, `${name} (${PLATFORM_LABELS[plat]})`),
      });
    }

    // 4) Always keep Destiny's Kick channel as a quick fallback
    pushUnique({
      id: 'destiny-kick-fallback',
      label: 'Destiny — Kick',
      sublabel: 'kick.com/destiny',
      embed: makeDggEmbed('kick', 'destiny', 'Destiny (Kick)'),
    });

    return list;
  }, [liveFeed.streams, liveFeed.hosting, liveFeed.embeds]);

  useEffect(() => {
    if (panel !== 'streams') return;
    if (streamIdx < streamOptions.length) {
      streamRefs.current[streamIdx]?.scrollIntoView({ block: 'nearest' });
    } else {
      customFormRef.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [panel, streamIdx, streamOptions.length]);

  const selectEmbed = useCallback(
    (embed: ParsedDggEmbed | null) => {
      setActiveEmbed(embed);
      if (embed === null) {
        setChatVisible(true);
        setSearchParams({ embed: 'none' }, { replace: true });
      } else {
        setSearchParams({ embed: embed.key }, { replace: true });
      }
      setPanel('none');
      setBarOpen(false);
    },
    [setSearchParams]
  );

  const handleCustomSubmit = () => {
    const parsed = parseDggEmbedInput(customInput);
    if (!parsed) {
      setCustomError('Enter #platform/slug (e.g. #kick/destiny, #twitch/name, #youtube/id, #rumble/id) or a stream URL.');
      return;
    }
    setCustomError(null);
    setCustomInput('');
    selectEmbed(parsed);
  };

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

  const actions = useMemo<TvAction[]>(
    () => [
      {
        id: 'streams',
        label: activeEmbed ? 'Switch Embed' : 'Choose Embed',
        pillLabel: activeEmbed ? 'Switch Embed' : 'Choose Embed',
        sublabel: activeEmbed ? activeEmbed.label : 'No Embed (Chat Only)',
        icon: <Tv className="w-6 h-6" />,
        active: panel === 'streams',
        onSelect: () => {
          const curIdx = streamOptions.findIndex((o) =>
            o.embed === null ? activeEmbed === null : o.embed.key === activeEmbed?.key
          );
          setStreamIdx(curIdx >= 0 ? curIdx : 0);
          setBarOpen(false);
          setPanel('streams');
        },
      },
      ...(activeEmbed
        ? [
            {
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
                  updateTvChatLayout({ mode: 'side' });
                  setChatVisible(true);
                } else if (tvChatLayout.mode === 'side') {
                  updateTvChatLayout({ mode: 'overlay' });
                } else {
                  setChatVisible(false);
                }
                scheduleAutoHide();
              },
            },
          ]
        : []),
      ...(activeEmbed && chatVisible
        ? [
            {
              id: 'chat_edit',
              label: 'Chat Size & Position',
              sublabel:
                tvChatLayout.mode === 'overlay'
                  ? `${TV_CHAT_ANCHOR_RING.find((a) => a.key === tvChatLayout.anchor)?.label ?? 'Right Edge'} · ${tvChatLayout.sizePct}%`
                  : `${tvChatLayout.sizePct}%`,
              icon: <Move className="w-6 h-6" />,
              active: panel === 'chat_edit',
              onSelect: () => {
                setPreciseEdit(false);
                setBarOpen(false);
                setPanel('chat_edit');
              },
            },
          ]
        : []),
      {
        id: 'chat_settings',
        label: 'Chat Settings',
        icon: <SlidersHorizontal className="w-6 h-6" />,
        active: panel === 'chat_settings',
        onSelect: () => {
          setChatSettingIdx(0);
          setPanel('chat_settings');
        },
      },
      ...(activeEmbed
        ? [
            {
              id: 'reload',
              label: 'Reload Stream',
              icon: <RefreshCw className="w-6 h-6" />,
              onSelect: () => {
                setReloadNonce((n) => n + 1);
                setBarOpen(false);
              },
            },
          ]
        : []),
      {
        id: 'back',
        label: 'Library',
        icon: <ArrowLeft className="w-6 h-6" />,
        onSelect: () => navigate('/'),
      },
    ],
    [
      activeEmbed,
      streamOptions,
      panel,
      chatVisible,
      tvChatLayout.mode,
      tvChatLayout.anchor,
      tvChatLayout.sizePct,
      updateTvChatLayout,
      scheduleAutoHide,
      navigate,
    ]
  );

  useEffect(() => {
    setBarFocusedIdx((i) => Math.min(i, Math.max(0, actions.length - 1)));
  }, [actions.length]);

  const chatSettingRows = useMemo<TvSettingRow[]>(
    () => [
      {
        id: 'fontSize',
        label: 'Chat Text Size',
        value: TV_CHAT_FONT_OPTIONS.find((f) => f.key === tvChatLayout.fontSize)?.label ?? 'Normal',
        onLeft: () => {
          const i = TV_CHAT_FONT_OPTIONS.findIndex((f) => f.key === tvChatLayout.fontSize);
          updateTvChatLayout({ fontSize: TV_CHAT_FONT_OPTIONS[Math.max(0, i - 1)].key });
        },
        onRight: () => {
          const i = TV_CHAT_FONT_OPTIONS.findIndex((f) => f.key === tvChatLayout.fontSize);
          updateTvChatLayout({ fontSize: TV_CHAT_FONT_OPTIONS[Math.min(TV_CHAT_FONT_OPTIONS.length - 1, i + 1)].key });
        },
        onSelect: () => {
          const i = TV_CHAT_FONT_OPTIONS.findIndex((f) => f.key === tvChatLayout.fontSize);
          updateTvChatLayout({ fontSize: TV_CHAT_FONT_OPTIONS[(i + 1) % TV_CHAT_FONT_OPTIONS.length].key });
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
          updateTvChatLayout({ overlayOpacityPct: TV_CHAT_OPACITY_OPTIONS[Math.max(0, (i < 0 ? 2 : i) - 1)] });
        },
        onRight: () => {
          const i = TV_CHAT_OPACITY_OPTIONS.indexOf(
            tvChatLayout.overlayOpacityPct as (typeof TV_CHAT_OPACITY_OPTIONS)[number]
          );
          updateTvChatLayout({
            overlayOpacityPct: TV_CHAT_OPACITY_OPTIONS[Math.min(TV_CHAT_OPACITY_OPTIONS.length - 1, (i < 0 ? 2 : i) + 1)],
          });
        },
        onSelect: () => {
          const i = TV_CHAT_OPACITY_OPTIONS.indexOf(
            tvChatLayout.overlayOpacityPct as (typeof TV_CHAT_OPACITY_OPTIONS)[number]
          );
          updateTvChatLayout({
            overlayOpacityPct: TV_CHAT_OPACITY_OPTIONS[((i < 0 ? 2 : i) + 1) % TV_CHAT_OPACITY_OPTIONS.length],
          });
        },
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
          updateTvChatLayout({ ...DEFAULT_TV_CHAT_LAYOUT });
          setChatSide('right');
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
      tvChatLayout.fontSize,
      tvChatLayout.overlayOpacityPct,
      showTimestamps,
      hideDggBadges,
      highlightDestiny,
      hideNsfw,
      hideNsfl,
      hideSpoilers,
      chatResetFlash,
      defaults,
      updateTvChatLayout,
      updatePref,
    ]
  );

  useTvKeyHandler(
    (action, isRepeat) => {
      // A held key would press the button again and again.
      if (isRepeat && ['select', 'back', 'menu'].includes(action)) return true;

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
          updateTvChatLayout({
            overlayOpacityPct: TV_CHAT_OPACITY_OPTIONS[((i < 0 ? 2 : i) + 1) % TV_CHAT_OPACITY_OPTIONS.length],
          });
          return true;
        }
        if (tvChatLayout.mode === 'side') {
          if (action === 'left' || action === 'right') {
            setChatSide((s) => (s === 'left' ? 'right' : 'left'));
            return true;
          }
          if (action === 'up' || action === 'down') {
            const idx = TV_CHAT_SIZE_STEPS.indexOf(tvChatLayout.sizePct as (typeof TV_CHAT_SIZE_STEPS)[number]);
            const cur = idx < 0 ? 2 : idx;
            const next =
              action === 'up'
                ? TV_CHAT_SIZE_STEPS[Math.min(TV_CHAT_SIZE_STEPS.length - 1, cur + 1)]
                : TV_CHAT_SIZE_STEPS[Math.max(0, cur - 1)];
            updateTvChatLayout({ sizePct: next });
            return true;
          }
          return true;
        }
        if (preciseEdit) {
          if (action === 'left' || action === 'right') {
            const step = isRepeat ? 6 : 3;
            updateTvChatLayout({
              sizePct: Math.min(85, Math.max(15, tvChatLayout.sizePct + (action === 'right' ? step : -step))),
            });
            return true;
          }
          if (action === 'up' || action === 'down') {
            const step = isRepeat ? 10 : 5;
            updateTvChatLayout({
              heightPct: Math.min(100, Math.max(6, tvChatLayout.heightPct + (action === 'up' ? step : -step))),
            });
            return true;
          }
          return true;
        }
        if (action === 'left' || action === 'right') {
          const idx = TV_CHAT_ANCHOR_RING.findIndex((a) => a.key === tvChatLayout.anchor);
          const cur = idx < 0 ? 0 : idx;
          const delta = action === 'right' ? 1 : -1;
          const next =
            TV_CHAT_ANCHOR_RING[(cur + delta + TV_CHAT_ANCHOR_RING.length) % TV_CHAT_ANCHOR_RING.length];
          updateTvChatLayout({ anchor: next.key });
          return true;
        }
        if (action === 'up' || action === 'down') {
          const step = isRepeat ? 12 : 6;
          updateTvChatLayout({
            heightPct: Math.min(100, Math.max(6, tvChatLayout.heightPct + (action === 'up' ? step : -step))),
          });
          return true;
        }
        return true;
      }

      if (panel === 'streams') {
        // Index 0..streamOptions.length-1 = streams, last index = custom input
        const total = streamOptions.length + 1;
        if (action === 'up') {
          setStreamIdx((i) => Math.max(0, i - 1));
          return true;
        }
        if (action === 'down') {
          setStreamIdx((i) => Math.min(total - 1, i + 1));
          return true;
        }
        if (action === 'select') {
          if (streamIdx < streamOptions.length) {
            selectEmbed(streamOptions[streamIdx].embed);
          } else {
            customInputRef.current?.focus();
          }
          return true;
        }
        if (action === 'back' || action === 'menu') {
          setPanel('none');
          return true;
        }
        return true;
      }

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

      if (barOpen) {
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
        if (action === 'select') {
          actions[barFocusedIdx]?.onSelect();
          return true;
        }
        if (action === 'back' || action === 'menu') {
          setBarOpen(false);
          return true;
        }
        return true;
      }

      if (action === 'select' || action === 'up' || action === 'down' || action === 'menu') {
        setBarOpen(true);
        scheduleAutoHide();
        return true;
      }
      if (action === 'back') {
        navigate('/');
        return true;
      }
      return false;
    },
    isTvMode
  );

  const chatFontPx = TV_CHAT_FONT_OPTIONS.find((f) => f.key === tvChatLayout.fontSize)?.px ?? 13;
  const isOverlayChat = Boolean(activeEmbed && tvChatLayout.mode === 'overlay');

  // Work around two common YouTube live DVR embed bugs in Live DGG view:
  // 1) Starting at 0:00 instead of the live edge on initial load.
  // 2) Firing a spurious ENDED (0) state on a live manifest hiccup.
  useEffect(() => {
    if (activeEmbed?.platform !== 'youtube') return;
    let snappedInitialLive = false;
    let lastDuration = 0;
    let lastState = -1;
    let recoveryTimer: number | null = null;

    const sendYtCommand = (func: string, args: unknown[] = []) => {
      try {
        embedIframeRef.current?.contentWindow?.postMessage(
          JSON.stringify({ event: 'command', func, args }),
          'https://www.youtube.com'
        );
      } catch {
        // ignore cross-origin postMessage errors
      }
    };

    const onMessage = (ev: MessageEvent) => {
      if (ev.source !== embedIframeRef.current?.contentWindow) return;
      if (ev.origin !== 'https://www.youtube.com' && ev.origin !== 'https://www.youtube-nocookie.com') {
        return;
      }
      if (typeof ev.data !== 'string' || !ev.data.startsWith('{')) return;
      let parsed: { event?: string; info?: { playerState?: number; currentTime?: number; duration?: number; muted?: boolean; volume?: number } };
      try {
        parsed = JSON.parse(ev.data);
      } catch {
        return;
      }
      // The TV remote can't reach the embedded player's own mute control.
      if (parsed.event === 'onReady' || parsed.event === 'initialDelivery' || parsed.event === 'infoDelivery') {
        if (parsed.event === 'onReady' || parsed.info?.muted) sendYtCommand('unMute');
        if (parsed.info?.volume === 0) sendYtCommand('setVolume', [100]);
      }
      if (parsed.event !== 'infoDelivery' || !parsed.info) return;
      const { playerState, currentTime, duration } = parsed.info;
      if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0) {
        lastDuration = duration;
      }
      if (typeof playerState === 'number') {
        lastState = playerState;
      }

      // If a live DVR embed starts near 0:00 while duration > 60s, snap once to live edge.
      if (
        !snappedInitialLive &&
        typeof currentTime === 'number' &&
        lastDuration > 60 &&
        currentTime < 15 &&
        (lastState === 1 || lastState === 3)
      ) {
        snappedInitialLive = true;
        sendYtCommand('seekTo', [lastDuration, true]);
        sendYtCommand('playVideo');
      } else if (typeof currentTime === 'number' && currentTime >= 15) {
        snappedInitialLive = true;
      }

      // Spurious ENDED (0) on a live stream: try seeking to live edge, else reload once per 30s.
      if (playerState === 0 && Date.now() - lastYtRecoveryAtRef.current > 30_000) {
        lastYtRecoveryAtRef.current = Date.now();
        if (lastDuration > 0) {
          sendYtCommand('seekTo', [lastDuration, true]);
        }
        sendYtCommand('playVideo');
        if (recoveryTimer !== null) window.clearTimeout(recoveryTimer);
        recoveryTimer = window.setTimeout(() => {
          recoveryTimer = null;
          if (lastState === 0 || lastState === -1) {
            setReloadNonce((n) => n + 1);
          }
        }, 2500);
      }
    };

    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      if (recoveryTimer !== null) window.clearTimeout(recoveryTimer);
    };
  }, [activeEmbed?.key, activeEmbed?.platform, reloadNonce]);

  return (
    <div className={`h-dvh w-screen bg-pane text-zinc-100 flex ${chatSide === 'left' ? 'flex-row-reverse' : 'flex-row'} overflow-hidden`}>
      {/* Live Stream Video Embed (omitted when "No Embed (Chat Only)" is selected) */}
      {activeEmbed && (
        <div className="relative flex-1 min-w-0 h-full bg-black">
          {/* Linkers restores saved mute/zero volume even with muted=0. Use isolated
              storage for its public player without changing other embeds' sessions. */}
          <iframe
            {...(activeEmbed.platform === 'linkers' ? { credentialless: true } : {})}
            ref={embedIframeRef}
            key={`${activeEmbed.key}-${reloadNonce}`}
            src={activeEmbed.embedUrl}
            title={activeEmbed.label}
            className="w-full h-full border-0 pointer-events-none"
            allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
            allowFullScreen
            tabIndex={-1}
            onLoad={() => {
              if (activeEmbed.platform === 'youtube') {
                try {
                  embedIframeRef.current?.contentWindow?.postMessage(
                    JSON.stringify({ event: 'listening' }),
                    'https://www.youtube.com'
                  );
                } catch {
                  // ignore
                }
              }
            }}
          />
        </div>
      )}

      {/* Native Live DGG Chat (WebSocket via /api/dgg/chat/stream — true transparent overlay or fullscreen chat-only) */}
      {(chatVisible || !activeEmbed) && (
        <aside
          style={
            !activeEmbed
              ? ({
                  width: '100vw',
                  '--tv-chat-font-size': `${chatFontPx}px`,
                } as CSSProperties)
              : isOverlayChat
                ? ({
                    ...computeTvOverlayBoxStyle(tvChatLayout),
                    '--tv-chat-font-size': `${chatFontPx}px`,
                    '--tv-chat-bg-opacity': String(tvChatLayout.overlayOpacityPct / 100),
                  } as CSSProperties)
                : ({
                    width: `${tvChatLayout.sizePct}vw`,
                    '--tv-chat-font-size': `${chatFontPx}px`,
                  } as CSSProperties)
          }
          className={
            !activeEmbed
              ? 'tv-chat-pane flex-1 h-full bg-pane'
              : isOverlayChat
                ? `tv-chat-pane tv-chat-overlay fixed z-30 min-w-[200px] pointer-events-none overflow-hidden ${
                    panel === 'chat_edit' ? 'ring-4 ring-go' : ''
                  }`
                : `tv-chat-pane shrink-0 h-full min-w-[200px] bg-pane ${
                    panel === 'chat_edit' ? 'ring-4 ring-go ring-inset' : ''
                  }`
          }
        >
          <LiveDggChat overlayMode={isOverlayChat} />
        </aside>
      )}

      {panel === 'chat_edit' && <TvChatEditGuide layout={tvChatLayout} chatSide={chatSide} precise={preciseEdit} />}

      {panel === 'streams' && (
        <TvDrawer
          icon={<Tv className="w-6 h-6" />}
          title="Live DGG Embeds"
          hint={liveFeed.loading ? 'Loading…' : 'Back for chat only'}
        >
            {liveFeed.loading && (
              <div className="px-4 py-2.5 text-sm text-zinc-400">
                Loading DGG recommended embeds…
              </div>
            )}
            {streamOptions.map((opt, idx) => {
              const focused = idx === streamIdx;
              const isActive =
                opt.embed === null ? activeEmbed === null : opt.embed.key === activeEmbed?.key;
              return (
                <button
                  key={opt.id}
                  ref={(el) => {
                    streamRefs.current[idx] = el;
                  }}
                  type="button"
                  onClick={() => selectEmbed(opt.embed)}
                  className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-2xl text-left cursor-pointer ${
                    focused ? tvFocus : isActive ? tvOn : tvRest
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    {opt.previewUrl && (
                      <img
                        src={opt.previewUrl}
                        alt=""
                        className="w-16 h-9 rounded-md object-cover bg-zinc-900 shrink-0"
                      />
                    )}
                    <div className="min-w-0">
                      <div className="font-semibold truncate">{opt.label}</div>
                      {opt.sublabel && (
                        <div className={`text-xs truncate ${focused ? 'opacity-80' : 'text-zinc-400'}`}>
                          {opt.sublabel}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    {opt.badge ? (
                      <span className="px-2 py-0.5 rounded bg-red-600 text-[10px] font-bold text-white">
                        {opt.badge}
                      </span>
                    ) : opt.live ? (
                      <span className="px-2 py-0.5 rounded bg-red-600/85 text-[10px] font-bold text-white">
                        LIVE
                      </span>
                    ) : null}
                    {opt.dggCount !== undefined && opt.dggCount > 0 && (
                      <span
                        className={`inline-flex items-center gap-1 text-xs tabular-nums ${
                          focused ? '' : 'text-sky-200'
                        }`}
                      >
                        <Users className="w-3 h-3" />
                        {opt.dggCount}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}

            {/* Custom DGG Embed Input (#platform/slug or URL) */}
            <form
              ref={customFormRef}
              onSubmit={(e) => {
                e.preventDefault();
                handleCustomSubmit();
              }}
              className={`mt-4 p-3.5 rounded-2xl bg-white/5 ${
                streamIdx === streamOptions.length ? 'ring-3 ring-go' : ''
              }`}
            >
              <div className="text-xs font-medium text-zinc-300 mb-2">
                Custom Embed (#linkers/…, #angelthump/…, #kick/…, #twitch/…, #youtube/…, #rumble/…, #vimeo/…)
              </div>
              <div className="flex gap-2">
                <input
                  ref={customInputRef}
                  type="text"
                  value={customInput}
                  onChange={(e) => setCustomInput(e.target.value)}
                  placeholder="#twitch/channel or URL"
                  className={`flex-1 min-w-0 ${tvField(false)}`}
                />
                <button
                  type="submit"
                  className="px-5 rounded-full bg-go text-on-go font-semibold cursor-pointer"
                >
                  Load
                </button>
              </div>
              {customError && <div className="text-xs text-red-400 mt-1.5">{customError}</div>}
            </form>
        </TvDrawer>
      )}

      {panel === 'chat_settings' && (
        <TvDrawer icon={<SlidersHorizontal className="w-6 h-6" />} title="Live Chat Layout" hint="◀ ▶ change · Back to close">
          <TvSettingRows rows={chatSettingRows} focusedIdx={chatSettingIdx} />
        </TvDrawer>
      )}

      {barOpen && (
        <div className="tv-bar">
          <div className="flex items-center gap-3 min-w-0">
            <span className="px-2.5 py-0.5 rounded-full bg-red-600 text-sm font-bold shrink-0">LIVE DGG</span>
            <span className="text-xl font-bold truncate">{activeEmbed ? activeEmbed.label : 'No Embed (Chat Only)'}</span>
          </div>
          <div className="pt-11">
            <TvActionRow actions={actions} focusedIdx={panel === 'none' ? barFocusedIdx : -1} />
          </div>
        </div>
      )}
    </div>
  );
}
