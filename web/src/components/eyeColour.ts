/** Another palette brings another eye colour. The eyes here shut first, so nobody sees it change. */

const COLOURS = ['--color-eye-iris', '--color-eye-lid'];
const eyes = new Set<() => void>();

/** Calls `shut` before the palette changes, until the returned function is called. */
export function onEyeColour(shut: () => void): () => void {
  eyes.add(shut);
  return () => eyes.delete(shut);
}

/** For when someone picks another palette. Call it before the page changes. */
export const changeEyeColour = () => eyes.forEach(shut => shut());

export function holdEyeColour(svg: SVGElement) {
  const now = getComputedStyle(svg);
  const held = COLOURS.map(name => now.getPropertyValue(name));
  COLOURS.forEach((name, i) => svg.style.setProperty(name, held[i]));
}

export const releaseEyeColour = (svg: SVGElement) => COLOURS.forEach(name => svg.style.removeProperty(name));
