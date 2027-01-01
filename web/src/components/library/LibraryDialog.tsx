import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { X } from 'lucide-react';
import { useAppear } from '../../hooks/useAppear';
import { dialogIconButton } from './dialogStyles';
import './library-dialog.css';

const GROW = { away: { opacity: 0, transform: 'scale(var(--grows-from, 0.96))' }, ms: 240 };

/** A window over the library, in the same colours as the page behind it. */
export function LibraryDialog({
  label,
  heading,
  actions,
  closeLabel,
  onClose,
  panelRef,
  width = 'max-w-2xl',
  className = '',
  children,
}: {
  label: string;
  heading: ReactNode;
  /** Buttons to the left of the close button. */
  actions?: ReactNode;
  closeLabel: string;
  onClose: () => void;
  panelRef?: RefObject<HTMLDivElement | null>;
  width?: string;
  className?: string;
  children: ReactNode;
}) {
  const ownRef = useRef<HTMLDivElement>(null);
  const ref = panelRef ?? ownRef;
  // Read before the window is there, because a field in it may take the focus right away.
  const [opener] = useState(() => document.activeElement);

  useEffect(() => {
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus();
    return () => {
      // Whatever closed the window may have moved the focus on purpose, so only fill a gap.
      if (document.activeElement === document.body && opener instanceof HTMLElement) opener.focus();
    };
  }, [ref, opener]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  // It grows out of what was clicked, and goes back into it.
  const shadeRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const from = opener instanceof HTMLElement && opener !== document.body ? opener.getBoundingClientRect() : null;
    const panel = ref.current;
    if (!panel || !from?.width) return;
    // Seen from the middle, which stays where it is when the content comes in later.
    const box = panel.getBoundingClientRect();
    panel.style.setProperty('--grows-from', '0.3');
    panel.style.transformOrigin = `calc(50% + ${from.x + from.width / 2 - box.x - box.width / 2}px) calc(50% + ${from.y + from.height / 2 - box.y - box.height / 2}px)`;
  }, [ref, opener]);
  useAppear(shadeRef, GROW, '.library-dialog');

  return (
    <div
      ref={shadeRef}
      className="fixed inset-0 z-50 bg-(--backdrop) flex items-center justify-center p-4 max-sm:p-3"
      onClick={onClose}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className={`library-dialog w-full ${width} max-h-[86dvh] flex flex-col rounded-2xl shadow-2xl overflow-hidden outline-none ${className}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 pl-6 pr-4 pt-5 pb-4 max-sm:pl-4 max-sm:pr-2.5 max-sm:pt-4 shrink-0">
          <div className="min-w-0">{heading}</div>
          <div className="flex items-center gap-1 -mt-1 shrink-0">
            {actions}
            <button type="button" onClick={onClose} className={dialogIconButton} aria-label={closeLabel}>
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}
