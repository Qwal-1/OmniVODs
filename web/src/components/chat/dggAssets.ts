import { api, type DggEmote, type DggFlair } from '../../api/client';

export interface DggAssetMaps {
  emotes: Map<string, DggEmote>;
  flairs: Map<string, DggFlair>;
}

let cachedPromise: Promise<DggAssetMaps> | null = null;

export function resetDggAssetsCache(): void {
  cachedPromise = null;
}

export function loadDggAssets(): Promise<DggAssetMaps> {
  if (cachedPromise) return cachedPromise;
  let hadError = false;
  cachedPromise = Promise.all([
    api.getEmotes().catch(() => {
      hadError = true;
      return [] as DggEmote[];
    }),
    api.getFlairs().catch(() => {
      hadError = true;
      return [] as DggFlair[];
    }),
  ]).then(([emotesList, flairsList]) => {
    if (hadError) {
      cachedPromise = null;
    }
    const emotes = new Map<string, DggEmote>();
    for (const e of emotesList) {
      if (e.prefix && e.image?.length) {
        emotes.set(e.prefix, e);
      }
    }
    const flairs = new Map<string, DggFlair>();
    for (const f of flairsList) {
      if (f.name) {
        flairs.set(f.name, f);
      }
    }
    return { emotes, flairs };
  });
  return cachedPromise;
}

export function resolveUserFlairs(
  rawFlairs: string,
  flairsMap: Map<string, DggFlair>
): { icons: DggFlair[]; nickColor: string } {
  if (!rawFlairs) return { icons: [], nickColor: '' };
  const keys = rawFlairs
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const matched: DggFlair[] = [];
  for (const k of keys) {
    const f = flairsMap.get(k);
    if (f) matched.push(f);
  }
  matched.sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99));

  let nickColor = '';
  for (const f of matched) {
    if (f.color && f.color !== '') {
      nickColor = f.color;
      break;
    }
  }
  const hasTierSubFlair = matched.some(
    (f) => f.name !== 'subscriber' && /\bsubscriber\b/i.test(f.label)
  );
  const icons = matched.filter(
    (f) =>
      f.image &&
      f.image.length > 0 &&
      f.image[0].url &&
      !(hasTierSubFlair && f.name === 'subscriber')
  );
  return { icons, nickColor };
}
