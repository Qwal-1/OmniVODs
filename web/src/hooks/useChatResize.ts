import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { UserPreferences } from '../api/client';

export const MIN_CHAT_WIDTH = 180;
export const MAX_CHAT_WIDTH = 1600;
const MIN_PLAYER_WIDTH = 160;

/** Lets the viewer drag the border between the player and chat, and saves the width. */
export function useChatResize({
  chatSide,
  setChatWidth,
  updatePreferences,
}: {
  chatSide: 'left' | 'right';
  setChatWidth: (value: number | null) => void;
  updatePreferences: (patch: Partial<UserPreferences>) => Promise<unknown>;
}) {
  const [isResizingChat, setIsResizingChat] = useState(false);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const resizeCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      resizeCleanupRef.current?.();
    };
  }, []);

  const handleChatResizeStart = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      resizeCleanupRef.current?.();

      const startX = e.clientX;
      const rect = splitContainerRef.current?.getBoundingClientRect();
      const containerLeft = rect?.left ?? 0;
      const containerRight = rect?.right ?? window.innerWidth;
      const containerWidth = rect?.width ?? window.innerWidth;
      const maxWidth = Math.min(
        MAX_CHAT_WIDTH,
        Math.max(MIN_CHAT_WIDTH, Math.floor(containerWidth - MIN_PLAYER_WIDTH))
      );

      // Keep the gap between the mouse and the chat's edge, so the width doesn't jump at the start.
      const widthAt = (clientX: number) => (chatSide === 'left' ? clientX - containerLeft : containerRight - clientX);
      const chatNow = e.currentTarget.nextElementSibling?.getBoundingClientRect().width;
      const gap = chatNow ? widthAt(startX) - chatNow : 0;

      let dragging = false;
      let latestWidth: number | null = null;

      const onMove = (ev: PointerEvent) => {
        if (!dragging) {
          if (Math.abs(ev.clientX - startX) < 3) return;
          dragging = true;
          setIsResizingChat(true);
        }
        const raw = widthAt(ev.clientX) - gap;
        const clamped = Math.round(Math.min(maxWidth, Math.max(MIN_CHAT_WIDTH, raw)));
        latestWidth = clamped;
        setChatWidth(clamped);
      };

      const finish = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        resizeCleanupRef.current = null;
        if (dragging) {
          setIsResizingChat(false);
        }
        if (latestWidth !== null) {
          void updatePreferences({ chatWidth: latestWidth });
        }
      };

      resizeCleanupRef.current = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        resizeCleanupRef.current = null;
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
    },
    [chatSide, setChatWidth, updatePreferences]
  );

  const handleChatResizeReset = useCallback(() => {
    setChatWidth(null);
    void updatePreferences({ chatWidth: 0 });
  }, [setChatWidth, updatePreferences]);

  return { isResizingChat, splitContainerRef, handleChatResizeStart, handleChatResizeReset };
}
