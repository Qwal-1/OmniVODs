import { useCallback, useEffect, useRef, useState } from 'react';

/** How long after a scroll by the viewer a change of size leaves the scrolling to them. */
const INPUT_MS = 300;
const UP_KEYS = new Set(['ArrowUp', 'PageUp', 'Home']);

interface Seen {
  top: number;
  width: number;
  height: number;
  content: number;
}

/**
 * Keeps a list at its newest message until the viewer scrolls up.
 *
 * Text wraps differently after a change of size. The browser then holds on to the message on top, which moves the
 * newest one out of sight, or shifts the list up as if the viewer had scrolled. So a change of size goes back to the
 * newest message, and the scrolling it causes never pauses or resumes the list. Android TV has a fixed size.
 */
export function useFollowNewest(fixedSize: boolean) {
  const [following, setFollowing] = useState(true);
  const followingRef = useRef(following);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const seenRef = useRef<Seen>({ top: 0, width: 0, height: 0, content: 0 });
  const scrolledUpAtRef = useRef(-INPUT_MS);

  const remember = (el: HTMLElement) => {
    seenRef.current = { top: el.scrollTop, width: el.clientWidth, height: el.clientHeight, content: el.scrollHeight };
  };
  const toNewest = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    // Compared against in handleScroll, so our own jump never looks like the viewer scrolling up.
    remember(el);
  }, []);

  /** To be called before paint whenever the messages or `following` change. */
  const handleItems = useCallback(() => {
    followingRef.current = following;
    if (following) toNewest();
    else if (scrollRef.current) remember(scrollRef.current);
  }, [following, toNewest]);

  const watchSize = useCallback((el: HTMLElement | null) => {
    if (!el || fixedSize) return;
    const observer = new ResizeObserver(() => {
      if (followingRef.current && performance.now() - scrolledUpAtRef.current > INPUT_MS) toNewest();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [fixedSize, toNewest]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || fixedSize) return;
    const scrolledUp = () => {
      scrolledUpAtRef.current = performance.now();
    };
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY < 0) scrolledUp();
    };
    const onKey = (e: KeyboardEvent) => {
      if (UP_KEYS.has(e.key)) scrolledUp();
    };
    el.addEventListener('wheel', onWheel, { passive: true });
    el.addEventListener('touchmove', scrolledUp, { passive: true });
    el.addEventListener('keydown', onKey);
    const unwatch = watchSize(el);
    return () => {
      unwatch?.();
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchmove', scrolledUp);
      el.removeEventListener('keydown', onKey);
    };
  }, [fixedSize, watchSize]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const seen = seenRef.current;
    const resized = el.clientWidth !== seen.width || el.clientHeight !== seen.height || el.scrollHeight !== seen.content;
    remember(el);
    if (!fixedSize && resized && performance.now() - scrolledUpAtRef.current > INPUT_MS) {
      if (followingRef.current) toNewest();
      return;
    }
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 48) setFollowing(true);
    else if (el.scrollTop < seen.top - 4) setFollowing(false);
  };

  return { following, setFollowing, scrollRef, contentRef: watchSize, toNewest, handleItems, handleScroll };
}
