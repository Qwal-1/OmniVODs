import { useCallback, useEffect, useRef, useState, type HTMLAttributes } from 'react';

const MOUSE_IDLE_MS = 2500;
const TOUCH_IDLE_MS = 3000;

export function usePlayerControls(playing: boolean, interacting: boolean) {
  const [mode, setMode] = useState<'desktop' | 'touch' | null>('desktop');
  const timer = useRef<number | null>(null);
  const lastPointerTypeRef = useRef('mouse');

  const cancelTimer = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  }, []);

  const hideControls = useCallback(() => {
    cancelTimer();
    setMode(null);
  }, [cancelTimer]);

  const show = useCallback((next: 'desktop' | 'touch') => {
    cancelTimer();
    setMode(next);
    if (playing) {
      timer.current = window.setTimeout(hideControls, next === 'touch' ? TOUCH_IDLE_MS : MOUSE_IDLE_MS);
    }
  }, [cancelTimer, hideControls, playing]);

  // Restart the timeout when playback resumes, including on autoplay.
  useEffect(() => {
    if (mode) show(mode);
    return cancelTimer;
  }, [mode, show, cancelTimer]);

  const showControls = useCallback(() => show('desktop'), [show]);
  const showTouchOverlay = useCallback(() => show('touch'), [show]);
  const pointerHandlers: HTMLAttributes<HTMLDivElement> = {
    onPointerDownCapture: event => {
      lastPointerTypeRef.current = event.pointerType;
    },
    onPointerMove: event => {
      if (event.pointerType !== 'touch') showControls();
    },
    onPointerLeave: event => {
      if (event.pointerType !== 'touch') hideControls();
    },
  };

  return {
    pointerHandlers, lastPointerTypeRef, showControls, showTouchOverlay, hideControls,
    touchOverlayVisible: mode === 'touch',
    showOverlayBar: !playing || interacting || mode !== null,
  };
}
