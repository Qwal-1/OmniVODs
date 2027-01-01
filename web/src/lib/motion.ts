/** What the animated transitions share. They only follow what the page has already done, so nothing waits for them. */

/** Starts at once and slows down at the end, without overshooting. */
export const SLIDE = 'cubic-bezier(0.3, 0.5, 0.2, 1)';
export const LEAVE = 'cubic-bezier(0.4, 0.1, 0.2, 1)';

/** For people who asked for less motion, and on Android TV, whose browser is too slow for it. */
export const standsStill = () =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.classList.contains('tv-mode');

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where a 16:9 picture is in a player. An upright phone has the player's buttons below the picture. */
export function pictureIn({ x, y, width, height }: Box): Box {
  const upright = window.matchMedia('(max-width: 1023px) and (orientation: portrait)').matches;
  const wide = Math.min(width, (height * 16) / 9);
  const tall = (wide * 9) / 16;
  return { x: x + (width - wide) / 2, y: upright ? y : y + (height - tall) / 2, width: wide, height: tall };
}

/**
 * Makes `frame`, which has its `picture` somewhere inside, look like only that picture, lying on `target`.
 * Needs a transform origin at the top left.
 */
export function onlyPictureAt(frame: Box, picture: Box, target: Box): Keyframe {
  const scale = target.width / picture.width;
  const left = picture.x - frame.x;
  const top = picture.y - frame.y;
  const right = frame.width - left - picture.width;
  const bottom = frame.height - top - picture.height;
  return {
    transform: `translate(${target.x - frame.x - left * scale}px, ${target.y - frame.y - top * scale}px) scale(${scale})`,
    clipPath: `inset(${top}px ${right}px ${bottom}px ${left}px round 18px)`,
  };
}
/** The frame as it is. The negative inset keeps its shadow. */
export const WHOLE: Keyframe = { transform: 'none', clipPath: 'inset(-60px -60px -60px -60px round 18px)' };

/** A copy of an element that is about to go, for the animation that it leaves with. It can't be used or read out. */
export function copyOf(el: HTMLElement): HTMLElement {
  const copy = el.cloneNode(true) as HTMLElement;
  copy.inert = true;
  copy.setAttribute('aria-hidden', 'true');
  copy.dataset.leaving = '';
  copy.style.pointerEvents = 'none';
  copy.querySelectorAll('iframe, video').forEach((player) => player.remove());
  return copy;
}

/** What a copy doesn't take along: how far things are scrolled and what was typed. Only works on the page. */
export function copyScroll(from: HTMLElement, copy: HTMLElement) {
  const copies = copy.querySelectorAll('*');
  from.querySelectorAll('*').forEach((el, i) => {
    const twin = copies[i];
    if (!twin) return;
    if (el.scrollTop) twin.scrollTop = el.scrollTop;
    if (el instanceof HTMLInputElement && twin instanceof HTMLInputElement) twin.value = el.value;
  });
}
