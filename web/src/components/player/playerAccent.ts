export type PlayerAccent = 'youtube' | 'kick';

/** The one visual difference between the players' controls. Tailwind needs the full class names. */
export const ACCENT: Record<PlayerAccent, { fill: string; thumb: string; check: string; slider: string }> = {
  youtube: {
    fill: 'bg-[#E85B60]',
    thumb: 'bg-[#E85B60] shadow-[0_0_8px_rgba(232,91,96,0.5)]',
    check: 'text-[#E85B60]',
    slider: 'accent-[#E85B60]',
  },
  kick: {
    fill: 'bg-[#73D958]',
    thumb: 'bg-[#73D958] shadow-[0_0_8px_rgba(115,217,88,0.5)]',
    check: 'text-[#73D958]',
    slider: 'accent-[#73D958]',
  },
};
