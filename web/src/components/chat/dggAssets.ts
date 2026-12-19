import { api, type DggEmote, type DggFlair } from '../../api/client';

export interface DggAssetMaps {
  emotes: Map<string, DggEmote>;
  flairs: Map<string, DggFlair>;
}

const EMOTES_CSS_ID = 'dgg-emotes-css';
const EMOTES_CSS_URL = 'https://r2cdn.destiny.gg/emotes/emotes.css';

let cachedPromise: Promise<DggAssetMaps> | null = null;
let assetCacheBustVersion = 0;

export function ensureEmotesStylesheet(): void {
  if (typeof document === 'undefined') return;
  if (document.getElementById(EMOTES_CSS_ID)) return;
  const link = document.createElement('link');
  link.id = EMOTES_CSS_ID;
  link.rel = 'stylesheet';
  link.href = EMOTES_CSS_URL;
  document.head.appendChild(link);
}

export function resetDggAssetsCache(): void {
  cachedPromise = null;
  assetCacheBustVersion = Date.now();
}

export function loadDggAssets(): Promise<DggAssetMaps> {
  ensureEmotesStylesheet();
  if (cachedPromise) return cachedPromise;
  const bust = assetCacheBustVersion || undefined;
  let hadError = false;
  cachedPromise = Promise.all([
    api.getEmotes(bust ? { bust } : undefined).catch(() => {
      hadError = true;
      return [] as DggEmote[];
    }),
    api.getFlairs(bust ? { bust } : undefined).catch(() => {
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

type ResolvedFlairs = { icons: DggFlair[]; nickColor: string };
const EMPTY_FLAIRS: ResolvedFlairs = { icons: [], nickColor: '' };
type FlairVariants = { all: ResolvedFlairs; dgg: ResolvedFlairs };
const resolvedFlairsCache = new WeakMap<Map<string, DggFlair>, Map<string, FlairVariants>>();

export function resolveUserFlairs(
  rawFlairs: string,
  flairsMap: Map<string, DggFlair>,
  hideDggBadges = true
): ResolvedFlairs {
  if (!rawFlairs) return EMPTY_FLAIRS;
  let byRaw = resolvedFlairsCache.get(flairsMap);
  if (!byRaw) {
    byRaw = new Map<string, FlairVariants>();
    resolvedFlairsCache.set(flairsMap, byRaw);
  }
  const cached = byRaw.get(rawFlairs);
  const variant = hideDggBadges ? 'dgg' : 'all';
  if (cached) return cached[variant];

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
  const result = {
    all: { icons, nickColor },
    dgg: { icons: icons.filter((f) => !f.hidden), nickColor },
  };
  byRaw.set(rawFlairs, result);
  return result[variant];
}
