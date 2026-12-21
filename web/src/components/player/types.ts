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
}
