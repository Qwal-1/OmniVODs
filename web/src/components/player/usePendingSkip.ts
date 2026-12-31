import { useCallback, useEffect, useRef, useState } from 'react';

/** How far the skip buttons and the J and L keys jump. */
export const SEEK_STEP_SEC = 10;
const SKIP_COMMIT_DEBOUNCE_MS = 550;

export function formatSkipDelta(sec: number): string {
  return sec > 0 ? `+${sec}s` : `${sec}s`;
}

/**
 * On desktop every ±10s press seeks at once. On touch devices rapid presses add up
 * (e.g. 9 taps -> +90s) and commit a single seek once the user stops pressing for
 * SKIP_COMMIT_DEBOUNCE_MS.
 */
export function usePendingSkip(onCommit: (deltaSec: number) => void) {
  const [pendingSkipSec, setPendingSkipSec] = useState(0);
  const pendingRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;

  const cancelPendingSkip = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    pendingRef.current = 0;
    setPendingSkipSec(0);
  }, []);

  const queueSkip = useCallback((deltaSec: number) => {
    if (!window.matchMedia?.('(pointer: coarse)').matches) {
      commitRef.current(deltaSec);
      return;
    }
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const next = pendingRef.current + deltaSec;
    pendingRef.current = next;
    setPendingSkipSec(next);
    if (next === 0) {
      return;
    }
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      const total = pendingRef.current;
      pendingRef.current = 0;
      setPendingSkipSec(0);
      if (total !== 0) {
        commitRef.current(total);
      }
    }, SKIP_COMMIT_DEBOUNCE_MS);
  }, []);

  useEffect(() => () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
  }, []);

  return { pendingSkipSec, queueSkip, cancelPendingSkip };
}
