import { useCallback, useLayoutEffect, useRef } from 'react';
import { copyOf, copyScroll, onlyPictureAt, pictureIn, SLIDE, standsStill, WHOLE, type Box } from '../../lib/motion';

const MS = 320;

/** Lets the video grow into theater mode and shrink back, while chat leaves or comes back at its side. */
export function useTheaterGlide(theaterMode: boolean) {
  const beforeRef = useRef<{ picture: Box; chat?: { box: Box; copy: HTMLElement; original: HTMLElement } } | null>(null);

  /** Call it right before the mode changes. */
  const remember = useCallback(() => {
    const video = document.querySelector('.watch-video');
    const side = document.querySelector<HTMLElement>('.watch-side');
    if (standsStill() || !video) return;
    const box = side?.getBoundingClientRect();
    beforeRef.current = {
      picture: pictureIn(video.getBoundingClientRect()),
      chat: side && box?.width ? { box, copy: copyOf(side), original: side } : undefined,
    };
  }, []);

  useLayoutEffect(() => {
    const before = beforeRef.current;
    beforeRef.current = null;
    const video = document.querySelector<HTMLElement>('.watch-video');
    const side = document.querySelector<HTMLElement>('.watch-side');
    if (!before || !video) return;
    const running: Animation[] = [];
    const frame = video.getBoundingClientRect();
    video.style.transformOrigin = '0 0';
    video.style.zIndex = '4';
    const grow = video.animate([onlyPictureAt(frame, pictureIn(frame), before.picture), WHOLE], { duration: MS, easing: SLIDE });
    grow.onfinish = () => {
      video.style.transformOrigin = '';
      video.style.zIndex = '';
    };
    running.push(grow);

    const offside = (at: Box) => `translateX(${side?.dataset.side === 'left' ? -at.width - 20 : at.width + 20}px)`;
    let layer: HTMLElement | undefined;
    if (before.chat) {
      const { box, copy, original } = before.chat;
      // The colours of chat depend on the page around it.
      layer = document.createElement('div');
      layer.className = 'watch-framed leaving-chat';
      Object.assign(layer.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px` });
      Object.assign(copy.style, { width: '100%', height: '100%', maxWidth: 'none', margin: '0' });
      layer.append(copy);
      document.body.append(layer);
      copyScroll(original, copy);
      const leave = layer.animate([{ transform: 'none' }, { transform: offside(box) }], { duration: MS * 0.8, easing: SLIDE, fill: 'forwards' });
      leave.onfinish = () => layer?.remove();
    } else if (side) {
      const box = side.getBoundingClientRect();
      if (box.width) running.push(side.animate([{ transform: offside(box) }, { transform: 'none' }], { duration: MS, easing: SLIDE }));
    }
    return () => {
      running.forEach((animation) => animation.cancel());
      video.style.transformOrigin = '';
      video.style.zIndex = '';
      layer?.remove();
    };
  }, [theaterMode]);

  return remember;
}
