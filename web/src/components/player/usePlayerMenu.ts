import { useEffect, useRef, useState } from 'react';

export function usePlayerMenu<T extends string>() {
  const [openMenu, setOpenMenu] = useState<T | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openMenu) return;
    // Capture clicks before the player controls stop propagation.
    function dismiss(event: MouseEvent) {
      if (!menuRef.current?.contains(event.target as Node)) setOpenMenu(null);
    }
    document.addEventListener('click', dismiss, true);
    return () => document.removeEventListener('click', dismiss, true);
  }, [openMenu]);

  return { openMenu, setOpenMenu, menuRef };
}
