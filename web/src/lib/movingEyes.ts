import { useSyncExternalStore } from 'react';

/** Still eyes only change when something happens to them: they don't blink, doze or look around. */
export type Eyes = 'moving' | 'still';

const KEY = 'omnivods:eyes';
const listeners = new Set<() => void>();
let current: Eyes | undefined;

function read(): Eyes {
  if (current) return current;
  try {
    current = localStorage.getItem(KEY) === 'still' ? 'still' : 'moving';
  } catch {
    current = 'moving';
  }
  // For still-eyes.css.
  document.documentElement.dataset.eyes = current;
  return current;
}

function write(next: Eyes) {
  current = next;
  document.documentElement.dataset.eyes = next;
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
export function useEyes() {
  return [useSyncExternalStore(subscribe, read), write] as const;
}

export const asksForLessMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** For people who switched the eyes off, or asked their device for less motion. */
export const eyesStandStill = () => read() === 'still' || asksForLessMotion();
