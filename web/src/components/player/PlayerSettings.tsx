import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Menu } from '../Appear';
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
  /** Stands on the button on the bar instead of the icon. */
  short?: string;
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
    short: `${rate}x`,
    active: rate !== 1,
    options: options.map((option) => ({
      key: String(option),
      label: option === 1 ? '1x (Normal)' : `${option}x`,
      selected: rate === option,
      onSelect: () => onSelect(option),
    })),
  };
}

/** Settings with a button of their own on the bar, where it is wide enough. */
const DIRECT = ['speed', 'subtitles', 'quality', 'audio-only'];
/** On a narrow bar only changed settings have a button, and these come first when there isn't room for all. */
const PRIORITY = ['speed', 'audio-only', 'subtitles', 'quality'];

/**
 * Which of the `wanted` settings fit on the bar. If not even the first does, the total time makes room for it.
 * Buttons that aren't shown are still laid out, so their width can be measured.
 */
function useBarRoom(rootRef: RefObject<HTMLDivElement | null>, wanted: string) {
  const [fit, setFit] = useState({ ids: '', tight: false });
  const totalWidthRef = useRef(0);

  const measure = useCallback(() => {
    const root = rootRef.current;
    const transport = root?.parentElement?.querySelector('.player-transport');
    if (!root || !transport) return;
    const total = transport.querySelector<HTMLElement>('.player-total');
    if (total?.offsetWidth) totalWidthRef.current = total.offsetWidth;
    const hiddenTotal = total && !total.offsetWidth ? totalWidthRef.current : 0;

    const buttons = new Map([...root.querySelectorAll<HTMLElement>('[data-setting]')].map((el) => [el.dataset.setting, el]));
    const end = Math.max(...[...transport.children].map((el) => el.getBoundingClientRect().right));
    let room = root.getBoundingClientRect().left - end - hiddenTotal;
    for (const el of buttons.values()) {
      if (getComputedStyle(el).position !== 'absolute') room += el.offsetWidth + 1;
    }

    const width = (id: string) => (buttons.get(id)?.offsetWidth ?? 0) + 1;
    const ids = wanted ? wanted.split(' ') : [];
    const tight = ids.length > 0 && width(ids[0]) > room && width(ids[0]) <= room + totalWidthRef.current;
    if (tight) room += totalWidthRef.current;
    const fitting = ids.filter((id) => {
      if (width(id) > room) return false;
      room -= width(id);
      return true;
    }).join(' ');
    setFit((now) => (now.ids === fitting && now.tight === tight ? now : { ids: fitting, tight }));
  }, [rootRef, wanted]);

  useLayoutEffect(measure, [measure]);
  useEffect(() => {
    const bar = rootRef.current?.parentElement;
    if (!bar) return;
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    // The time gets longer after the first hour, and 1.25x is wider than 2x.
    bar.querySelectorAll('.player-transport > *, [data-setting]').forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [rootRef, measure]);
  return fit;
}

/**
 * The buttons for settings. `open` is 'menu', the id of a setting opened from the menu,
 * or 'bar:' and the id of one opened from its own button.
 */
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
  const direct = DIRECT.flatMap((id) => lines.filter((line) => line.id === id));
  const fromBar = open?.startsWith('bar:') ?? false;
  const current = lines.find((line) => line.id === open?.replace('bar:', ''));
  // A button stays while its own menu is open, even if the setting is back to normal.
  const wanted = PRIORITY.filter((id) => direct.some((line) => line.id === id && (line.active || open === `bar:${id}`)));
  const room = useBarRoom(menuRef, wanted.join(' '));
  const pinned = room.ids.split(' ');
  const changed = settings.filter((line) => line.active && !pinned.includes(line.id));
  const onlyDirectChanged = changed.every((line) => DIRECT.includes(line.id));

  const use = (line: PlayerSetting, target: string) => {
    if (line.onSelect) return line.onSelect();
    if (open === target) return setOpen(null);
    line.onOpen?.();
    setOpen(target);
  };

  const menu = open !== null && (
    <Menu role="region" className="player-menu dgg-scroll" aria-label={current?.label ?? 'Player settings'}>
      {current ? (
        <>
          {fromBar ? (
            <p className="player-menu-title">{current.label}</p>
          ) : (
            <button type="button" className="player-menu-back" onClick={() => setOpen('menu')}>
              <Icon name="previous" className="w-5 h-5" />
              {current.label}
            </button>
          )}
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
              className={DIRECT.includes(line.id) ? 'player-menu-direct' : undefined}
              onClick={() => use(line, line.id)}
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
    </Menu>
  );

  return (
    <div
      ref={menuRef}
      className="player-settings"
      data-tight={room.tight || undefined}
      onKeyDown={(e) => {
        if (open === null) return;
        // Typing an emote name or moving a slider must not control the player.
        e.stopPropagation();
        if (e.key === 'Escape') setOpen(current && !fromBar ? 'menu' : null);
      }}
    >
      {direct.map((line) => {
        const target = `bar:${line.id}`;
        return (
          <span key={line.id} className="player-direct" data-setting={line.id} data-pinned={pinned.includes(line.id) || undefined}>
            <button
              type="button"
              className="player-button"
              title={line.label}
              aria-label={`${line.label} ${line.value}`}
              aria-expanded={line.onSelect ? undefined : open === target}
              aria-pressed={line.onSelect ? Boolean(line.active) : undefined}
              data-active={line.active || undefined}
              onClick={() => use(line, target)}
            >
              {line.short ? <span className="player-speed">{line.short}</span> : <Icon name={line.icon} />}
            </button>
            {open === target && menu}
          </span>
        );
      })}
      <span>
        <button
          type="button"
          onClick={() => setOpen(open === null || fromBar ? 'menu' : null)}
          aria-expanded={open !== null && !fromBar}
          aria-label="Player settings"
          title="Player settings"
          className="player-button"
        >
          <Icon name="settings" />
          {changed.length > 0 && <span className={`player-changed ${onlyDirectChanged ? 'player-changed-direct' : ''}`} />}
        </button>
        {!fromBar && menu}
      </span>
    </div>
  );
}
