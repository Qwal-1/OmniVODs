/** Lets the eye in the logo look at the text cursor of a field. */
import { turnBrandEye } from './brandEye';

let pen: CanvasRenderingContext2D | null = null;

/** Where the text cursor is in the window, or at the edge of the field when it is scrolled out of sight. */
function textCursor(input: HTMLInputElement): { x: number; y: number } | null {
  pen ??= document.createElement('canvas').getContext('2d');
  if (!pen) return null;
  const style = getComputedStyle(input);
  pen.font = style.font;
  // The end of a selection that moves is the one that the text cursor is at.
  const at = input.selectionDirection === 'backward' ? input.selectionStart : input.selectionEnd;
  const before = pen.measureText(input.value.slice(0, at ?? input.value.length)).width;
  const box = input.getBoundingClientRect();
  const left = box.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft);
  const right = box.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight);
  return { x: Math.max(left, Math.min(right, left + before - input.scrollLeft)), y: box.top + box.height / 2 };
}

/** While the field has the focus, the logo looks at its text cursor. Ends when the returned function is called. */
export function readAlong(input: HTMLInputElement): () => void {
  let frame = 0;
  let moved = false;
  const look = () => {
    if (document.activeElement !== input) return;
    cancelAnimationFrame(frame);
    // The browser scrolls the text in the field after the event.
    frame = requestAnimationFrame(() => {
      const point = textCursor(input);
      if (point) turnBrandEye(point, moved);
      moved = false;
    });
  };
  const onCursor = () => {
    moved = true;
    look();
  };
  const stop = () => {
    cancelAnimationFrame(frame);
    moved = false;
    turnBrandEye(null);
  };

  const listeners = new AbortController();
  const { signal } = listeners;
  input.addEventListener('focus', onCursor, { signal });
  input.addEventListener('input', onCursor, { signal });
  input.addEventListener('blur', stop, { signal });
  document.addEventListener('selectionchange', onCursor, { signal });
  // The text scrolls in the field, and the field scrolls with the page.
  document.addEventListener('scroll', look, { signal, capture: true, passive: true });
  window.addEventListener('resize', look, { signal });
  if (document.activeElement === input) onCursor();
  return () => {
    listeners.abort();
    stop();
  };
}
