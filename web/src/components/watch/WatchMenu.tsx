import { useEffect, useRef, useState } from 'react';
import type { VODDetail } from '../../api/client';
import { useTheme } from '../../context/ThemeContext';
import { Icon, type IconName } from '../Icon';

const REPO_URL = (import.meta.env.VITE_APP_REPO_URL || 'https://github.com/Qwal-1/OmniVODs').replace(/\/+$/, '');
const LWOD_ARCHIVE = 'https://drive.google.com/drive/folders/1aRv251i5bZIk223SDssmdvksKvrEYHdK';

interface MenuLink {
  icon: IconName;
  label: string;
  title?: string;
  href: string;
}

function platformLinks(vod: VODDetail, useKickPlayer: boolean, kickUUID: string, currentTimeSec: number): MenuLink[] {
  const id = encodeURIComponent(vod.externalId);
  const kickChannel = `https://kick.com/${encodeURIComponent(vod.linkedKick?.slug || 'destiny')}`;
  const sec = Math.floor(currentTimeSec);
  const link = (label: string, href: string): MenuLink => ({ icon: 'external', label, href });
  if (vod.isLive) {
    return [
      link('Watch live on destiny.gg', 'https://www.destiny.gg/bigscreen'),
      ...(vod.source === 'youtube' ? [link('Watch live on YouTube', `https://youtu.be/${id}`)] : []),
      link('Watch live on Kick', kickChannel),
    ];
  }
  if (vod.source === 'twitch') return [link('Open on Twitch', `https://www.twitch.tv/videos/${id}?t=${sec}s`)];
  if (vod.source === 'rumble') return [link('Open on Rumble', `https://rumble.com/${id}`)];
  if (useKickPlayer) {
    return kickUUID && !kickUUID.startsWith('hls-')
      ? [link('Open on Kick', `${kickChannel}/videos/${encodeURIComponent(kickUUID)}`)]
      : [];
  }
  return vod.source === 'youtube' ? [link('Open on YouTube', `https://youtu.be/${id}?t=${sec}`)] : [];
}

/** The buttons of the watch page that are seldom needed. */
export function WatchMenu({ vod, isCustomVod, useKickPlayer, kickUUID, currentTimeSec, chatSide, toggleChatSide }: {
  vod: VODDetail;
  isCustomVod: boolean;
  useKickPlayer: boolean;
  kickUUID: string;
  currentTimeSec: number;
  chatSide: 'left' | 'right';
  toggleChatSide: () => void;
}) {
  const { theme, toggleTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) close();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      close();
      buttonRef.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    // A click into an embedded player only shows as lost focus.
    window.addEventListener('blur', close);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('blur', close);
    };
  }, [open]);

  const links: MenuLink[] = [
    ...(isCustomVod
      ? []
      : [{
          icon: 'sheet' as const,
          label: 'LWOD sheet',
          title: vod.sheetUrl ? 'Open this VOD section in the LWOD Google Sheet' : 'Open the LWOD Google Drive archive',
          href: vod.sheetUrl || LWOD_ARCHIVE,
        }]),
    ...platformLinks(vod, useKickPlayer, kickUUID, currentTimeSec),
  ];
  const act = (action: () => void) => () => {
    setOpen(false);
    action();
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        className="watch-action"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label="More"
        title="More"
      >
        <Icon name="more" />
      </button>
      {open && (
        <div className="watch-menu">
          {links.map((link) => (
            <a key={link.href} href={link.href} target="_blank" rel="noreferrer" title={link.title} onClick={() => setOpen(false)}>
              <Icon name={link.icon} />
              {link.label}
            </a>
          ))}
          <button type="button" className="max-lg:portrait:hidden" onClick={act(toggleChatSide)}>
            <Icon name="otherSide" className={`w-6 h-6 ${chatSide === 'left' ? 'rotate-180' : ''}`} />
            {chatSide === 'left' ? 'Move chat to right side' : 'Move chat to left side'}
          </button>
          <button type="button" onClick={act(toggleTheme)}>
            <Icon name="sun" />
            {theme === 'dark' ? 'Light theme' : 'Dark theme'}
          </button>
          <a href={`${REPO_URL}/issues/new/choose`} target="_blank" rel="noreferrer" onClick={() => setOpen(false)}>
            <Icon name="bug" />
            Report a bug or send feedback
          </a>
        </div>
      )}
    </div>
  );
}
