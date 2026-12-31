import { CheckCircle2, ExternalLink, Tv, X } from 'lucide-react';
import { GitHubLogo } from '../BrandLogos';

export function TvAppModal({
  closeTvAppModal,
  tvAppUrl,
  tvRepoUrl,
}: {
  closeTvAppModal: () => void;
  tvAppUrl: string;
  tvRepoUrl: string;
}) {
  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      onClick={closeTvAppModal}
    >
      <div
        className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#13161e] border border-zinc-200 dark:border-zinc-700/90 shadow-2xl p-6 text-zinc-900 dark:text-zinc-100"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-500">
              <Tv className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold leading-tight">OmniVODs for Android TV</h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Nvidia Shield · Google TV · Chromecast · Fire TV
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeTvAppModal}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-3 text-sm">
          <ul className="space-y-1.5 text-xs text-zinc-700 dark:text-zinc-300 px-1">
            <li className="flex items-start gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-sky-500 shrink-0 mt-0.5" />
              <span>
                <strong className="text-zinc-900 dark:text-zinc-100">Live DGG &amp; all embeds</strong> — watch any DGG embed alongside live chat, ideal for movie nights and watch-alongs.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-sky-500 shrink-0 mt-0.5" />
              <span>
                <strong className="text-zinc-900 dark:text-zinc-100">Full OmniVODs experience</strong> — synced DGG chat replay, chapters, progress sync, and QR sign-in.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-sky-500 shrink-0 mt-0.5" />
              <span>
                <strong className="text-zinc-900 dark:text-zinc-100">Built for your TV remote</strong> — custom 10-foot interface with D-pad navigation and customizable chat overlay.
              </span>
            </li>
          </ul>

          <div className="p-3.5 rounded-xl bg-sky-500/10 border border-sky-500/25">
            <div className="text-xs font-semibold uppercase tracking-wide text-sky-600 dark:text-sky-400 mb-1">
              Easiest Install (No PC needed)
            </div>
            <p className="text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed">
              1. Install the free <strong>Downloader</strong> app (by AFTVnews) from your TV&apos;s Play Store.
              <br />
              2. Open Downloader and enter:
            </p>
            <div className="mt-2 px-3 py-2 rounded-lg bg-zinc-900 text-sky-300 font-mono text-sm font-semibold text-center select-all">
              omnivods.com/tv.apk
            </div>
            <p className="mt-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
              Downloader will fetch the latest APK and open the TV installer automatically.
            </p>
          </div>

          <div className="p-3.5 rounded-xl bg-zinc-100/80 dark:bg-zinc-900/80 border border-zinc-200 dark:border-zinc-800">
            <div className="text-xs font-semibold uppercase tracking-wide text-zinc-600 dark:text-zinc-400 mb-1.5">
              Manual Sideload (ADB / Send Files to TV / USB)
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href="/tv.apk"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold transition-colors"
              >
                Download Latest APK
              </a>
              <a
                href={tvAppUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-zinc-200 hover:bg-zinc-300 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 text-xs font-medium transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                GitHub Releases
              </a>
              <a
                href={tvRepoUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-zinc-200 hover:bg-zinc-300 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 text-xs font-medium transition-colors"
              >
                <GitHubLogo className="w-3.5 h-3.5" />
                GitHub Repo
              </a>
            </div>
          </div>

          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Once installed, the TV app checks for updates automatically and lets you update in one click right inside the app.
          </p>
        </div>
      </div>
    </div>
  );
}
