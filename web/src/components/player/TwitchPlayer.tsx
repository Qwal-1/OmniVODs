import { forwardRef, memo, useEffect, useImperativeHandle, useRef } from 'react';
import type { PlayerHandle, PlayerProps } from './types';

interface TwitchPlayerInstance {
  play: () => void;
  pause: () => void;
  seek: (seconds: number) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  isPaused: () => boolean;
  addEventListener: (event: string, cb: () => void) => void;
  destroy?: () => void;
}

declare global {
  interface Window {
    Twitch?: {
      Player: new (
        el: HTMLElement,
        opts: {
          video: string;
          width: string | number;
          height: string | number;
          parent: string[];
          autoplay?: boolean;
          time?: string;
        }
      ) => TwitchPlayerInstance;
    };
  }
}

let twitchApiPromise: Promise<void> | null = null;

function loadTwitchAPI(): Promise<void> {
  if (window.Twitch?.Player) return Promise.resolve();
  if (twitchApiPromise) return twitchApiPromise;
  twitchApiPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://player.twitch.tv/js/embed/v1.js';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      twitchApiPromise = null;
      script.remove();
      reject(new Error('Failed to load Twitch Embed SDK'));
    };
    document.head.appendChild(script);
  });
  return twitchApiPromise;
}

function formatTwitchTime(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${h}h${m}m${s}s`;
}

export const TwitchPlayer = memo(forwardRef<PlayerHandle, PlayerProps>(function TwitchPlayer(
  { externalId, initialTimeSec = 0, onTimeUpdate, onDuration },
  ref
) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<TwitchPlayerInstance | null>(null);
  const timeCbRef = useRef(onTimeUpdate);
  const durCbRef = useRef(onDuration);
  timeCbRef.current = onTimeUpdate;
  durCbRef.current = onDuration;

  useImperativeHandle(ref, () => ({
    seekTo(seconds: number) {
      playerRef.current?.seek(seconds);
      const playing = playerRef.current ? !playerRef.current.isPaused() : false;
      timeCbRef.current(seconds, playing);
    },
    getCurrentTime() {
      return playerRef.current?.getCurrentTime?.() ?? 0;
    },
    play() {
      playerRef.current?.play?.();
    },
    pause() {
      playerRef.current?.pause?.();
    },
  }));

  useEffect(() => {
    let cancelled = false;
    let pollTimer: number | null = null;

    loadTwitchAPI()
      .then(() => {
        if (cancelled || !hostRef.current || !window.Twitch?.Player) return;
        hostRef.current.innerHTML = '';
        const mount = document.createElement('div');
        mount.className = 'w-full h-full';
        hostRef.current.appendChild(mount);

        const player = new window.Twitch.Player(mount, {
          video: externalId,
          width: '100%',
          height: '100%',
          parent: [window.location.hostname],
          autoplay: true,
          time: initialTimeSec > 0 ? formatTwitchTime(initialTimeSec) : undefined,
        });
        playerRef.current = player;

        let lastDur = 0;
        pollTimer = window.setInterval(() => {
          const p = playerRef.current;
          if (!p) return;
          const cur = p.getCurrentTime?.();
          const paused = p.isPaused?.() ?? true;
          if (typeof cur === 'number' && Number.isFinite(cur)) {
            timeCbRef.current(cur, !paused);
          }
          const dur = p.getDuration?.();
          if (typeof dur === 'number' && Number.isFinite(dur) && dur > 0 && dur !== lastDur) {
            lastDur = dur;
            durCbRef.current?.(dur);
          }
        }, 250);
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      if (pollTimer !== null) window.clearInterval(pollTimer);
      playerRef.current = null;
      if (hostRef.current) hostRef.current.innerHTML = '';
    };
  }, [externalId, initialTimeSec]);

  return (
    <div className="relative w-full h-full max-lg:portrait:h-auto max-lg:portrait:aspect-video bg-black">
      <div ref={hostRef} className="w-full h-full [&>div>iframe]:w-full [&>div>iframe]:h-full" />
    </div>
  );
}));
