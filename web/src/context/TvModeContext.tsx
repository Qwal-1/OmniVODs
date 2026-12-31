import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { focusFirstInScope, moveTvFocus, type TvDirection } from '../lib/tvSpatialNav';

export type TvKeyAction =
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'select'
  | 'long_select'
  | 'back'
  | 'play_pause'
  | 'play'
  | 'pause'
  | 'rewind'
  | 'fast_forward'
  | 'menu';

export interface TvUpdateInfo {
  available: boolean;
  currentVersion?: string;
  latestVersion?: string;
  downloadUrl?: string;
  notes?: string;
  error?: string;
}

export interface NativeTvBridge {
  setTextInputActive?: (active: boolean) => void;
  setKeepScreenOn?: (on: boolean) => void;
  exitApp?: () => void;
  flushCookies?: () => void;
  getAppVersion?: () => string;
  checkForUpdate?: () => void;
  installUpdate?: (downloadUrl: string) => void;
}

declare global {
  interface Window {
    OmniVodsTV?: NativeTvBridge;
    __omnivodsTvKey?: (action: TvKeyAction, isRepeat?: boolean) => boolean;
    __omnivodsTvUpdate?: (info: TvUpdateInfo) => void;
    __omnivodsTvUpdateProgress?: (pct: number) => void;
    __omnivodsTvUpdateError?: (message: string) => void;
  }
}

type TvKeyListener = (action: TvKeyAction, isRepeat: boolean) => boolean | void;

interface TvModeContextValue {
  isTvMode: boolean;
  hasNativeBridge: boolean;
  registerKeyHandler: (listener: TvKeyListener) => () => void;
  pushFocusScope: (el: HTMLElement) => () => void;
  focusCurrentScope: () => void;
  setKeepScreenOn: (on: boolean) => void;
  flushCookies: () => void;
}

const TV_SESSION_KEY = 'omnivods:tv-mode';

