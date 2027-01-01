import { useCallback, useRef, useState } from 'react';
import { nextCatchUpRate } from '../../lib/livePlayback';
import { readStoredPlaybackRate, writeStoredPlaybackRate } from '../../lib/playbackRate';

/**
 * The chosen speed and live catch-up. Both callbacks must be stable:
 * `setMediaRate` changes the speed of the video, `resume` plays it if it is paused.
 */
export function usePlaybackSpeed(setMediaRate: (rate: number) => void, resume: () => void) {
  const [rate, setRate] = useState<number>(() => readStoredPlaybackRate('video'));
  const rateRef = useRef(rate);
  rateRef.current = rate;
  /** 0 while not catching up. */
  const [catchUpRate, setCatchUpRate] = useState(0);
  const catchUpRateRef = useRef(0);

  const chooseSpeed = useCallback((nextRate: number) => {
    setMediaRate(nextRate);
    setRate(nextRate);
    catchUpRateRef.current = 0;
    setCatchUpRate(0);
    writeStoredPlaybackRate('video', nextRate);
  }, [setMediaRate]);

  // Catch-up speed is temporary, so it never touches the stored speed that recordings use.
  const applyCatchUp = useCallback((nextRate: number) => {
    setMediaRate(nextRate);
    setRate(nextRate);
    catchUpRateRef.current = nextRate > 1 ? nextRate : 0;
    setCatchUpRate(catchUpRateRef.current);
  }, [setMediaRate]);

  const stopCatchUp = useCallback(() => {
    if (catchUpRateRef.current > 0) applyCatchUp(1);
  }, [applyCatchUp]);

  const cycleCatchUp = useCallback(() => {
    applyCatchUp(nextCatchUpRate(catchUpRateRef.current || 1));
    resume();
  }, [applyCatchUp, resume]);

  return { rate, setRate, rateRef, catchUpRate, chooseSpeed, applyCatchUp, stopCatchUp, cycleCatchUp };
}
