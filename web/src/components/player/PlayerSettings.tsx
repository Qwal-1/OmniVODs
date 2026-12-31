import type { ReactNode, RefObject } from 'react';
import { Icon, type IconName } from '../Icon';
import { HeatmapSettings, useHeatmapState } from './ChatActivity';
import { usePlayerLayout } from './playerLayout';

export const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

/** One line of the menu. It opens a list of options or a panel, or acts at once. */
export interface PlayerSetting {
  id: string;
  icon: IconName;
  label: string;
  value: string;
  /** Marks a setting that differs from normal. */
  active?: boolean;
  options?: { key: string; label: string; selected: boolean; onSelect: () => void }[];
  panel?: ReactNode;
  onOpen?: () => void;
  onSelect?: () => void;
}

export function speedSetting(rate: number, options: number[], onSelect: (rate: number) => void): PlayerSetting {
  return {
    id: 'speed',
    icon: 'speed',
    label: 'Playback speed',
    value: `${rate}x`,
    active: rate !== 1,
    options: options.map((option) => ({
      key: String(option),
      label: option === 1 ? '1x (Normal)' : `${option}x`,
      selected: rate === option,
      onSelect: () => onSelect(option),
    })),
  };
}

/** Speed, subtitles, heatmap and the rest behind one button. `open` is 'menu' or the id of a setting. */
export function PlayerSettings({ settings, open, setOpen, menuRef }: {
  settings: PlayerSetting[];
  open: string | null;
  setOpen: (value: string | null) => void;
  menuRef: RefObject<HTMLDivElement | null>;
}) {
  const heatmap = useHeatmapState();
  const [layout, setLayout] = usePlayerLayout();
  const lines: PlayerSetting[] = [
    ...settings,
    ...(heatmap
      ? [{
          id: 'heatmap', icon: 'heatmap', label: 'Heatmap', value: heatmap.visible ? heatmap.filter || 'All messages' : 'Off',
          panel: <HeatmapSettings />,
        } satisfies PlayerSetting]
      : []),
  ];
  const current = lines.find((line) => line.id === open);
  const changed = settings.some((line) => line.active);

  return (
    <div
      ref={menuRef}
      className="player-settings"
      onKeyDown={(e) => {
        if (open === null) return;
        // Typing an emote name or moving a slider must not control the player.
        e.stopPropagation();
        if (e.key === 'Escape') setOpen(current ? 'menu' : null);
      }}
    >
      <button
        type="button"
        onClick={() => setOpen(open === null ? 'menu' : null)}
        aria-expanded={open !== null}
        aria-label="Player settings"
        title="Player settings"
        className="player-button"
      >
        <Icon name="settings" />
        {changed && <span className="player-changed" />}
      </button>
      {open !== null && (
        <section className="player-menu dgg-scroll" aria-label={current?.label ?? 'Player settings'}>
          {current ? (
            <>
              <button type="button" className="player-menu-back" onClick={() => setOpen('menu')}>
                <Icon name="previous" className="w-5 h-5" />
                {current.label}
              </button>
              {current.panel}
              {current.options?.map((option) => (
                <button key={option.key} type="button" aria-pressed={option.selected} onClick={option.onSelect}>
                  <span className="truncate">{option.label}</span>
                  {option.selected && <Icon name="check" className="w-5 h-5 ml-auto" />}
                </button>
              ))}
            </>
          ) : (
            <>
              {lines.map((line) => (
                <button
                  key={line.id}
                  type="button"
                  title={line.label}
                  aria-label={`${line.label} ${line.value}`}
                  onClick={() => {
                    if (line.onSelect) return line.onSelect();
                    line.onOpen?.();
                    setOpen(line.id);
                  }}
                >
                  <Icon name={line.icon} className="w-5 h-5" />
                  <span>{line.label}</span>
                  <b>{line.value}</b>
                </button>
              ))}
              <button
                type="button"
                className="player-layout"
                title="Switch between one pill and a thin row"
                onClick={() => setLayout(layout === 'pill' ? 'row' : 'pill')}
              >
                <Icon name="controls" className="w-5 h-5" />
                <span>Controls</span>
                <b>{layout === 'pill' ? 'One pill' : 'Thin row'}</b>
              </button>
            </>
          )}
        </section>
      )}
    </div>
  );
}
