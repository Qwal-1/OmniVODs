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
    fill: 'bg-youtube-fill',
    thumb: 'bg-youtube-fill shadow-(--youtube-glow)',
    check: 'text-youtube-fill',
    slider: 'accent-youtube-fill',
    playButton: 'border-youtube-fill/70 text-youtube-fill',
  },
  kick: {
    fill: 'bg-kick-fill',
    thumb: 'bg-kick-fill shadow-(--kick-glow)',
    check: 'text-kick-fill',
    slider: 'accent-kick-fill',
    playButton: 'border-kick-fill/60 text-kick-fill',
  },
};
