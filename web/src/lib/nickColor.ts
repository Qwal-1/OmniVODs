/** Dark enough for 4.5:1 on the chat of every light theme, also in a highlighted message. */
const MAX_LUMINANCE = 0.07;
const darkened = new Map<string, string>();

const toLinear = (value: number) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
const fromLinear = (value: number) => (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055);

/** The same colour for light themes. Only one that is too light gets darker, and it keeps its hue. */
export function nickColorOnLight(color: string): string {
  let result = darkened.get(color);
  if (result) return result;
  result = color;
  const hex = /^#([\da-f]{3}|[\da-f]{6})$/i.exec(color.trim())?.[1];
  if (hex) {
    const full = hex.length === 3 ? hex.replace(/./g, '$&$&') : hex;
    const rgb = [0, 2, 4].map((at) => toLinear(parseInt(full.slice(at, at + 2), 16) / 255));
    const luminance = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
    if (luminance > MAX_LUMINANCE) {
      const channels = rgb.map((value) => Math.floor(fromLinear((value * MAX_LUMINANCE) / luminance) * 255));
      result = `#${channels.map((value) => value.toString(16).padStart(2, '0')).join('')}`;
    }
  }
  darkened.set(color, result);
  return result;
}
