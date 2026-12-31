import { useCallback, useRef, useState } from 'react';
import { AlignCenter, AlignJustify, AlignLeft, AlignRight } from 'lucide-react';
import { useDismiss } from '../../hooks/useDismiss';
import { Icon } from '../Icon';
import { LONG_SKIPS } from './ChatOnlyBar';

export type ChatAlign = 'left' | 'center' | 'right' | 'full';

const ALIGNMENTS = [
  { value: 'left', title: 'Align chat left', icon: AlignLeft },
  { value: 'center', title: 'Center chat', icon: AlignCenter },
  { value: 'right', title: 'Align chat right', icon: AlignRight },
  { value: 'full', title: 'Full width', icon: AlignJustify },
] as const;

/** The seldom needed buttons of the chat-only page. */
export function ChatOnlyMenu({ align, onAlign, onSkip, issuesUrl }: {
  align: ChatAlign;
  onAlign: (align: ChatAlign) => void;
  /** Left out until a time has been chosen. */
  onSkip?: (deltaSec: number) => void;
  issuesUrl: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, rootRef, buttonRef);

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        className="watch-action"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label="More"
        title="More"
      >
        <Icon name="more" />
      </button>
      {open && (
        <div className="watch-menu chat-only-menu">
          {onSkip && (
            <div className="chat-only-row chat-only-more-skips" role="group" aria-label="Skip further">
              <span>Skip further</span>
              <div>
                {LONG_SKIPS.map((skip) => (
                  <button key={skip.sec} type="button" onClick={() => onSkip(skip.sec)} title={skip.title} aria-label={skip.title}>
                    {skip.label}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="chat-only-row chat-only-align" role="group" aria-label="Chat alignment">
            <span>Position of chat</span>
            <div>
              {ALIGNMENTS.map(({ value, title, icon: AlignIcon }) => (
                <button key={value} type="button" onClick={() => onAlign(value)} aria-pressed={align === value} title={title} aria-label={title}>
                  <AlignIcon />
                </button>
              ))}
            </div>
          </div>
          <a href={issuesUrl} target="_blank" rel="noreferrer" onClick={close}>
            <Icon name="bug" />
            Report a bug or send feedback
          </a>
        </div>
      )}
    </div>
  );
}
