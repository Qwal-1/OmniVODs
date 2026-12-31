import { useEffect, useRef, type ReactNode } from 'react';
import { tvFocus, tvRest } from './tvStyles';

/** A list that opens over the right side of the picture. */
export function TvDrawer({ icon, title, hint, children }: {
  icon: ReactNode;
  title: string;
  hint: string;
  children: ReactNode;
}) {
  return (
    <div className="fixed inset-y-4 right-4 z-50 w-[460px] max-w-[92vw] rounded-3xl bg-menu text-zinc-100 shadow-2xl flex flex-col p-5">
      <div className="flex items-center justify-between gap-3 mb-3 px-2">
        <div className="flex items-center gap-2.5">
          <span className="text-go">{icon}</span>
          <h2 className="text-xl font-bold">{title}</h2>
        </div>
        <span className="text-xs text-zinc-400">{hint}</span>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto space-y-2 px-1.5 py-1.5">{children}</div>
    </div>
  );
}

export interface TvSettingRow {
  id: string;
  label: string;
  value: string;
  hint?: string;
  onLeft: () => void;
  onRight: () => void;
  onSelect: () => void;
}

export function TvSettingRows({ rows, focusedIdx }: { rows: TvSettingRow[]; focusedIdx: number }) {
  const focusedRef = useRef<HTMLDivElement | null>(null);
  // At once: with smooth scrolling the list trails behind a held key.
  useEffect(() => {
    focusedRef.current?.scrollIntoView({ block: 'nearest' });
  }, [focusedIdx]);

  return rows.map((row, idx) => {
    const focused = idx === focusedIdx;
    return (
      <div
        key={row.id}
        ref={focused ? focusedRef : undefined}
        onClick={row.onSelect}
        className={`flex items-center justify-between gap-3 px-4 py-3 rounded-2xl cursor-pointer ${
          focused ? tvFocus : row.id === 'reset' ? 'bg-red-400/15 text-red-200' : tvRest
        }`}
      >
        <div className="min-w-0">
          <div className="font-semibold">{row.label}</div>
          {row.hint && <div className={`text-xs ${focused ? 'opacity-80' : 'text-zinc-400'}`}>{row.hint}</div>}
        </div>
        <span className={`tabular-nums font-semibold px-3 py-1 rounded-full shrink-0 ${focused ? 'bg-black/15' : 'bg-black/25 text-sky-200'}`}>
          {row.value}
        </span>
      </div>
    );
  });
}
