import { useLayoutEffect, type RefObject } from 'react';
import { standsStill } from '../../lib/motion';

const MS = 700;
/** The part of the time that the last spike starts after the first one. */
const LATER = 0.45;

/** How much of its height a spike has, at a place from 0 to 1. Each goes a little over its height and back. */
export function grownAt(place: number, time: number): number {
  const t = Math.max(0, Math.min(1, (time - place * LATER) / (1 - LATER))) - 1;
  return 1 + 2.4 * t ** 3 + 1.4 * t ** 2;
}

/** The path of `wave` while its spikes rise. */
export const risingPath = (path: string, width: number, time: number) =>
  path.replace(/L(\d+) ([\d.]+)/g, (_, x: string, y: string) =>
    `L${x} ${Math.max(0, 100 - (100 - Number(y)) * grownAt(Number(x) / width, time)).toFixed(2)}`);

/**
 * Lets the spikes rise out of the bar the first time that someone sees them. `risen` keeps the VOD it was done for.
 * Only the picture moves: the graph can be used from the start.
 */
export function useRisingGraph(plot: RefObject<HTMLElement | null>, path: string, width: number, id: string, risen: RefObject<string | null>) {
  useLayoutEffect(() => {
    const el = plot.current;
    if (!el || !path || width <= 1 || risen.current === id) return;
    if (standsStill()) {
      risen.current = id;
      return;
    }
    const draw = (d: string) => el.querySelectorAll('svg path').forEach((line) => line.setAttribute('d', d));
    const panel = el.closest('.player-panel');
    let frame = 0;
    const rise = () => {
      observer.disconnect();
      let began: number | undefined;
      const step = (now: number) => {
        began ??= now;
        const time = (now - began) / MS;
        if (time < 1) {
          draw(risingPath(path, width, time));
          frame = requestAnimationFrame(step);
        } else {
          draw(path);
          delete el.dataset.rising;
          risen.current = id;
        }
      };
      draw(risingPath(path, width, 0));
      el.dataset.rising = '';
      frame = requestAnimationFrame(step);
    };
    // With the controls hidden nobody would see it.
    const seen = () => !panel || getComputedStyle(panel).getPropertyValue('--shown').trim() !== '0';
    const observer = new MutationObserver(() => {
      if (seen()) rise();
    });
    if (seen()) rise();
    else observer.observe(panel!, { attributes: true, attributeFilter: ['data-visible'] });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      if (el.dataset.rising === undefined) return;
      // More of the chat came in on the way. The rest doesn't start all over again.
      draw(path);
      delete el.dataset.rising;
      risen.current = id;
    };
  }, [plot, path, width, id, risen]);
}
