import { above, below, stroke } from './splitCurve';
import './split-thumbnail.css';

const CLIP = {
  upper: { clipPath: above('var(--split-upper)') },
  lower: { clipPath: below('var(--split-lower)') },
  line: { clipPath: stroke('var(--split-upper)', 1.1) },
};

// Four lashes, like the shut eye that marks a watched VOD. `t` runs along the lid from the top right.
const LASHES = [
  { t: 0.2, angle: -66 },
  { t: 0.4, angle: -48 },
  { t: 0.6, angle: -30 },
  { t: 0.8, angle: -12 },
];

/** The eyelids of a card. They are open until an animation of `--split-upper` and `--split-lower` shuts them. */
export function CardLids() {
  return (
    <>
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
    </>
  );
}
