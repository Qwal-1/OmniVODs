import { useLayoutEffect, type RefObject } from 'react';
import { copyOf, copyScroll, LEAVE, SLIDE, standsStill } from '../lib/motion';

export interface Appearance {
  /** How it looks before it is there and after it has gone. */
  away: Keyframe;
  ms: number;
  easing?: string;
}

/**
 * Lets an element appear when it is added to the page and disappear when it is removed.
 * It is gone at once for everything else: a copy of it plays the way out.
 * `moving` names the part that moves, if that isn't the whole element. The rest fades.
 */
export function useAppear(ref: RefObject<HTMLElement | null>, { away, ms, easing = SLIDE }: Appearance, moving?: string) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || standsStill()) return;
    const partOf = (root: HTMLElement) => (moving ? root.querySelector<HTMLElement>(moving) : null);
    const part = partOf(el);
    const arrival = part
      ? [el.animate([{ opacity: 0 }, {}], { duration: ms, easing: 'ease' }), part.animate([away, {}], { duration: ms, easing })]
      : [el.animate([away, {}], { duration: ms, easing })];

    return () => {
      if (standsStill() || !el.parentNode) return;
      const { opacity, transform } = getComputedStyle(part ?? el);
      const copy = copyOf(el);
      el.parentNode.insertBefore(copy, el);
      copyScroll(el, copy);
      const options = { duration: ms * 0.75, easing: LEAVE, fill: 'forwards' } as const;
      const gone = copy.animate([{ opacity: part ? getComputedStyle(el).opacity : opacity, ...(part ? {} : { transform }) },
        part ? { opacity: 0 } : away], options);
      partOf(copy)?.animate([{ opacity, transform }, away], options);
      arrival.forEach((animation) => animation.cancel());
      gone.onfinish = () => copy.remove();
      // In development React takes every effect back once, without removing anything.
      queueMicrotask(() => {
        if (el.isConnected) copy.remove();
      });
    };
  // Only when it comes and goes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
