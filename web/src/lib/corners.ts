import { useSyncExternalStore } from 'react';

export type Corners = 'round' | 'square';

const KEY = 'omnivods:corners';
const listeners = new Set<() => void>();
let current: Corners | undefined;

function read(): Corners {
  if (current) return current;
  try {
    current = localStorage.getItem(KEY) === 'square' ? 'square' : 'round';
  } catch {
    current = 'round';
  }
  // For square-corners.css.
  document.documentElement.dataset.corners = current;
  return current;
}

function write(next: Corners) {
  current = next;
  document.documentElement.dataset.corners = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // The choice still counts until the page closes.
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The viewer's choice, kept in this browser. useAccountLook also keeps it in the account. */
export function useCorners() {
  return [useSyncExternalStore(subscribe, read), write] as const;
}
