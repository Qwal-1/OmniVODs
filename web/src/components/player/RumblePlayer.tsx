import { forwardRef, memo, useEffect, useId, useImperativeHandle, useRef } from 'react';
import type { PlayerHandle, PlayerProps } from './types';

interface RumbleAPI {
  play: () => void;
  pause: () => void;
  setCurrentTime: (seconds: number) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPaused: () => boolean;
}

declare global {
  interface Window {
    Rumble?: (
      cmd: string,
      opts: {
        video: string;
        div: string;
        api?: (api: RumbleAPI) => void;
      }
    ) => void;
  }
}

let rumbleScriptPromise: Promise<void> | null = null;

function loadRumbleEmbedAPI(): Promise<void> {
  if (typeof window.Rumble === 'function') return Promise.resolve();
  if (rumbleScriptPromise) return rumbleScriptPromise;
  rumbleScriptPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://rumble.com/embedJS/u3/';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      rumbleScriptPromise = null;
      script.remove();
      reject(new Error('Failed to load Rumble Embed API'));
    };
    document.head.appendChild(script);
  });
  return rumbleScriptPromise;
}

export const RumblePlayer = memo(forwardRef<PlayerHandle, PlayerProps>(function RumblePlayer(
  { externalId, initialTimeSec = 0, onTimeUpdate, onDuration },
  ref
) {
  const uid = useId().replace(/:/g, '');
  const mountId = `rumble-player-${uid}`;
  const apiRef = useRef<RumbleAPI | null>(null);
  const timeCbRef = useRef(onTimeUpdate);
  const durCbRef = useRef(onDuration);
  timeCbRef.current = onTimeUpdate;
  durCbRef.current = onDuration;

  useImperativeHandle(ref, () => ({
    seekTo(seconds: number) {
      apiRef.current?.setCurrentTime?.(seconds);
      const playing = apiRef.current ? !apiRef.current.getPaused?.() : false;
      timeCbRef.current(seconds, playing);
    },
    getCurrentTime() {
      return apiRef.current?.getCurrentTime?.() ?? 0;
    },
    play() {
      apiRef.current?.play?.();
    },
    pause() {
      apiRef.current?.pause?.();
    },
  }));

  useEffect(() => {
    let cancelled = false;
    let pollTimer: number | null = null;
    let appliedInitial = false;

    loadRumbleEmbedAPI()
      .then(() => {
        if (cancelled || typeof window.Rumble !== 'function') return;
        window.Rumble('play', {
          video: externalId,
          div: mountId,
          api: (api) => {
            if (cancelled) return;
            apiRef.current = api;
            if (initialTimeSec > 0 && !appliedInitial) {
              appliedInitial = true;
              api.setCurrentTime?.(initialTimeSec);
            }
            let lastDur = 0;
            pollTimer = window.setInterval(() => {
              const a = apiRef.current;
              if (!a) return;
              const cur = a.getCurrentTime?.();
              const paused = a.getPaused?.() ?? true;
              if (typeof cur === 'number' && Number.isFinite(cur)) {
                timeCbRef.current(cur, !paused);
              }
              const dur = a.getDuration?.();
              if (typeof dur === 'number' && Number.isFinite(dur) && dur > 0 && dur !== lastDur) {
                lastDur = dur;
                durCbRef.current?.(dur);
              }
            }, 250);
          },
        });
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      if (pollTimer !== null) window.clearInterval(pollTimer);
      apiRef.current = null;
    };
  }, [externalId, initialTimeSec, mountId]);

  return (
    <div className="relative w-full h-full max-lg:portrait:h-auto max-lg:portrait:aspect-video bg-black">
      <div id={mountId} className="w-full h-full [&>div]:w-full [&>div]:h-full [&_iframe]:w-full [&_iframe]:h-full" />
    </div>
  );
}));
