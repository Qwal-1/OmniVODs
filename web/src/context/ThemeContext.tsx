import { DEFAULT_PALETTE, PALETTES, toPalette, type Palette } from '../lib/palettes';
import { createContext, useCallback, useContext, useLayoutEffect, useState, type ReactNode } from 'react';

export type Theme = 'dark' | 'light';

const LS_THEME_KEY = 'omnivods:theme';
const LS_PALETTE_KEY = 'omnivods:palette';

function readInitialTheme(): Theme {
  try {
    const saved = window.localStorage.getItem(LS_THEME_KEY);
    if (saved === 'light' || saved === 'dark') {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return 'dark';
}

function readInitialPalette(): Palette {
  try {
    return toPalette(window.localStorage.getItem(LS_PALETTE_KEY));
  } catch {
    return DEFAULT_PALETTE;
  }
}

function applyThemeToDOM(theme: Theme, palette: Palette) {
  const root = document.documentElement;
  root.classList.toggle('dark', theme === 'dark');
  root.style.colorScheme = theme;
  root.dataset.palette = palette;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', PALETTES.find(({ id }) => id === palette)!.bar[theme]);
  }
}

interface ThemeContextValue {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
  palette: Palette;
  setPalette: (palette: Palette) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(readInitialTheme);
  const [palette, setPalette] = useState<Palette>(readInitialPalette);

  // Before the browser paints, so the page never shows half of a new look.
  useLayoutEffect(() => {
    applyThemeToDOM(theme, palette);
    try {
      window.localStorage.setItem(LS_THEME_KEY, theme);
      window.localStorage.setItem(LS_PALETTE_KEY, palette);
    } catch {
      // ignore
    }
  }, [theme, palette]);

  const setTheme = useCallback((next: Theme) => {
    setThemeState(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  return (
    <ThemeContext.Provider value={{ theme, setTheme, toggleTheme, palette, setPalette }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used inside ThemeProvider');
  }
  return ctx;
}
