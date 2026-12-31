import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { dialogIconButton } from '../library/dialogStyles';
import '../watch/watch.css';
import './clip.css';

/** The window that clips are made and watched in. It fills the screen on phones. */
export function ClipDialog({ label, header, closeLabel, barsPx = 58, onClose, children }: {
  label: string;
  header: ReactNode;
  closeLabel: string;
  /** The height of everything above and below the video. The window is sized so the video fills the rest. */
  barsPx?: number;
  onClose: () => void;
  children: ReactNode;
}) {
  const { preferences } = useAuth();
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
      style={{ '--clip-chat': `min(${preferences.chatWidth || 340}px, 35vw)`, '--clip-bars': `${barsPx}px` } as CSSProperties}
      className="clip-dialog m-auto max-w-none max-h-none rounded-2xl max-lg:rounded-none text-(--menu-ink) shadow-2xl overflow-hidden outline-none"
    >
      <div className="h-full flex flex-col">
        <div className="shrink-0 flex items-center gap-2 pl-5 pr-3 py-2 max-lg:pl-4 max-lg:pr-2 max-lg:landscape:py-1">
          {header}
          <button
            type="button"
            onClick={onClose}
            aria-label={closeLabel}
            title={closeLabel}
            className={`${dialogIconButton} shrink-0`}
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

/** Video and chat side by side, or stacked on an upright phone. */
export function ClipStage({ player, chat }: { player: ReactNode; chat: ReactNode }) {
  const left = useAuth().preferences.chatSide === 'left';
  return (
    <div className={`flex-1 min-h-0 flex ${left ? 'flex-row-reverse' : ''} max-lg:portrait:flex-col`}>
      <div className="relative flex-1 min-w-0 max-lg:portrait:flex-none bg-black max-lg:portrait:bg-transparent">{player}</div>
      <aside
        aria-label="Chat replay"
        className={`w-(--clip-chat) max-lg:landscape:w-[230px] max-lg:portrait:w-full max-lg:portrait:flex-1 min-h-0 shrink-0 max-lg:portrait:shrink chat-pane`}
      >
        {chat}
      </aside>
    </div>
  );
}
