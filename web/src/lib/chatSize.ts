import type { CSSProperties } from 'react';

/** The sizes of text and of emotes in chat, in percent of those on destiny.gg. `router.go` has the same limits. */
export const DEFAULT_CHAT_SIZE = 100;
export const MIN_CHAT_SIZE = 50;
export const MAX_CHAT_SIZE = 300;

export function clampChatSize(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_CHAT_SIZE;
  return Math.min(MAX_CHAT_SIZE, Math.max(MIN_CHAT_SIZE, Math.round(value)));
}

/** DGG lets a 32px emote stand out of its line by about this much on each side. */
const OVERHANG_PX = 6;

/**
 * For the list of messages. Its zoom also applies to the emotes in it, so `--emote-zoom` is relative to the text.
 * Large emotes often wrap to a line of their own, where those of two lines would overlap. So the larger they are, the
 * less they stand out of the line, and from one and a half times the usual size on they get their full height.
 */
export function chatSizeProps(fontSize: number, emoteSize: number) {
  const relative = emoteSize / fontSize;
  const larger = relative >= 1 ? Math.max(relative, emoteSize / 100) : 1;
  return {
    'data-emotes': larger > 1 ? 'larger' : relative < 1 ? 'smaller' : undefined,
    style: {
      zoom: fontSize / 100,
      '--emote-zoom': relative,
      '--emote-overhang': `${OVERHANG_PX * Math.max(0, 1 - (larger - 1) * 2)}px`,
    } as CSSProperties,
  };
}
