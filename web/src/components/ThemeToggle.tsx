import { useCallback, useRef, useState } from 'react';
import { Eye, Moon, Sun } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { useCorners } from '../lib/corners';
import { asksForLessMotion, useEyes } from '../lib/movingEyes';
import { spreadLook } from '../lib/spreadLook';
import { useDismiss } from '../hooks/useDismiss';
import { Menu } from './Appear';
import { squintBrandEye } from './brandEye';
import { Icon } from './Icon';
import { PaletteSwatches } from './PaletteSwatches';
import './square-corners.css';
import './watch/watch.css';

/** Dark or light, the colour theme, whether the eyes move and whether corners are round. The panel stays open, so people can compare. */
export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const { theme, setTheme } = useTheme();
  const [eyes, setEyes] = useEyes();
  const [corners, setCorners] = useCorners();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, rootRef, buttonRef);
  const choose = (button: Element, mode: typeof theme) => {
    if (mode === theme) return;
    spreadLook(button, () => {
      if (mode === 'light') squintBrandEye();
      setTheme(mode);
    });
  };
  const iconSize = compact ? 'w-[21px] h-[21px]' : 'w-5 h-5';

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className={compact ? 'watch-action' : 'inline-flex items-center justify-center h-10 w-10 rounded-lg transition-colors cursor-pointer hover:bg-zinc-200 dark:hover:bg-white/10'}
        title="Theme and colours"
        aria-label="Theme and colours"
      >
        <Icon name="palette" className={iconSize} />
      </button>
      {open && (
        <Menu className="watch-menu theme-menu" role="group" aria-label="Theme and colours">
          <div className="theme-modes">
            {(['dark', 'light'] as const).map((mode) => (
              <button key={mode} type="button" aria-pressed={theme === mode} onClick={(e) => choose(e.currentTarget, mode)}>
                {mode === 'dark' ? <Moon /> : <Sun />}
                {mode === 'dark' ? 'Dark' : 'Light'}
              </button>
            ))}
          </div>
          <PaletteSwatches />
          {/* A device that asks for less motion keeps them still anyway. */}
          {!asksForLessMotion() && (
            <button
              type="button"
              role="switch"
              aria-checked={eyes === 'moving'}
              className="look-switch"
              onClick={() => setEyes(eyes === 'moving' ? 'still' : 'moving')}
            >
              <Eye />
              Moving eyes
            </button>
          )}
          <button
            type="button"
            role="switch"
            aria-checked={corners === 'square'}
            className="look-switch"
            onClick={() => setCorners(corners === 'square' ? 'round' : 'square')}
          >
            <Icon name="noRoundCorners" />
            I hate rounded corners
          </button>
        </Menu>
      )}
    </div>
  );
}
