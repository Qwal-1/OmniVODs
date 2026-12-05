export interface PlayerHandle {
  seekTo: (seconds: number) => void;
  getCurrentTime: () => number;
  play?: () => void;
  pause?: () => void;
  getPlaybackRate?: () => number;
}

export interface PlayerProps {
  externalId: string;
  playbackUrl?: string;
  initialTimeSec?: number;
  isLive?: boolean;
  onTimeUpdate: (seconds: number, playing: boolean) => void;
  onDuration?: (seconds: number) => void;
}
