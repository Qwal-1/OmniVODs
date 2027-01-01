import { flushSync } from 'react-dom';
import { standsStill } from './motion';

const MS = 420;
const EASING = 'cubic-bezier(0.35, 0.15, 0.35, 1)';

let latest = 0;

/**
 * Meanwhile the browser gives every click to the root element, which would close the menu, for example.
 * The first one ends the animation and goes to what it was meant for.
 */
function passClicksOn(transition: ViewTransition) {
  const root = document.documentElement;
  const hold = (e: Event) => {
    if (e.target === root) e.stopImmediatePropagation();
  };
  const onDown = (down: PointerEvent) => {
    hold(down);
    transition.skipTransition();
    window.addEventListener('mousedown', hold, { once: true, capture: true });
    window.addEventListener('click', (e) => {
      if (e.target !== root) return;
      hold(e);
      const { clientX, clientY, ctrlKey, metaKey, shiftKey } = e;
      const as = { bubbles: true, cancelable: true, view: window, clientX, clientY, ctrlKey, metaKey, shiftKey };
      const meant = document.elementFromPoint(clientX, clientY);
      if (down.target === root) {
        meant?.dispatchEvent(new PointerEvent('pointerdown', as));
        meant?.dispatchEvent(new MouseEvent('mousedown', as));
      }
      if (meant !== root) meant?.dispatchEvent(new MouseEvent('click', as));
    }, { once: true, capture: true });
  };
  window.addEventListener('pointerdown', onDown, true);
  void transition.finished.finally(() => window.removeEventListener('pointerdown', onDown, true));
}

/**
 * Lets the page that `change` makes spread from the middle of `button` over the one before it.
 * A click on the way ends it, so nothing has to wait.
 */
export function spreadLook(button: Element, change: () => void) {
  const root = document.documentElement;
  if (standsStill() || document.hidden || !document.startViewTransition) {
    change();
    return;
  }
  const mine = ++latest;
  const box = button.getBoundingClientRect();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const far = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));

  // A video goes on playing outside of the picture that the browser takes of the page. The menu lies over it.
  const apart: [HTMLElement | null, string][] = [
    [document.querySelector<HTMLElement>('.watch-video'), 'look-video'],
    [document.querySelector('.watch-video') ? button.closest<HTMLElement>('.watch-menu') : null, 'look-menu'],
  ];
  const menu = apart[1][0]?.getBoundingClientRect();
  apart.forEach(([el, name]) => el?.style.setProperty('view-transition-name', name));

  const transition = document.startViewTransition(() => flushSync(change));
  transition.ready.then(() => {
    const options = { duration: MS, easing: EASING, fill: 'both' } as const;
    const spread = (pseudoElement: string, cx: number, cy: number) => root.animate(
      { clipPath: [`circle(0 at ${cx}px ${cy}px)`, `circle(${far}px at ${cx}px ${cy}px)`] }, { ...options, pseudoElement });
    spread('::view-transition-new(root)', x, y);
    if (menu) spread('::view-transition-new(look-menu)', x - menu.x, y - menu.y);
  }).catch(() => {
    // The next click came first, or the browser couldn't take the picture. The colours have changed anyway.
  });
  passClicksOn(transition);
  void transition.finished.finally(() => {
    if (mine === latest) apart.forEach(([el]) => el?.style.removeProperty('view-transition-name'));
  });
}