function detectInitialTvMode(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.OmniVodsTV) return true;
  if (/OmniVODsTV/i.test(navigator.userAgent)) return true;
  try {
    const params = new URLSearchParams(window.location.search);
    const tvParam = params.get('tv');
    if (tvParam === '1' || tvParam === 'true') {
      sessionStorage.setItem(TV_SESSION_KEY, '1');
      return true;
    }
    if (tvParam === '0' || tvParam === 'false') {
      sessionStorage.removeItem(TV_SESSION_KEY);
      return false;
    }
    return sessionStorage.getItem(TV_SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

const TvModeContext = createContext<TvModeContextValue>({
  isTvMode: false,
  hasNativeBridge: false,
  registerKeyHandler: () => () => undefined,
  pushFocusScope: () => () => undefined,
  focusCurrentScope: () => undefined,
  setKeepScreenOn: () => undefined,
  flushCookies: () => undefined,
});

export function TvModeProvider({ children }: { children: ReactNode }) {
  const [isTvMode] = useState<boolean>(detectInitialTvMode);
  const hasNativeBridge = typeof window !== 'undefined' && Boolean(window.OmniVodsTV);
  const listenersRef = useRef<TvKeyListener[]>([]);
  const scopesRef = useRef<HTMLElement[]>([]);

  useEffect(() => {
    if (!isTvMode) return;
    // The TV design is always dark.
    document.documentElement.classList.add('tv-mode', 'dark');
    return () => {
      document.documentElement.classList.remove('tv-mode');
    };
  }, [isTvMode]);

  // Keep native Android TV IME state in sync when focusing text inputs.
  useEffect(() => {
    if (!isTvMode || !window.OmniVodsTV?.setTextInputActive) return;
    const isTextInput = (el: EventTarget | null) => {
      if (!(el instanceof HTMLElement)) return false;
      const tag = el.tagName;
      if (tag === 'TEXTAREA' || el.isContentEditable) return true;
      if (tag === 'INPUT') {
        const type = (el as HTMLInputElement).type;
        return !['button', 'submit', 'checkbox', 'radio', 'range'].includes(type);
      }
      return false;
    };
    const onFocusIn = (e: FocusEvent) => {
      window.OmniVodsTV?.setTextInputActive?.(isTextInput(e.target));
    };
    const onFocusOut = () => {
      window.setTimeout(() => {
        window.OmniVodsTV?.setTextInputActive?.(isTextInput(document.activeElement));
      }, 0);
    };
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      window.OmniVodsTV?.setTextInputActive?.(false);
    };
  }, [isTvMode]);

  const activeScope = useCallback((): HTMLElement | null => {
    const scopes = scopesRef.current;
    for (let i = scopes.length - 1; i >= 0; i--) {
      if (scopes[i]?.isConnected) return scopes[i];
    }
    return null;
  }, []);

  const dispatchTvKey = useCallback(
    (action: TvKeyAction, isRepeat = false): boolean => {
      // Latest-registered handler wins (e.g. open modal -> WatchPage -> HomePage).
      for (let i = listenersRef.current.length - 1; i >= 0; i--) {
        const handled = listenersRef.current[i](action, isRepeat);
        if (handled === true) return true;
      }

      if (action === 'up' || action === 'down' || action === 'left' || action === 'right') {
        return moveTvFocus(action as TvDirection, activeScope());
      }

      if (action === 'select') {
        const el = document.activeElement as HTMLElement | null;
        if (el && el !== document.body) {
          el.click();
          return true;
        }
        return focusFirstInScope(activeScope());
      }

      if (action === 'back') {
        if (window.location.pathname !== '/') {
          window.history.back();
          return true;
        }
        window.OmniVodsTV?.exitApp?.();
        return true;
      }

      return false;
    },
    [activeScope]
  );

  // Expose native Android TV key hook + desktop browser keyboard emulation when testing ?tv=1.
  useEffect(() => {
    if (!isTvMode) return;
    window.__omnivodsTvKey = dispatchTvKey;

    const onKeyDown = (e: KeyboardEvent) => {
      // When inside real Android TV WebView, MainActivity intercepts remote keys and calls __omnivodsTvKey.
      if (window.OmniVodsTV) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const target = e.target as HTMLElement | null;
      const isTextField =
        target &&
        (target.tagName === 'TEXTAREA' ||
          target.isContentEditable ||
          (target.tagName === 'INPUT' &&
            !['button', 'submit', 'checkbox', 'radio'].includes((target as HTMLInputElement).type)));

      if (isTextField) {
        if (e.key === 'Escape') {
          e.preventDefault();
          target.blur();
          dispatchTvKey('back', false);
        }
        return;
      }

      let action: TvKeyAction | null = null;
      switch (e.key) {
        case 'ArrowUp': action = 'up'; break;
        case 'ArrowDown': action = 'down'; break;
        case 'ArrowLeft': action = 'left'; break;
        case 'ArrowRight': action = 'right'; break;
        case 'Enter': action = 'select'; break;
        case 'Escape':
        case 'Backspace': action = 'back'; break;
        case ' ': action = 'play_pause'; break;
        case 'm':
        case 'M': action = 'menu'; break;
      }
      if (!action) return;
      e.preventDefault();
      e.stopPropagation();
      dispatchTvKey(action, e.repeat);
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      delete window.__omnivodsTvKey;
    };
  }, [isTvMode, dispatchTvKey]);

  const registerKeyHandler = useCallback((listener: TvKeyListener) => {
    listenersRef.current.push(listener);
    return () => {
      listenersRef.current = listenersRef.current.filter((l) => l !== listener);
    };
  }, []);

  const pushFocusScope = useCallback((el: HTMLElement) => {
    scopesRef.current.push(el);
    return () => {
      scopesRef.current = scopesRef.current.filter((s) => s !== el);
    };
  }, []);

  const focusCurrentScope = useCallback(() => {
    focusFirstInScope(activeScope());
  }, [activeScope]);

  const setKeepScreenOn = useCallback((on: boolean) => {
    window.OmniVodsTV?.setKeepScreenOn?.(on);
  }, []);

  const flushCookies = useCallback(() => {
    window.OmniVodsTV?.flushCookies?.();
  }, []);

  const value = useMemo<TvModeContextValue>(
    () => ({
      isTvMode,
      hasNativeBridge,
      registerKeyHandler,
      pushFocusScope,
      focusCurrentScope,
      setKeepScreenOn,
      flushCookies,
    }),
    [isTvMode, hasNativeBridge, registerKeyHandler, pushFocusScope, focusCurrentScope, setKeepScreenOn, flushCookies]
  );

  return <TvModeContext.Provider value={value}>{children}</TvModeContext.Provider>;
}

export function useTvMode() {
  return useContext(TvModeContext);
}

export function useTvKeyHandler(listener: TvKeyListener, enabled = true) {
  const { isTvMode, registerKeyHandler } = useTvMode();
  const listenerRef = useRef(listener);
  listenerRef.current = listener;

  useEffect(() => {
    if (!isTvMode || !enabled) return;
    return registerKeyHandler((action, isRepeat) => listenerRef.current(action, isRepeat));
  }, [isTvMode, enabled, registerKeyHandler]);
}
