import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Bug, Check, ExternalLink, FileSpreadsheet, Share2 } from 'lucide-react';
import type { VODDetail } from '../../api/client';
import { formatDay, formatHMS } from '../../lib/format';
import { AuthMenu } from '../AuthMenu';
import { KickLogo, YouTubeLogo } from '../BrandLogos';
import { Brand } from '../Eye';
import { ThemeToggle } from '../ThemeToggle';

export function WatchTopBar({
  vod,
  isCustomVod,
  theaterMode,
  currentTimeSec,
  copiedAtSec,
  handleShareAtTimestamp,
  useKickPlayer,
  kickUUID,
  preferKick,
  switchPlayer,
  hasPlayerBar,
  theaterToggle,
}: {
  vod: VODDetail;
  isCustomVod: boolean;
  theaterMode: boolean;
  currentTimeSec: number;
  copiedAtSec: number | null;
  handleShareAtTimestamp: () => void;
  useKickPlayer: boolean;
  kickUUID: string;
  preferKick: boolean;
  switchPlayer: (toKick: boolean) => void;
  hasPlayerBar: boolean;
  theaterToggle: ReactNode;
}) {
  return (
    <header
      data-tv-hide
      data-theater={theaterMode || undefined}
      className="watch-bar h-12 max-lg:landscape:h-9 shrink-0 bg-zinc-50 dark:bg-pane px-2 sm:px-3 flex items-center justify-between gap-1.5 sm:gap-3"
    >
      <div className="flex items-center gap-4 min-w-0">
        <Link
          to="/"
          className="inline-flex items-center gap-2 text-xs text-zinc-700 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white shrink-0 group"
          title="Back to OmniVODs library"
        >
          <Brand compact />
        </Link>
        {vod.isLive && (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-600 text-[10px] font-bold tracking-wide text-white shrink-0">
            <span className="relative flex h-1.5 w-1.5">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75" />
              <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-white" />
            </span>
            LIVE
          </span>
        )}
        <h1 className="text-base font-bold text-zinc-900 dark:text-zinc-100 truncate">{vod.title}</h1>
        {vod.date && <span className="text-sm text-zinc-500 shrink-0 hidden md:inline">{formatDay(vod.date)}</span>}
        {vod.isLive && (
          <div className="hidden lg:flex items-center gap-1.5 shrink-0 text-[11px] ml-1">
            <span className="text-zinc-400 dark:text-zinc-600">·</span>
            <span className="text-red-600 dark:text-red-400 font-semibold">Watch live:</span>
            <a
              href="https://www.destiny.gg/bigscreen"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-500/15 hover:bg-sky-500/25 text-sky-700 dark:text-sky-300 font-medium transition-colors"
              title="Watch live on destiny.gg"
            >
              destiny.gg
              <ExternalLink className="w-2.5 h-2.5" />
            </a>
            {vod.source === 'youtube' && (
              <a
                href={`https://youtu.be/${encodeURIComponent(vod.externalId)}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-500/15 hover:bg-red-500/25 text-red-700 dark:text-red-300 font-medium transition-colors"
                title="Watch live on YouTube"
              >
                YouTube
                <ExternalLink className="w-2.5 h-2.5" />
              </a>
            )}
            <a
              href={`https://kick.com/${encodeURIComponent(vod.linkedKick?.slug || 'destiny')}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#53FC18]/15 hover:bg-[#53FC18]/25 text-emerald-700 dark:text-[#53FC18] font-medium transition-colors"
              title="Watch live on Kick"
            >
              Kick
              <ExternalLink className="w-2.5 h-2.5" />
            </a>
          </div>
        )}
      </div>

      <div className="flex items-center gap-1 sm:gap-2 shrink-0">
        <button
          type="button"
          onClick={handleShareAtTimestamp}
          className={`inline-flex items-center gap-1.5 h-8 px-2 sm:px-2.5 rounded text-sm cursor-pointer transition-colors ${
            copiedAtSec !== null
              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
              : 'hover:bg-zinc-200 text-zinc-700 dark:hover:bg-zinc-800 dark:text-zinc-100'
          }`}
          title={`Copy link at current timestamp (${formatHMS(Math.floor(currentTimeSec))})`}
          aria-label="Copy link at current timestamp"
        >
          {copiedAtSec !== null ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="hidden sm:inline">Copied @</span>
              <span className="hidden sm:inline tabular-nums">
                {formatHMS(copiedAtSec)}
              </span>
            </>
          ) : (
            <>
              <Share2 className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">
                Share <span className="text-zinc-400 dark:text-zinc-400">@</span>
              </span>
              <span className="hidden sm:inline tabular-nums text-zinc-500 dark:text-zinc-400">
                {formatHMS(Math.floor(currentTimeSec))}
              </span>
            </>
          )}
        </button>
        {!isCustomVod && (
          <a
            href={vod.sheetUrl || 'https://drive.google.com/drive/folders/1aRv251i5bZIk223SDssmdvksKvrEYHdK'}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 h-8 px-2 sm:px-2.5 rounded hover:bg-zinc-200 text-zinc-700 dark:hover:bg-zinc-800 dark:text-zinc-100 text-sm"
            title={vod.sheetUrl ? 'Open this VOD section in the LWOD Google Sheet' : 'Open the LWOD Google Drive archive'}
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            <span className="hidden sm:inline">LWOD</span>
          </a>
        )}
        {vod.source === 'twitch' ? (
          <a
            href={`https://www.twitch.tv/videos/${encodeURIComponent(vod.externalId)}?t=${Math.floor(currentTimeSec)}s`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 h-8 px-2 sm:px-2.5 rounded hover:bg-zinc-200 text-zinc-700 dark:hover:bg-zinc-800 dark:text-zinc-100 text-sm"
            title="Open this VOD on Twitch"
          >
            <ExternalLink className="w-3.5 h-3.5 text-purple-500" />
            <span className="hidden sm:inline">Twitch</span>
          </a>
        ) : vod.source === 'rumble' ? (
          <a
            href={`https://rumble.com/${encodeURIComponent(vod.externalId)}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 h-8 px-2 sm:px-2.5 rounded hover:bg-zinc-200 text-zinc-700 dark:hover:bg-zinc-800 dark:text-zinc-100 text-sm"
            title="Open this video on Rumble"
          >
            <ExternalLink className="w-3.5 h-3.5 text-emerald-500" />
            <span className="hidden sm:inline">Rumble</span>
          </a>
        ) : useKickPlayer && kickUUID && !kickUUID.startsWith('hls-') ? (
          <a
            href={`https://kick.com/${encodeURIComponent(vod.linkedKick?.slug || 'destiny')}/videos/${encodeURIComponent(kickUUID)}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 h-8 px-2 sm:px-2.5 rounded hover:bg-zinc-200 text-zinc-700 dark:hover:bg-zinc-800 dark:text-zinc-100 text-sm"
            title="Open this VOD on Kick.com"
          >
            <ExternalLink className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" />
            <span className="hidden sm:inline">Kick</span>
          </a>
        ) : (
          !useKickPlayer &&
          vod.source === 'youtube' && (
            <a
              href={`https://youtu.be/${encodeURIComponent(vod.externalId)}?t=${Math.floor(currentTimeSec)}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 h-8 px-2 sm:px-2.5 rounded hover:bg-zinc-200 text-zinc-700 dark:hover:bg-zinc-800 dark:text-zinc-100 text-sm"
              title="Open this video on YouTube at the current timestamp"
            >
              <ExternalLink className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" />
              <span className="hidden sm:inline">YouTube</span>
            </a>
          )
        )}
        {vod.source === 'youtube' && vod.linkedKick && (
          <button
            onClick={() => switchPlayer(!preferKick)}
            className="inline-flex items-center gap-1 sm:gap-1.5 h-8 px-2 sm:px-2.5 rounded hover:bg-zinc-200 text-zinc-700 dark:hover:bg-zinc-800 dark:text-zinc-100 text-sm cursor-pointer"
            title="Toggle between OmniBased YouTube and matched Kick VOD"
          >
            {preferKick ? (
              <YouTubeLogo className="w-4 h-3 shrink-0" />
            ) : (
              <KickLogo className="w-3.5 h-3.5 shrink-0" />
            )}
            <span className="hidden sm:inline">
              Switch to {preferKick ? 'YouTube' : 'Kick'}
            </span>
          </button>
        )}
        {!hasPlayerBar && theaterToggle}
        <a
          href={`${(import.meta.env.VITE_APP_REPO_URL || 'https://github.com/Qwal-1/OmniVODs').replace(/\/+$/, '')}/issues/new/choose`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center justify-center h-8 w-8 rounded transition-colors hover:bg-zinc-200 text-zinc-700 dark:hover:bg-zinc-800 dark:text-zinc-100"
          title="Report a bug or send feedback"
          aria-label="Report a bug or send feedback"
        >
          <Bug className="w-3.5 h-3.5" />
        </a>
        <ThemeToggle compact />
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
