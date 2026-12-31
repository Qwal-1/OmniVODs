/**
 * The colour themes. Their colours are in palettes.css. The page needs `bar` (the browser's own bar) before
 * that file has loaded, so index.html repeats it. `swatch` is the highlight on the surface it stands on.
 */
export const PALETTES = [
  { id: 'blue-violet', name: 'Blue-violet', bar: { dark: '#103457', light: '#b9e2f9' }, swatch: { dark: ['#aebcff', '#273c6b'], light: ['#3f4fc0', '#cfd2fa'] } },
  { id: 'sky', name: 'Sky', bar: { dark: '#113a5e', light: '#bfe4f8' }, swatch: { dark: ['#8ccbff', '#1d4469'], light: ['#0b62ad', '#d3dcf9'] } },
  { id: 'peach', name: 'Peach', bar: { dark: '#11395a', light: '#bfe4f8' }, swatch: { dark: ['#ffbe9f', '#22405f'], light: ['#a8431f', '#ecdfee'] } },
  { id: 'lilac', name: 'Lilac', bar: { dark: '#103457', light: '#b9e2f9' }, swatch: { dark: ['#c7adff', '#2c2a62'], light: ['#5a2fc2', '#cdbff6'] } },
  { id: 'mint', name: 'Mint', bar: { dark: '#0f3a58', light: '#b9e2f9' }, swatch: { dark: ['#8fe3c4', '#1f5257'], light: ['#0d6b52', '#c9f0e2'] } },
  { id: 'rose', name: 'Rose', bar: { dark: '#1a3558', light: '#c4def8' }, swatch: { dark: ['#ffadc6', '#46345f'], light: ['#b02c5d', '#f0d3ec'] } },
] as const;

export type Palette = (typeof PALETTES)[number]['id'];

export const DEFAULT_PALETTE: Palette = 'blue-violet';

export function toPalette(value: string | null): Palette {
  return PALETTES.find((palette) => palette.id === value)?.id ?? DEFAULT_PALETTE;
}
