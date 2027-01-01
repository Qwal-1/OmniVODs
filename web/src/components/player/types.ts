import type { ReactNode } from 'react';

export interface PlayerQualityOption {
  id: string;
  label: string;
}

export interface PlayerQualityState {
  options: PlayerQualityOption[];
  selectedId: string;
  activeLabel: string;
}

export interface PlayerHandle {
  seekTo: (seconds: number) => void;
  getCurrentTime: () => number;
  play?: () => void;
  pause?: () => void;
  getPlaybackRate?: () => number;
  setPlaybackRate?: (rate: number) => void;
  setQuality?: (id: string) => void;
  toggleCaptions?: () => void;
  enterPictureInPicture?: () => void;
  /** Live streams only. */
  goLive?: () => void;
  /** Live streams only: normal speed, 1.5x, then 2x until the viewer reaches live. */
  cycleCatchUp?: () => void;
}

export interface PlayerProps {
  theaterToggle?: ReactNode;
  externalId: string;
  playbackUrl?: string;
  initialTimeSec?: number;
  isLive?: boolean;
  onTimeUpdate: (seconds: number, playing: boolean) => void;
  onDuration?: (seconds: number) => void;
  onQualityStateChange?: (state: PlayerQualityState | null) => void;
  onIntentionalSkip?: () => void;
  /** Shows only this part of the video, as if it were the whole video. Pass a stable object. */
  range?: { start: number; end: number };
  /** Leaves out the seek bar, for a page that draws its own. */
  hideTimeline?: boolean;
  /**
   * A place in the page's top bar, and what joins our player's button there while YouTube's controls are shown.
   * Without it, YouTube's player can't be kept, because there would be no way back.
   */
  topBar?: { slot: HTMLElement | null; theaterToggle: ReactNode };
  /** Ignores the keyboard, while another player has it. */
  shortcutsDisabled?: boolean;
  /** The recording can't be played, for example because it was deleted. */
  onUnavailable?: () => void;
}
