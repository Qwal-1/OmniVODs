import { Fragment, useRef, useState } from 'react';
import { parseHMS } from '../../lib/format';

const UNITS = [
  { name: 'hours', sec: 3600 },
  { name: 'minutes', sec: 60 },
  { name: 'seconds', sec: 1 },
];

/** A time in number fields for hours, minutes and seconds. */
export function TimeField({ label, sec, showHours, onChange }: {
  label: string;
  sec: number;
  showHours: boolean;
  onChange: (sec: number) => void;
}) {
  // Typed digits wait here until the viewer leaves the group, so a half-typed time never moves the clip.
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const inputs = useRef<Record<number, HTMLInputElement | null>>({});

  const units = showHours ? UNITS : UNITS.slice(1);
  const partOf = (unitSec: number) => (unitSec === 3600 ? Math.floor(sec / 3600) : Math.floor(sec / unitSec) % 60);
  const typedPart = (unitSec: number) => (drafts[unitSec] ? Number(drafts[unitSec]) : partOf(unitSec));
  const typedSec = () => units.reduce((total, unit) => total + unit.sec * typedPart(unit.sec), 0);
  const apply = (next: number) => {
    setDrafts({});
    if (next !== sec) onChange(Math.max(0, next));
  };

  return (
    <div
      role="group"
      aria-label={label}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) apply(typedSec());
      }}
      className="inline-flex items-center gap-1"
    >
      {units.map((unit, i) => (
        <Fragment key={unit.sec}>
          {i > 0 && <span aria-hidden="true" className="text-sm font-semibold text-zinc-400 dark:text-zinc-500">:</span>}
          {/* No min or max: the arrows go past 59 and below 0, which carries over to the next part. */}
          <input
            ref={(el) => {
              inputs.current[unit.sec] = el;
            }}
            type="number"
            inputMode="numeric"
            autoComplete="off"
            aria-label={`${label} ${unit.name}`}
            value={drafts[unit.sec] ?? String(partOf(unit.sec)).padStart(2, '0')}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => {
              const { value } = e.target;
              const { inputType } = e.nativeEvent as InputEvent;
              if (!/^(insertText|insertFrom|insertComposition|delete)/.test(inputType ?? '')) {
                // The browser's arrows, or the Up and Down keys.
                apply(typedSec() + (Number(value) - typedPart(unit.sec)) * unit.sec);
                return;
              }
              const digits = value.replace(/\D/g, '').slice(0, 2);
              setDrafts({ ...drafts, [unit.sec]: digits });
              const next = units[i + 1];
              if (digits.length === 2 && next && inputType === 'insertText') inputs.current[next.sec]?.focus();
            }}
            onPaste={(e) => {
              const pasted = parseHMS(e.clipboardData.getData('text'));
              if (pasted === null) return;
              e.preventDefault();
              apply(pasted);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape' && Object.keys(drafts).length > 0) {
                // Undo the typing. The next Escape closes the window.
                e.preventDefault();
                e.stopPropagation();
                setDrafts({});
              }
            }}
            className="time-part w-13 pointer-coarse:w-11 h-9 pointer-coarse:h-11 max-lg:landscape:w-9 max-lg:landscape:h-9 max-lg:landscape:px-0 pl-2 pr-1 pointer-coarse:px-0 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#0b0c0e] text-center text-sm max-lg:text-base font-semibold tabular-nums text-zinc-900 dark:text-zinc-100"
          />
        </Fragment>
      ))}
    </div>
  );
}
