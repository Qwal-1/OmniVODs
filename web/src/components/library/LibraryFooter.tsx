import { Bug } from 'lucide-react';
import { GitHubLogo } from '../BrandLogos';

export function LibraryFooter({
  repoUrl,
  issuesUrl,
  siteContact,
  safeContactUrl,
}: {
  repoUrl: string;
  issuesUrl: string;
  siteContact: string;
  safeContactUrl: string;
}) {
  return (
    <footer className="max-w-7xl w-full mx-auto px-4 py-4 border-t border-zinc-200 dark:border-zinc-800/60 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-zinc-500">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <a
          href={repoUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 hover:text-zinc-900 dark:hover:text-zinc-200 transition-colors"
        >
          <GitHubLogo className="w-3.5 h-3.5" />
          GitHub
        </a>
        <span aria-hidden="true" className="text-zinc-400 dark:text-zinc-600">·</span>
        <a
          href={issuesUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 hover:text-zinc-900 dark:hover:text-zinc-200 transition-colors"
        >
          <Bug className="w-3 h-3" />
          Report Bug / Feedback
        </a>
        {siteContact && (
          <>
            <span aria-hidden="true" className="text-zinc-400 dark:text-zinc-600">·</span>
            {safeContactUrl ? (
              <a
                href={safeContactUrl}
                target={safeContactUrl.startsWith('mailto:') ? undefined : '_blank'}
                rel={safeContactUrl.startsWith('mailto:') ? undefined : 'noreferrer'}
                className="hover:text-zinc-900 dark:hover:text-zinc-200 transition-colors"
              >
                {siteContact}
              </a>
            ) : (
              <span>{siteContact}</span>
            )}
          </>
        )}
      </div>
      {import.meta.env.VITE_APP_VERSION && <span>OmniVODs {import.meta.env.VITE_APP_VERSION}</span>}
    </footer>
  );
}
