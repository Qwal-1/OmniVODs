import { useState } from 'react';
import { formatHMS, parseHMS } from '../../lib/format';

/** A time that can be typed. Up and Down change it by one second. */
export function TimeField({ label, sec, onChange }: { label: string; sec: number; onChange: (sec: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const apply = () => {
    const typed = draft === null ? null : parseHMS(draft);
    setDraft(null);
    if (typed !== null && typed !== sec) onChange(typed);
  };
  return (
    <label className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
      {label}
      <input
        type="text"
        value={draft ?? formatHMS(sec)}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={apply}
        onKeyDown={(e) => {
          if (e.key === 'Enter') apply();
          const step = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
          if (step) {
            e.preventDefault();
            setDraft(null);
            onChange(Math.max(0, ((draft === null ? null : parseHMS(draft)) ?? sec) + step));
          }
          if (e.key === 'Escape' && draft !== null) {
            // Undo the typing. The next Escape closes the window.
            e.preventDefault();
            e.stopPropagation();
            setDraft(null);
          }
        }}
        className="w-24 h-9 px-2 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#0b0c0e] text-center text-sm max-lg:text-base font-semibold tabular-nums text-zinc-900 dark:text-zinc-100"
      />
    </label>
  );
}
