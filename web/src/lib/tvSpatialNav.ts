export type TvDirection = 'up' | 'down' | 'left' | 'right';

const FOCUSABLE_SELECTOR = [
  '[data-tv-focusable]:not([disabled]):not([aria-disabled="true"])',
  'a[href]:not([tabindex="-1"]):not([data-tv-skip])',
  'button:not([disabled]):not([tabindex="-1"]):not([data-tv-skip])',
  'input:not([disabled]):not([type="hidden"]):not([tabindex="-1"]):not([data-tv-skip])',
  'select:not([disabled]):not([tabindex="-1"]):not([data-tv-skip])',
].join(', ');

function isVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.pointerEvents === 'none') {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 1 && rect.height > 1;
}

export function getFocusableElements(scope?: HTMLElement | null): HTMLElement[] {
  const root = scope ?? document.body;
  if (!root) return [];
  const all = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  // Prefer explicit [data-tv-focusable] when inside a TV scope, while keeping standard buttons/inputs accessible.
  return all.filter((el) => {
    if (el.closest('[data-tv-ignore]')) return false;
    return isVisible(el);
  });
}

export function focusElement(el: HTMLElement | null): boolean {
  if (!el) return false;
  try {
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
    return true;
  } catch {
    return false;
  }
}

export function focusFirstInScope(scope?: HTMLElement | null): boolean {
  const root = scope ?? document.body;
  const preferred = root?.querySelector<HTMLElement>('[data-tv-autofocus]');
  if (preferred && isVisible(preferred)) {
    return focusElement(preferred);
  }
  const candidates = getFocusableElements(root);
  if (candidates.length === 0) return false;
  return focusElement(candidates[0]);
}

export function moveTvFocus(direction: TvDirection, scope?: HTMLElement | null): boolean {
  const candidates = getFocusableElements(scope);
  if (candidates.length === 0) return false;

  const active = document.activeElement as HTMLElement | null;
  if (!active || !candidates.includes(active)) {
    return focusFirstInScope(scope);
  }

  const from = active.getBoundingClientRect();
  const fromCx = from.left + from.width / 2;
  const fromCy = from.top + from.height / 2;

  let best: HTMLElement | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const el of candidates) {
    if (el === active) continue;
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;

    let primary = 0;
    let secondary = 0;

    if (direction === 'right') {
      if (cx <= fromCx + 4) continue;
      primary = Math.max(0, r.left - from.right) + (cx - fromCx) * 0.25;
      secondary = Math.abs(cy - fromCy);
    } else if (direction === 'left') {
      if (cx >= fromCx - 4) continue;
      primary = Math.max(0, from.left - r.right) + (fromCx - cx) * 0.25;
      secondary = Math.abs(cy - fromCy);
    } else if (direction === 'down') {
      if (cy <= fromCy + 4) continue;
      primary = Math.max(0, r.top - from.bottom) + (cy - fromCy) * 0.25;
      secondary = Math.abs(cx - fromCx);
    } else {
      if (cy >= fromCy - 4) continue;
      primary = Math.max(0, from.top - r.bottom) + (fromCy - cy) * 0.25;
      secondary = Math.abs(cx - fromCx);
    }

    // Weight cross-axis offset higher so rows/columns feel natural on a TV grid.
    const score = primary + secondary * 2.4;
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }

  if (!best) return false;
  return focusElement(best);
}
