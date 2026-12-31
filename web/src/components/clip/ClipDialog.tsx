import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

/** The window that clips are made and watched in. It fills the screen on phones. */
export function ClipDialog({ label, header, closeLabel, onClose, children }: {
  label: string;
  header: ReactNode;
  closeLabel: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement | null>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    // Otherwise the first button has the focus, and Space presses it instead of pausing the video.
    dialog?.focus();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={label}
      tabIndex={-1}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="clip-dialog m-auto w-[min(1100px,calc(100vw-2rem))] h-[min(720px,calc(100dvh-2rem))] max-w-none max-h-none max-lg:w-screen max-lg:h-dvh rounded-xl max-lg:rounded-none border max-lg:border-0 border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#15171c] text-zinc-900 dark:text-zinc-100 overflow-hidden outline-none backdrop:bg-black/75"
    >
      <div className="h-full flex flex-col">
        <div className="shrink-0 flex items-center gap-2 px-4 py-2 max-lg:landscape:py-1">
          {header}
          <button
            type="button"
            onClick={onClose}
            aria-label={closeLabel}
            title={closeLabel}
            className="shrink-0 inline-flex items-center justify-center w-9 h-9 rounded text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-zinc-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

/** Video and chat side by side, or stacked on an upright phone. */
export function ClipStage({ player, chat }: { player: ReactNode; chat: ReactNode }) {
  return (
    <div className="flex-1 min-h-0 flex max-lg:portrait:flex-col">
      <div className="relative flex-1 min-w-0 max-lg:portrait:flex-none bg-black">{player}</div>
      <aside
        aria-label="Chat replay"
        className="w-[290px] max-lg:landscape:w-[230px] max-lg:portrait:w-full max-lg:portrait:flex-1 min-h-0 shrink-0 max-lg:portrait:shrink border-l max-lg:portrait:border-l-0 border-zinc-200 dark:border-zinc-800/90 bg-zinc-50 dark:bg-[#0e0f12]"
      >
        {chat}
      </aside>
    </div>
  );
}
