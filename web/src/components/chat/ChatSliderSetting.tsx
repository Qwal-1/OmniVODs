import { useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';

interface ChatSliderSettingProps {
  label: string;
  value: number;
  defaultValue: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  /** Hides the rest of the settings while this is dragged, so that the chat behind them shows the change. */
  showsChat?: boolean;
  onChange: (value: number) => void;
}

/** A slider in the chat settings, with a button that goes back to the default. */
export function ChatSliderSetting({ label, value, defaultValue, min, max, step, unit = '', showsChat = false, onChange }: ChatSliderSettingProps) {
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (!dragging) return;
    const stop = () => setDragging(false);
    const ends = ['pointerup', 'pointercancel', 'blur'];
    ends.forEach((type) => window.addEventListener(type, stop));
    return () => ends.forEach((type) => window.removeEventListener(type, stop));
  }, [dragging]);

  return (
    <div data-dragging={dragging || undefined}>
      <div className="flex items-center justify-between">
        <span className="text-zinc-700 dark:text-zinc-200">{label}</span>
        <span className="font-mono text-[11px] text-sky-600 dark:text-sky-300">{value}{unit}</span>
      </div>
      <div className="flex items-center gap-1.5">
        <input
          type="range"
          aria-label={label}
          aria-valuetext={`${value}${unit}`}
          min={min}
          max={max}
          step={step}
          value={value}
          onPointerDown={(e) => setDragging(showsChat && e.button === 0)}
          onChange={(e) => onChange(Number(e.target.value))}
          className="flex-1 min-w-0 accent-sky-500 cursor-pointer"
        />
        <button
          type="button"
          data-plain
          disabled={value === defaultValue}
          onClick={() => onChange(defaultValue)}
          aria-label={`Reset ${label.toLowerCase()}`}
          title={`Reset to ${defaultValue}${unit}`}
          className="shrink-0 inline-flex items-center p-1 rounded text-zinc-600 dark:text-zinc-300 cursor-pointer disabled:opacity-30 disabled:pointer-events-none"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
