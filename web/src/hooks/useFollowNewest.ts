import { useCallback, useEffect, useRef, useState } from 'react';

/** How long after a scroll by the viewer a change of size leaves the scrolling to them. */
const INPUT_MS = 300;
/** This close to the newest message counts as being there. */
const NEAR_PX = 48;
const UP_KEYS = new Set(['ArrowUp', 'PageUp', 'Home']);

interface Seen {
  top: number;
  width: number;
  height: number;
  content: number;
}

const nearNewest = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_PX;

/**
 * Keeps a list at its newest message until the viewer scrolls up.
 *
 * Text wraps differently after a change of size. The browser then holds on to the message on top, which moves the
 * newest one out of sight, or shifts the list up as if the viewer had scrolled. So a change of size goes back to the
 * newest message, and the scrolling it causes never pauses or resumes the list. Android TV has a fixed size.
 *
 * Resuming also changes the size, of the list and of its content. Under a scrollbar that is being dragged this moves
 * the list up again, over and over in Firefox. So a list whose scrollbar is held resumes when it is let go.
 */
export function useFollowNewest(fixedSize: boolean) {
  const [following, setFollowing] = useState(true);
  const followingRef = useRef(following);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const seenRef = useRef<Seen>({ top: 0, width: 0, height: 0, content: 0 });
  const scrolledUpAtRef = useRef(-INPUT_MS);

  /** Set while the scrollbar is held: whether it was last dragged to the newest message. */
  const heldRef = useRef<{ atNewest: boolean } | null>(null);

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
    // Only a press on the scrollbar, or beside the messages, has the list itself as its target.
    const onPress = (e: PointerEvent) => {
      if (e.target === el && e.button === 0) heldRef.current = { atNewest: nearNewest(el) };
    };
    const letGo = () => {
      const held = heldRef.current;
      heldRef.current = null;
      if (held?.atNewest) setFollowing(true);
    };
    // In case the browser did not tell that the button was let go.
    const onMove = (e: PointerEvent) => {
      if (heldRef.current && e.buttons === 0) letGo();
    };
    el.addEventListener('pointerdown', onPress);
    window.addEventListener('pointerup', letGo);
    window.addEventListener('pointercancel', letGo);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('blur', letGo);
    el.addEventListener('wheel', onWheel, { passive: true });
    el.addEventListener('touchmove', scrolledUp, { passive: true });
    el.addEventListener('keydown', onKey);
    const unwatch = watchSize(el);
    return () => {
      unwatch?.();
      heldRef.current = null;
      el.removeEventListener('pointerdown', onPress);
      window.removeEventListener('pointerup', letGo);
      window.removeEventListener('pointercancel', letGo);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('blur', letGo);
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
    const movedUp = el.scrollTop < seen.top - 4;
    if (heldRef.current) {
      heldRef.current.atNewest = nearNewest(el);
      if (movedUp) setFollowing(false);
    } else if (nearNewest(el)) setFollowing(true);
    else if (movedUp) setFollowing(false);
  };

  return { following, setFollowing, scrollRef, contentRef: watchSize, toNewest, handleItems, handleScroll };
}
