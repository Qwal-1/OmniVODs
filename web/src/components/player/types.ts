export interface PlayerHandle {
  seekTo: (seconds: number) => void;
  getCurrentTime: () => number;
}

export interface PlayerProps {
  externalId: string;
  playbackUrl?: string;
  initialTimeSec?: number;
  onTimeUpdate: (seconds: number, playing: boolean) => void;
  onDuration?: (seconds: number) => void;
}
