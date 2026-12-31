export type PlayerAccent = 'youtube' | 'kick';

/** The colours that set the two players' controls apart. Tailwind needs the full class names. */
export const ACCENT: Record<PlayerAccent, {
  fill: string;
  slider: string;
}> = {
  youtube: {
    fill: 'bg-youtube-fill',
    slider: 'accent-youtube-fill',
  },
  kick: {
    fill: 'bg-kick-fill',
    slider: 'accent-kick-fill',
  },
};
