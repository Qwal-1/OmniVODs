import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

const SEEK_UNDO_THRESHOLD_SEC = 60;
const SEEK_UNDO_TOAST_MS = 10_000;
const SEEK_UNDO_CHAIN_MS = 2_500;
const SEEK_UNDO_COOLDOWN_MS = 120_000;
const SEEK_PROGRESS_HOLD_MS = 10_000;

/** Offers to undo a large jump, and holds back saving progress until it looks intended. */
export function useSeekUndo({
  vodId,
  isLive,
  isTvMode,
  startSecRef,
  lastObservedSecRef,
  suppressJumpUntilRef,
  progressHoldUntilRef,
  seekUndoCooldownUntilRef,
}: {
  vodId: string | undefined;
  isLive: boolean;
  isTvMode: boolean;
  startSecRef: RefObject<number>;
  lastObservedSecRef: RefObject<number | null>;
  suppressJumpUntilRef: RefObject<number>;
  progressHoldUntilRef: RefObject<number>;
  seekUndoCooldownUntilRef: RefObject<number>;
}) {
  const [seekUndo, setSeekUndo] = useState<{ fromSec: number; toSec: number } | null>(null);
  const seekUndoTimerRef = useRef<number | null>(null);
  const seekUndoPendingVisibleRef = useRef<boolean>(false);
  const seekUndoLastJumpAtRef = useRef<number>(0);

  const clearSeekUndo = useCallback(() => {
    if (seekUndoTimerRef.current !== null) {
      window.clearTimeout(seekUndoTimerRef.current);
      seekUndoTimerRef.current = null;
    }
    seekUndoPendingVisibleRef.current = false;
    setSeekUndo(null);
  }, []);

  const scheduleSeekUndoDismiss = useCallback(() => {
    if (seekUndoTimerRef.current !== null) {
      window.clearTimeout(seekUndoTimerRef.current);
    }
    seekUndoTimerRef.current = window.setTimeout(() => {
      seekUndoTimerRef.current = null;
      seekUndoPendingVisibleRef.current = false;
      setSeekUndo(null);
    }, SEEK_UNDO_TOAST_MS);
  }, []);

  const recordPotentialJump = useCallback(
    (fromSec: number, toSec: number) => {
      if (isTvMode) return;
      const now = Date.now();
      if (now < suppressJumpUntilRef.current) return;
      if (Math.abs(toSec - fromSec) < SEEK_UNDO_THRESHOLD_SEC) return;
      // Ignore initial player boot jump from 0 to startSec
      if (fromSec < 2 && Math.abs(toSec - startSecRef.current) < 5) return;
      // A live stream starts at 0 for a moment before the player joins it.
      if (isLive && fromSec < 2 && startSecRef.current < 2) return;

      const isActiveToast = seekUndoTimerRef.current !== null || seekUndoPendingVisibleRef.current;
      const chained = isActiveToast && now - seekUndoLastJumpAtRef.current <= SEEK_UNDO_CHAIN_MS;

      if (!chained && now < seekUndoCooldownUntilRef.current) {
        // User is actively skipping around: keep extending the 2m quiet-watching cooldown.
        seekUndoCooldownUntilRef.current = now + SEEK_UNDO_COOLDOWN_MS;
        return;
      }

      const isHidden = document.visibilityState === 'hidden';
      seekUndoLastJumpAtRef.current = now;
      seekUndoCooldownUntilRef.current = isHidden ? 0 : now + SEEK_UNDO_COOLDOWN_MS;
      progressHoldUntilRef.current = now + (isHidden ? 60_000 : SEEK_PROGRESS_HOLD_MS);

      setSeekUndo((prev) => ({
        fromSec: chained && prev ? prev.fromSec : Math.max(0, Math.floor(fromSec)),
        toSec: Math.max(0, Math.floor(toSec)),
      }));

      if (isHidden) {
        // Wait until the user returns to the app / unlocks screen before starting the 10s countdown.
        if (seekUndoTimerRef.current !== null) {
          window.clearTimeout(seekUndoTimerRef.current);
          seekUndoTimerRef.current = null;
        }
        seekUndoPendingVisibleRef.current = true;
      } else {
        seekUndoPendingVisibleRef.current = false;
        scheduleSeekUndoDismiss();
      }
    },
    [isLive, isTvMode, scheduleSeekUndoDismiss, startSecRef, suppressJumpUntilRef, progressHoldUntilRef, seekUndoCooldownUntilRef]
  );

  // Reset cooldown when backgrounding / locking screen, and start any deferred toast countdown on return.
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        seekUndoCooldownUntilRef.current = 0;
      } else if (seekUndoPendingVisibleRef.current) {
        seekUndoPendingVisibleRef.current = false;
        progressHoldUntilRef.current = Date.now() + SEEK_PROGRESS_HOLD_MS;
        scheduleSeekUndoDismiss();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [scheduleSeekUndoDismiss, progressHoldUntilRef, seekUndoCooldownUntilRef]);

  useEffect(() => {
    lastObservedSecRef.current = null;
    progressHoldUntilRef.current = 0;
    seekUndoCooldownUntilRef.current = 0;
    clearSeekUndo();
  }, [vodId, clearSeekUndo, lastObservedSecRef, progressHoldUntilRef, seekUndoCooldownUntilRef]);

  useEffect(() => () => clearSeekUndo(), [clearSeekUndo]);

  return { seekUndo, clearSeekUndo, recordPotentialJump };
}
