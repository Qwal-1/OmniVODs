import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { PlatformLink } from './PlatformLink';
import './split-thumbnail.css';

const STEPS = Array.from({ length: 21 }, (_, i) => i / 20);

/**
 * Points along the curve from the top right to the bottom left corner. `bend` is a number or a CSS
 * variable, so the stylesheet can move the curve. `shift` moves all of it sideways, in percent.
 */
function curve(bend: string, shift = 0) {
  return STEPS.map((t) => {
    const add = `${(4 * t * (1 - t)).toFixed(3)} * ${bend} * 1%`;
    return `calc(${100 - 100 * t + shift}% + ${add}) calc(${100 * t + shift}% + ${add})`;
  });
}
const above = (bend: string) => `polygon(-30% 130%, -30% -30%, 130% -30%, ${curve(bend).join()})`;
const below = (bend: string) => `polygon(-30% 130%, 130% 130%, 130% -30%, ${curve(bend).join()})`;
const stroke = (bend: string, half: number) =>
  `polygon(${[...curve(bend, -half), ...curve(bend, half).reverse()].join()})`;

const CLIP = {
  kick: { clipPath: below('var(--split-seam)') },
  seam: { clipPath: stroke('var(--split-seam)', 0.55) },
  upper: { clipPath: above('var(--split-upper)') },
  lower: { clipPath: below('var(--split-lower)') },
  line: { clipPath: stroke('var(--split-upper)', 1.1) },
  // The sides to point at stay in place while the pictures change.
  toYoutube: { clipPath: above('7') },
  toKick: { clipPath: below('7') },
};

// Four lashes, like the shut eye that marks a watched VOD. `t` runs along the lid from the top right.
const LASHES = [
  { t: 0.2, angle: -66 },
  { t: 0.4, angle: -48 },
  { t: 0.6, angle: -30 },
  { t: 0.8, angle: -12 },
];

interface Side {
  to: string;
  externalHref: string;
  image: ReactNode;
}

/**
 * Two recordings of one stream, split along a curved line. Pointing at a side makes the card blink:
 * it shuts along that line and opens again on that side's picture.
 */
export function SplitThumbnail({ youtube, kick, children }: { youtube: Side; kick: Side; children: ReactNode }) {
  return (
    <div className="split-thumb relative aspect-video rounded-xl bg-black overflow-hidden select-none">
      <div className="absolute inset-0">{youtube.image}</div>
      <div className="absolute inset-0" style={CLIP.kick}>{kick.image}</div>
      <div className="split-shade absolute inset-0" />
      <div className="split-seam absolute inset-0" style={CLIP.seam} />

      <div className="split-blink absolute inset-0" aria-hidden="true">
        <div className="split-lower absolute inset-0" style={CLIP.lower} />
        <div className="split-upper absolute inset-0" style={CLIP.upper} />
        <div className="split-line absolute inset-0" style={CLIP.line} />
        {LASHES.map(({ t, angle }) => (
          <span
            key={t}
            className="split-lash"
            style={{
              left: `calc(${(1 - t) * 100}% + ${4 * t * (1 - t)} * var(--split-upper) * 1%)`,
              top: `calc(${t * 100}% + ${4 * t * (1 - t)} * var(--split-upper) * 1%)`,
              rotate: `${angle}deg`,
            }}
          />
        ))}
      </div>

      <Link
        to={youtube.to}
        className="split-to-youtube absolute inset-0 z-20"
        style={CLIP.toYoutube}
        title="Watch on YouTube (OmniBased)"
        aria-label="Watch on YouTube"
      />
      <Link
        to={kick.to}
        className="split-to-kick absolute inset-0 z-20"
        style={CLIP.toKick}
        title="Watch on Kick"
        aria-label="Watch on Kick"
      />

      <PlatformLink platform="youtube" href={youtube.externalHref} className="split-youtube-logo absolute top-2 left-2 z-30" />
      <PlatformLink platform="kick" href={kick.externalHref} className="split-kick-logo absolute bottom-2 right-2 z-30" />
      {children}
    </div>
  );
}
