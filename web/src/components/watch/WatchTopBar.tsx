import type { ComponentProps, ReactNode, Ref } from 'react';
import { Link } from 'react-router-dom';
import { formatDay, formatHMS } from '../../lib/format';
import { AuthMenu } from '../AuthMenu';
import { KickMark, YouTubeMark } from '../BrandLogos';
import { Brand } from '../Brand';
import { Icon } from '../Icon';
import { LiveBadge } from '../LiveBadge';
import { ThemeToggle } from '../ThemeToggle';
import { WatchMenu } from './WatchMenu';
import './watch.css';

export function WatchTopBar({
  theaterMode, copiedAtSec, handleShareAtTimestamp, preferKick, switchPlayer, onClip, theaterToggle, playerSlotRef, ...menu
}: ComponentProps<typeof WatchMenu> & {
  theaterMode: boolean;
  copiedAtSec: number | null;
  handleShareAtTimestamp: () => void;
  /** Left out where the video can't be clipped. */
  onClip?: () => void;
  /** Only for embeds without controls of ours. */
  theaterToggle?: ReactNode;
  /** Where the player puts its buttons while an embed shows its own controls. */
  playerSlotRef?: Ref<HTMLSpanElement>;
}) {
  const { vod, currentTimeSec } = menu;
  return (
    <header data-tv-hide data-theater={theaterMode || undefined} className="watch-bar">
      <div className="watch-heading flex items-center gap-4 max-sm:gap-2.5 min-w-0">
        <Link to="/" className="flex shrink-0" title="Back to OmniVODs library" aria-label="OmniVODs library">
          <Brand compact page="watch" />
        </Link>
        {vod.isLive && <LiveBadge />}
        <h1 className="text-lg max-sm:text-base font-bold truncate">{vod.title}</h1>
        {vod.date && <span className="text-base opacity-75 shrink-0 hidden md:inline">{formatDay(vod.date)}</span>}
      </div>

      <div className="flex items-center gap-1 max-sm:gap-0 shrink-0">
        {onClip && (
          <button type="button" className="watch-action" onClick={onClip} title="Clip this moment" aria-label="Clip">
            <Icon name="clip" />
            <span>Clip</span>
          </button>
        )}
        <button
          type="button"
          className="watch-action"
          onClick={handleShareAtTimestamp}
          title={`Copy link at current timestamp (${formatHMS(Math.floor(currentTimeSec))})`}
          aria-label="Copy link at current timestamp"
        >
          <Icon name={copiedAtSec !== null ? 'check' : 'share'} />
          <span className="tabular-nums">{copiedAtSec !== null ? `Copied @ ${formatHMS(copiedAtSec)}` : 'Share'}</span>
        </button>
        {vod.source === 'youtube' && vod.linkedKick && (
          <button
            type="button"
            className="watch-action max-[479px]:!hidden"
            onClick={() => switchPlayer(!preferKick)}
            title={`Switch to ${preferKick ? 'YouTube' : 'Kick'}`}
            aria-label={`Switch to ${preferKick ? 'YouTube' : 'Kick'}`}
          >
            {preferKick ? <YouTubeMark className="w-[23px] h-[17px] shrink-0" /> : <KickMark className="w-[18px] h-5 shrink-0" />}
            <span>Switch to {preferKick ? 'YouTube' : 'Kick'}</span>
          </button>
        )}
        <span ref={playerSlotRef} className="contents" />
        {theaterToggle}
        <ThemeToggle compact />
        <WatchMenu {...menu} preferKick={preferKick} switchPlayer={switchPlayer} />
        <AuthMenu compact />
      </div>
      {theaterMode && (
        <button
          type="button"
          className="theater-reveal"
          aria-label="Show top bar"
          onClick={event => event.currentTarget.focus({ preventScroll: true })}
        />
      )}
    </header>
  );
}
