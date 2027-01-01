import type { CSSProperties } from 'react';
import { useTheme } from '../context/ThemeContext';
import { PALETTES } from '../lib/palettes';
import { spreadLook } from '../lib/spreadLook';
import { changeEyeColour } from './eyeColour';
import './palette-swatches.css';

/** The colour themes as round buttons. */
export function PaletteSwatches() {
  const { theme, palette, setPalette } = useTheme();
  return (
    <div className="palette-swatches" role="group" aria-label="Colour theme">
      {PALETTES.map(({ id, name, swatch }) => (
        <button
          key={id}
          type="button"
          aria-pressed={palette === id}
          aria-label={name}
          title={name}
          onClick={(e) => {
            if (id === palette) return;
            spreadLook(e.currentTarget, () => {
              changeEyeColour();
              setPalette(id);
            });
          }}
          style={{ '--accent': swatch[theme][0], '--surface': swatch[theme][1] } as CSSProperties}
        />
      ))}
    </div>
  );
}
