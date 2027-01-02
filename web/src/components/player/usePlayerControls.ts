import { useCallback, useEffect, useRef, useState, type HTMLAttributes } from 'react';

const MOUSE_IDLE_MS = 2500;
const TOUCH_IDLE_MS = 3000;

export function usePlayerControls(playing: boolean, interacting: boolean) {
  const [mode, setMode] = useState<'desktop' | 'touch' | null>('desktop');
  const timer = useRef<number | null>(null);
  const lastPointerTypeRef = useRef('mouse');
  const controlsRef = useRef<HTMLDivElement>(null);
  const overControlsRef = useRef(false);
  /** True from when the video plays until an eye has shown that it is paused. */
  const justPausedRef = useRef(false);
  useEffect(() => {
    if (playing) justPausedRef.current = true;
  }, [playing]);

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
    // A mouse resting on the controls keeps them up.
    if (playing && (next === 'touch' || !overControlsRef.current)) {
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
  /** Call before a button starts or pauses the video. A finger that starts it leaves the picture free. */
  const hideOnTouchPlay = () => {
    if (!playing && lastPointerTypeRef.current === 'touch') hideControls();
  };
  const pointerHandlers: HTMLAttributes<HTMLDivElement> = {
    onPointerDownCapture: event => {
      lastPointerTypeRef.current = event.pointerType;
    },
    onPointerMove: event => {
      if (event.pointerType === 'touch') return;
      // Hidden controls let the pointer through, so the event target can't tell whether it is over them.
      const box = controlsRef.current?.getBoundingClientRect();
      overControlsRef.current = !!box
        && event.clientX >= box.left && event.clientX <= box.right
        && event.clientY >= box.top && event.clientY <= box.bottom;
      showControls();
    },
    onPointerLeave: event => {
      if (event.pointerType === 'touch') return;
      overControlsRef.current = false;
      hideControls();
    },
  };

  return {
    pointerHandlers, controlsRef, lastPointerTypeRef, showControls, showTouchOverlay, hideControls, hideOnTouchPlay,
    justPausedRef,
    touchOverlayVisible: mode === 'touch',
    showOverlayBar: !playing || interacting || mode !== null,
  };
}
