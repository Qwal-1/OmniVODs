import { useSyncExternalStore } from 'react';

/** One see-through pill, or a row of buttons straight on the picture. */
export type PlayerLayout = 'pill' | 'row';

const KEY = 'omnivods.playerControls';
const listeners = new Set<() => void>();
let current: PlayerLayout | undefined;

function read(): PlayerLayout {
  if (current) return current;
  try {
    current = localStorage.getItem(KEY) === 'pill' ? 'pill' : 'row';
  } catch {
    current = 'row';
  }
  return current;
}

function write(next: PlayerLayout) {
  current = next;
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

/** The viewer's choice of controls, kept in this browser. useAccountLook also keeps it in the account. */
export function usePlayerLayout() {
  return [useSyncExternalStore(subscribe, read), write] as const;
}
