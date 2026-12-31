import { useState } from 'react';
import { useTvKeyHandler } from '../../context/TvModeContext';

/** The buttons of a `PlayerNotice` on TV. The remote stays on them until the notice is gone. */
export function TvNoticeButtons({ actions }: { actions: { label: string; onSelect: () => void }[] }) {
  const [idx, setIdx] = useState(0);
  useTvKeyHandler((action, isRepeat) => {
    if (action === 'back' || actions.length === 0) return false;
    if (action === 'left') setIdx((i) => Math.max(0, i - 1));
    if (action === 'right') setIdx((i) => Math.min(actions.length - 1, i + 1));
    if (action === 'select' && !isRepeat) actions[idx]?.onSelect();
    return true;
  });
  return actions.map((act, i) => (
    <button key={act.label} type="button" onClick={act.onSelect} data-focused={i === idx || undefined}>
      {act.label}
    </button>
  ));
}
