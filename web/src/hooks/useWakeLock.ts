import { useEffect } from 'react';

/**
 * Keeps the device screen awake via the Screen Wake Lock API while `active` is
 * true (e.g. during video or chat replay in portrait mode on mobile browsers,
 * where inline `<video>` or iframe embeds do not always prevent screen sleep).
 *
 * Automatically releases the lock when paused/unmounted and re-acquires it if
 * the user switches tabs and returns while playback is still active.
 */
export function useWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;

    let cancelled = false;
    let sentinel: WakeLockSentinel | null = null;

    const release = () => {
      const current = sentinel;
      sentinel = null;
      if (current && !current.released) {
        current.release().catch(() => {});
      }
    };

    const request = async () => {
      if (cancelled || document.visibilityState !== 'visible') return;
      if (sentinel && !sentinel.released) return;
      try {
        const next = await navigator.wakeLock.request('screen');
        if (cancelled) {
          next.release().catch(() => {});
          return;
        }
        sentinel = next;
        next.addEventListener(
          'release',
          () => {
            if (sentinel === next) sentinel = null;
          },
          { once: true }
        );
      } catch {
        // Ignore: rejected in low-power mode, background tabs, or non-secure contexts
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void request();
      } else {
        release();
      }
    };

    void request();
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      release();
    };
  }, [active]);
}
