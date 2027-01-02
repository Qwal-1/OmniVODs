import { useEffect, useRef } from 'react';
import { usePlayerLayout } from '../components/player/playerLayout';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useTvMode } from '../context/TvModeContext';
import { useCorners } from '../lib/corners';
import { useEyes } from '../lib/movingEyes';
import { DEFAULT_PALETTE, PALETTES } from '../lib/palettes';

const SAVE_DELAY_MS = 500;

/** Fields that belong together and are saved together. */
interface Choice<T> {
  /** Remembers in this browser which fields the account doesn't have yet. */
  unsavedKey: string;
  defaults: T;
  allowed: { [K in keyof T]: readonly string[] };
}

const LOOK: Choice<{ theme: 'dark' | 'light'; palette: (typeof PALETTES)[number]['id'] }> = {
  unsavedKey: 'omnivods:look-unsaved',
  defaults: { theme: 'dark', palette: DEFAULT_PALETTE },
  allowed: { theme: ['dark', 'light'], palette: PALETTES.map(({ id }) => id) },
};
const CONTROLS: Choice<{ playerControls: 'pill' | 'row' }> = {
  unsavedKey: 'omnivods:controls-unsaved',
  defaults: { playerControls: 'row' },
  allowed: { playerControls: ['pill', 'row'] },
};
const EYES: Choice<{ eyes: 'moving' | 'still' }> = {
  unsavedKey: 'omnivods:eyes-unsaved',
  defaults: { eyes: 'moving' },
  allowed: { eyes: ['moving', 'still'] },
};
const CORNERS: Choice<{ corners: 'round' | 'square' }> = {
  unsavedKey: 'omnivods:corners-unsaved',
  defaults: { corners: 'round' },
  allowed: { corners: ['round', 'square'] },
};

function readUnsaved(key: string, userId: string): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
    return saved?.userId === userId && Array.isArray(saved.fields) ? saved.fields : [];
  } catch {
    return [];
  }
}

function writeUnsaved(key: string, value: { userId: string; fields: string[] } | null) {
  try {
    if (value) localStorage.setItem(key, JSON.stringify(value));
    else localStorage.removeItem(key);
  } catch {
    // Without storage the choice counts until the page closes.
  }
}

/**
 * Keeps a choice of this browser and of the account the same. The account wins when it arrives, except over what the
 * viewer changed meanwhile or what an earlier visit could not save. An account without a choice gets the one made here.
 */
function useAccountChoice<T extends object>(choice: Choice<T>, value: T, apply: (value: T) => void) {
  const { user, loading, updatePreferences } = useAuth();
  const { isTvMode } = useTvMode();
  const userId = user?.id ?? null;
  const fields = Object.keys(choice.defaults) as (keyof T & string)[];
  const differing = (a: T, b: T) => fields.filter((field) => a[field] !== b[field]);

  const latest = useRef({ userId, value });
  latest.current = { userId, value };
  /** The last value that is not a new change by the viewer. */
  const settled = useRef(value);
  const arrivedFor = useRef<string | null>(null);
  const timer = useRef(0);
  const lastSave = useRef<Promise<void>>(Promise.resolve());

  const save = async (forUser: string) => {
    await lastSave.current;
    if (latest.current.userId !== forUser) return;
    const sent = latest.current.value;
    lastSave.current = updatePreferences(sent).then((saved) => {
      const now = latest.current;
      if (saved && now.userId === forUser && differing(sent, now.value).length === 0) writeUnsaved(choice.unsavedKey, null);
    });
  };

  useEffect(() => {
    // Android TV has one look and no picker.
    if (isTvMode) return;
    const changed: string[] = differing(settled.current, value);
    if (!userId) {
      arrivedFor.current = null;
      if (loading) return;
      if (changed.length > 0) writeUnsaved(choice.unsavedKey, null);
      settled.current = value;
      return;
    }

    let next = value;
    if (arrivedFor.current !== userId) {
      arrivedFor.current = userId;
      const account = (user?.preferences ?? {}) as Record<string, unknown>;
      changed.push(...readUnsaved(choice.unsavedKey, userId));
      // Every browser stores the defaults, so only another value shows that someone chose it.
      if (fields.every((field) => account[field] === undefined)) changed.push(...differing(choice.defaults, value));
      next = { ...value };
      for (const field of fields) {
        const saved = account[field];
        if (!changed.includes(field) && choice.allowed[field].includes(saved as string)) next[field] = saved as T[typeof field];
      }
      if (differing(value, next).length > 0) apply(next);
    }
    settled.current = next;
    if (changed.length === 0) return;
    writeUnsaved(choice.unsavedKey, { userId, fields: [...new Set([...readUnsaved(choice.unsavedKey, userId), ...changed])] });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save(userId), SAVE_DELAY_MS);
    // Only a new account or a new value matters here, not a new render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isTvMode, loading, userId, ...fields.map((field) => value[field])]);
}

/** Saves dark or light, the colour theme, the style of the player's controls, whether the eyes move and whether corners are round to the account as well. */
export function useAccountLook() {
  const { theme, palette, setTheme, setPalette } = useTheme();
  const [playerControls, setPlayerControls] = usePlayerLayout();
  const [eyes, setEyes] = useEyes();
  const [corners, setCorners] = useCorners();
  useAccountChoice(LOOK, { theme, palette }, (look) => {
    const root = document.documentElement;
    root.classList.add('look-arrives');
    window.setTimeout(() => root.classList.remove('look-arrives'), 100);
    setTheme(look.theme);
    setPalette(look.palette);
  });
  useAccountChoice(CONTROLS, { playerControls }, (next) => setPlayerControls(next.playerControls));
  useAccountChoice(EYES, { eyes }, (next) => setEyes(next.eyes));
  useAccountChoice(CORNERS, { corners }, (next) => setCorners(next.corners));
}
