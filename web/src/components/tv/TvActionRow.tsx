import type { ReactNode } from 'react';
import { tvFocus } from './tvStyles';

export interface TvAction {
  id: string;
  label: string;
  sublabel?: string;
  /** Text that is always in the button, beside the icon. */
  pillLabel?: string;
  icon: ReactNode;
  active?: boolean;
  onSelect: () => void;
}

/** The buttons of the TV control bars. The one the remote is on shows its name above. */
export function TvActionRow({ actions, focusedIdx, children }: {
  actions: TvAction[];
  /** -1 while the remote is somewhere else. */
  focusedIdx: number;
  /** On the right, behind the buttons. */
  children?: ReactNode;
}) {
  return (
    <div className="tv-pill">
      {actions.map((act, idx) => {
        const focused = idx === focusedIdx;
        const name = act.sublabel ? `${act.label} · ${act.sublabel}` : act.label;
        const place = idx === 0 ? 'left-0' : idx > actions.length / 2 ? 'right-0' : 'left-1/2 -translate-x-1/2';
        return (
          <div key={act.id} className="relative shrink-0">
            {focused && <div className={`tv-button-name ${place}`}>{name}</div>}
            <button
              type="button"
              aria-label={name}
              onClick={act.onSelect}
              className={`h-12 rounded-full inline-flex items-center justify-center gap-2 cursor-pointer ${
                act.pillLabel ? 'px-5' : 'w-14'
              } ${focused ? tvFocus : act.active ? 'text-go' : 'text-white'}`}
            >
              {act.icon}
              {act.pillLabel && <span className="font-semibold whitespace-nowrap">{act.pillLabel}</span>}
            </button>
          </div>
        );
      })}
      {children}
    </div>
  );
}
