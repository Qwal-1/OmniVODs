import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { X } from 'lucide-react';

/** A window over the library, in the same colours as the page behind it. */
export function LibraryDialog({
  label,
  heading,
  closeLabel,
  onClose,
  panelRef,
  className = '',
  children,
}: {
  label: string;
  heading: ReactNode;
  closeLabel: string;
  onClose: () => void;
  panelRef?: RefObject<HTMLDivElement | null>;
  className?: string;
  children: ReactNode;
}) {
  const ownRef = useRef<HTMLDivElement>(null);
  const ref = panelRef ?? ownRef;
  const openerRef = useRef<Element | null>(null);

  useEffect(() => {
    if (!openerRef.current) openerRef.current = document.activeElement;
    ref.current?.focus();
    return () => {
      // Whatever closed the window may have moved the focus on purpose, so only fill a gap.
      const opener = openerRef.current;
      if (document.activeElement === document.body && opener instanceof HTMLElement) opener.focus();
    };
  }, [ref]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 bg-[#1c1238]/45 dark:bg-[#0a0618]/70 flex items-center justify-center p-4 max-sm:p-3"
      onClick={onClose}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className={`library-dialog w-full max-w-2xl max-h-[86dvh] flex flex-col rounded-2xl shadow-2xl overflow-hidden outline-none ${className}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 pl-6 pr-4 pt-5 pb-4 max-sm:pl-4 max-sm:pr-2.5 max-sm:pt-4 shrink-0">
          <div className="min-w-0">{heading}</div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 -mt-1 rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-white/60 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-white/10 cursor-pointer shrink-0"
            aria-label={closeLabel}
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
