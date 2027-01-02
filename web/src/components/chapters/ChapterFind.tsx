import { useRef } from 'react';
import { X } from 'lucide-react';
import { Icon } from '../Icon';
import './chapter-find.css';

/**
 * The search field of the chapters. Next to the categories on an upright phone it is only its icon. The CSS opens it
 * over the categories while it has the focus or text. It is a label, so a tap focuses the field and brings the keyboard.
 */
export function ChapterFind({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  return (
    <label className="chapter-find">
      <Icon name="find" className="w-5 h-5" />
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Find a chapter"
        aria-label="Find a chapter"
      />
      <button
        type="button"
        className="find-close"
        aria-label="Close search"
        // Keeps the focus in the field until the click, or an empty field would close under the finger.
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          onChange('');
          inputRef.current?.blur();
          e.currentTarget.blur();
        }}
      >
        <X className="w-5 h-5" />
      </button>
    </label>
  );
}
