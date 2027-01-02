import { useSyncExternalStore } from 'react';

const KEY = 'omnivods:chapter-pin';
const listeners = new Set<() => void>();
let pinned: boolean | undefined;

function read() {
  if (pinned !== undefined) return pinned;
  try {
    pinned = localStorage.getItem(KEY) !== 'unpinned';
  } catch {
    pinned = true;
  }
  return pinned;
}

function write(next: boolean) {
  pinned = next;
  try {
    localStorage.setItem(KEY, next ? 'pinned' : 'unpinned');
  } catch {
    // The choice still counts until the page closes.
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Whether the current chapter stays above the chat. Each device keeps its own choice, because a phone has less room. */
export const useChapterPinned = () => [useSyncExternalStore(subscribe, read), write] as const;
