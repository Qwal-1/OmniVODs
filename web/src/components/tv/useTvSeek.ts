import { useCallback, useEffect, useRef, useState } from 'react';

/** How long after the last press a row of presses is over, and the line on screen goes away. */
const BURST_MS = 900;
/** How long after the last press the player moves. The first press of a row doesn't wait. */
const SETTLE_MS = 300;

/** Holding the key gets faster, so that hours can be crossed in a few seconds. */
export function heldStep(stepSec: number, repeats: number): number {
  if (repeats < 8) return stepSec;
  if (repeats < 25) return Math.max(stepSec, 30);
  return repeats < 60 ? 60 : 120;
}

export interface TvSeekPreview {
  targetSec: number;
  deltaSec: number;
}

/**
 * Seeking with the arrow keys. The first press moves the player at once. More presses add up on
 * the screen right away and move the player when they stop, so it doesn't load every stop between.
 */
export function useTvSeek({ currentTimeSec, durationSec, onSeekTo }: {
  currentTimeSec: number;
  durationSec: number;
  onSeekTo: (seconds: number) => void;
}) {
  const [preview, setPreview] = useState<TvSeekPreview | null>(null);
  const latest = useRef({ currentTimeSec, durationSec, onSeekTo });
  latest.current = { currentTimeSec, durationSec, onSeekTo };
  const burst = useRef<{ fromSec: number; targetSec: number; repeats: number; unsent: boolean } | null>(null);
  const settleTimer = useRef<number | undefined>(undefined);
  const burstTimer = useRef<number | undefined>(undefined);

  /** Moves the player now if presses are still waiting. Says whether there were any. */
  const commit = useCallback(() => {
    window.clearTimeout(settleTimer.current);
    if (!burst.current?.unsent) return false;
    burst.current.unsent = false;
    latest.current.onSeekTo(burst.current.targetSec);
    return true;
  }, []);

  /** Forgets presses that are still waiting. For when something else moves the player. */
  const cancel = useCallback(() => {
    window.clearTimeout(settleTimer.current);
    window.clearTimeout(burstTimer.current);
    burst.current = null;
    setPreview(null);
  }, []);

  const skip = useCallback((direction: -1 | 1, stepSec: number, isRepeat: boolean) => {
    const now = latest.current;
    const first = burst.current === null;
    // The player reports its new place late, so a row of presses counts from its own target.
    const cur = burst.current ?? {
      fromSec: now.currentTimeSec, targetSec: now.currentTimeSec, repeats: 0, unsent: false,
    };
    cur.repeats = isRepeat ? cur.repeats + 1 : 0;
    const max = now.durationSec > 0 ? now.durationSec : Number.POSITIVE_INFINITY;
    cur.targetSec = Math.max(0, Math.min(max, cur.targetSec + direction * heldStep(stepSec, cur.repeats)));
    cur.unsent = true;
    burst.current = cur;
    setPreview({ targetSec: cur.targetSec, deltaSec: Math.round(cur.targetSec - cur.fromSec) });

    window.clearTimeout(settleTimer.current);
    if (first) commit();
    else settleTimer.current = window.setTimeout(commit, SETTLE_MS);
    window.clearTimeout(burstTimer.current);
    burstTimer.current = window.setTimeout(cancel, BURST_MS);
  }, [cancel, commit]);

  useEffect(() => () => {
    window.clearTimeout(settleTimer.current);
    window.clearTimeout(burstTimer.current);
  }, []);

  return { preview, skip, commit, cancel };
}
