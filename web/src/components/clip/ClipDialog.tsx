import { useCallback, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { LEAVE, onlyPictureAt, pictureIn, SLIDE, standsStill, WHOLE } from '../../lib/motion';
import { dialogIconButton } from '../library/dialogStyles';
import '../watch/watch.css';
import './clip.css';

const pick = ({ transform, clipPath }: CSSStyleDeclaration) => ({ transform, clipPath });

/** The window that clips are made and watched in. It fills the screen on phones. */
export function ClipDialog({ label, header, closeLabel, barsPx = 58, growsOutOf, closing = false, onClose, onClosed, children }: {
  label: string;
  header: ReactNode;
  closeLabel: string;
  /** The height of everything above and below the video. The window is sized so the video fills the rest. */
  barsPx?: number;
  /** Selects the player on the page whose picture turns into the one in the window. */
  growsOutOf?: string;
  /** Shrinks the window back into that player, and then calls `onClosed`. */
  closing?: boolean;
  onClose: () => void;
  onClosed?: () => void;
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

  /** The window as nothing but its picture, lying on the one of the page. */
  const small = useCallback(() => {
    const player = growsOutOf && !standsStill() ? document.querySelector(growsOutOf)?.getBoundingClientRect() : null;
    const dialog = ref.current;
    const stage = dialog?.querySelector('.clip-picture');
    if (!player?.width || !dialog || !stage) return null;
    // Measured at rest, also when it closes before it has fully opened.
    const moves = dialog.getAnimations();
    const now = { ...pick(getComputedStyle(dialog)) };
    moves.forEach((animation) => animation.cancel());
    return { now, away: onlyPictureAt(dialog.getBoundingClientRect(), pictureIn(stage.getBoundingClientRect()), pictureIn(player)) };
  }, [growsOutOf]);

  useLayoutEffect(() => {
    const from = small();
    if (!from) return;
    const options = { duration: 340, easing: SLIDE };
    ref.current?.animate([from.away, WHOLE], options);
    ref.current?.animate([{ opacity: 0 }, { opacity: 1 }], { ...options, pseudoElement: '::backdrop' });
  }, [small]);

  const closedRef = useRef(onClosed);
  closedRef.current = onClosed;
  useLayoutEffect(() => {
    if (!closing) return;
    const dialog = ref.current;
    const to = small();
    if (!dialog || !to) {
      closedRef.current?.();
      return;
    }
    // No longer over everything, so the page hears clicks and keys again. The player keeps its picture.
    dialog.close();
    dialog.inert = true;
    dialog.dataset.leaving = '';
    const shade = document.createElement('div');
    shade.className = 'clip-shade';
    dialog.before(shade);
    const options = { duration: 260, easing: LEAVE, fill: 'forwards' } as const;
    shade.animate([{ opacity: 1 }, { opacity: 0 }], options);
    const shrink = dialog.animate([to.now.transform === 'none' ? WHOLE : to.now, to.away], options);
    shrink.onfinish = () => closedRef.current?.();
    return () => {
      shrink.onfinish = null;
      shade.remove();
    };
  }, [closing, small]);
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
      <div className="clip-picture relative flex-1 min-w-0 max-lg:portrait:flex-none bg-black max-lg:portrait:bg-transparent">{player}</div>
      <aside
        aria-label="Chat replay"
        className={`w-(--clip-chat) max-lg:landscape:w-[230px] max-lg:portrait:w-full max-lg:portrait:flex-1 min-h-0 shrink-0 max-lg:portrait:shrink chat-pane`}
      >
        {chat}
      </aside>
    </div>
  );
}
