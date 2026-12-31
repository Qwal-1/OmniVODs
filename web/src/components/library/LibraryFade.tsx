import { useState } from 'react';
import './library-fade.css';

const FADES = [
  { id: 'soft-dusk', name: 'Soft dusk' },
  { id: 'lilac-dusk', name: 'Lilac dusk' },
  { id: 'lilac-candy', name: 'Lilac candy' },
  { id: 'soft-candy', name: 'Soft candy' },
  { id: 'lilac', name: 'Lilac' },
];
const KEY = 'omnivods:fade-preview';

function savedFade() {
  try {
    const saved = localStorage.getItem(KEY);
    return FADES.some((fade) => fade.id === saved) ? saved! : FADES[0].id;
  } catch {
    return FADES[0].id;
  }
}

export function useLibraryFade() {
  const [fade, setFade] = useState(savedFade);
  const pickFade = (id: string) => {
    setFade(id);
    try {
      localStorage.setItem(KEY, id);
    } catch {
      // Private windows can refuse storage. The choice then lasts until the page reloads.
    }
  };
  return { fade, pickFade };
}

/* Only for choosing a background. Remove it, and the fades that lose, once one is picked. */
export function FadePicker({ fade, pickFade }: ReturnType<typeof useLibraryFade>) {
  return (
    <div
      role="group"
      aria-label="Background"
      className="fade-picker night fixed bottom-4 left-1/2 z-30 flex -translate-x-1/2 gap-0.5 rounded-full bg-pane/90 p-1 text-[13px] text-zinc-100 shadow-xl"
    >
      {FADES.map(({ id, name }) => (
        <button
          key={name}
          type="button"
          aria-pressed={fade === id}
          onClick={() => pickFade(id)}
          className={`h-9 cursor-pointer whitespace-nowrap rounded-full px-3.5 max-sm:px-2 ${fade === id ? 'bg-go font-semibold text-on-go' : 'hover:bg-white/10'}`}
        >
          {name}
        </button>
      ))}
    </div>
  );
}
