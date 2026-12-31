export type PlayerAccent = 'youtube' | 'kick';

/** The colours that set the two players' controls apart. Tailwind needs the full class names. */
export const ACCENT: Record<PlayerAccent, {
  fill: string;
  thumb: string;
  check: string;
  slider: string;
  playButton: string;
}> = {
  youtube: {
    fill: 'bg-[#E85B60]',
    thumb: 'bg-[#E85B60] shadow-[0_0_8px_rgba(232,91,96,0.5)]',
    check: 'text-[#E85B60]',
    slider: 'accent-[#E85B60]',
    playButton: 'border-[#E85B60]/70 text-[#E85B60]',
  },
  kick: {
    fill: 'bg-[#73D958]',
    thumb: 'bg-[#73D958] shadow-[0_0_8px_rgba(115,217,88,0.5)]',
    check: 'text-[#73D958]',
    slider: 'accent-[#73D958]',
    playButton: 'border-[#73D958]/60 text-[#73D958]',
  },
};
