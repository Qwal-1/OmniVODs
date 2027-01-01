import { createPortal } from 'react-dom';
import { Icon } from '../Icon';
import type { PlayerSetting } from './PlayerSettings';
import type { PlayerProps } from './types';
import type { YouTubeControls } from './youTubeControls';
import './youtube-controls.css';

const QUALITY_NAMES: Record<string, string> = {
  highres: '4320p',
  hd2160: '2160p',
  hd1440: '1440p',
  hd1080: '1080p',
  hd720: '720p',
  large: '480p',
  medium: '360p',
  small: '240p',
  tiny: '144p',
};

/** '' for values that don't name a quality, such as 'unknown'. */
export function youTubeQualityName(level: string): string {
  return QUALITY_NAMES[level] ?? '';
}

/**
 * YouTube ignores requests to change the quality from outside its player. It does remember a quality picked in its
 * own menu and keeps it while its controls are hidden, so the setting leads there.
 */
export function youTubeQualitySetting(quality: string, onSwitch: (next: YouTubeControls) => void, canKeep: boolean): PlayerSetting {
  return {
    id: 'quality',
    icon: 'quality',
    label: 'Video quality',
    value: quality || 'Set by YouTube',
    short: quality || 'Auto',
    panel: (
      <div className="player-menu-note">
        <p>YouTube only lets you change this in its own menu. It remembers your choice in this browser.</p>
        <button type="button" onClick={() => onSwitch('picking')}>Choose in YouTube's menu</button>
        {canKeep && (
          <button type="button" className="youtube-secondary" onClick={() => onSwitch('youtube')}>Use YouTube's player</button>
        )}
      </div>
    ),
  };
}

/** Stands below the picture while a quality is picked, so it never covers YouTube's controls. */
export function QualityGuide({ onBack, onKeep }: { onBack: () => void; onKeep?: () => void }) {
  return (
    <div className="quality-guide">
      <p>Pick a quality under YouTube's gear, then go back.</p>
      <div>
        {onKeep && <button type="button" className="youtube-secondary" onClick={onKeep}>Keep YouTube's player</button>}
        <button type="button" onClick={onBack}>Back to OmniVODs player</button>
      </div>
    </div>
  );
}

/** What stands in the page's top bar while YouTube's controls are shown. `onBack` is left out while the guide leads back. */
export function TopBarButtons({ topBar, onBack }: { topBar: PlayerProps['topBar']; onBack?: () => void }) {
  if (!topBar?.slot) return null;
  return createPortal(
    <>
      {onBack && (
        <button
          type="button"
          className="watch-action our-player"
          title="Back to OmniVODs player"
          aria-label="Back to OmniVODs player"
          onClick={onBack}
        >
          <Icon name="controls" />
          <span data-keep>OmniVODs player</span>
        </button>
      )}
      {topBar.theaterToggle}
    </>,
    topBar.slot
  );
}
