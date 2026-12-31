/** Where chat sits on TV, how large it is and how see-through. Kept per device. */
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
  overlayOpacityPct: 25,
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
        overlayOpacityPct: TV_CHAT_OPACITY_OPTIONS.includes(p.overlayOpacityPct) ? p.overlayOpacityPct : DEFAULT_TV_CHAT_LAYOUT.overlayOpacityPct,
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
