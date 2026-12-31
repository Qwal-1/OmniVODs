import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CardLids } from './CardLids';
import { PlatformLogo } from './PlatformLogo';
import { above, below, stroke } from './splitCurve';
import './split-thumbnail.css';

const CLIP = {
  kick: { clipPath: below('var(--split-seam)') },
  seam: { clipPath: stroke('var(--split-seam)', 0.55) },
  // The sides to point at stay in place while the pictures change.
  toYoutube: { clipPath: above('7') },
  toKick: { clipPath: below('7') },
};

interface Side {
  to: string;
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
        <CardLids />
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

      <PlatformLogo platform="youtube" className="split-youtube-logo absolute top-2 left-2 z-30" />
      <PlatformLogo platform="kick" className="split-kick-logo absolute bottom-2 right-2 z-30" />
      {children}
    </div>
  );
}
