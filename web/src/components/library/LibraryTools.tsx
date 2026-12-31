import type { ReactNode } from 'react';
import { Bug, MessageSquare, Play, Tv } from 'lucide-react';

const toolClass =
  'inline-flex items-center gap-2 h-10 px-2.5 rounded-lg whitespace-nowrap cursor-pointer transition-colors text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-zinc-800';

/** The row under the header. Narrow screens get the same links from the header's menu. */
export function LibraryTools({
  setShowCustomModal,
  setShowChatOnlyModal,
  openTvAppModal,
  issuesUrl,
  children,
}: {
  setShowCustomModal: (value: boolean) => void;
  setShowChatOnlyModal: (value: boolean) => void;
  openTvAppModal: () => void;
  issuesUrl: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 mb-4 text-sm">
      <div className="hidden min-[920px]:flex items-center gap-1 -ml-2.5">
        <button type="button" onClick={() => setShowCustomModal(true)} className={toolClass}>
          <Play className="w-4 h-4" />
          Custom VOD
        </button>
        <button
          type="button"
          onClick={() => setShowChatOnlyModal(true)}
          className={toolClass}
          title="Replay DGG chat logs from a specific date and time"
        >
          <MessageSquare className="w-4 h-4" />
          Chat only
        </button>
        <button
          type="button"
          onClick={openTvAppModal}
          className={toolClass}
          title="Install OmniVODs on Android TV / Shield / Fire TV"
        >
          <Tv className="w-4 h-4" />
          Android TV
        </button>
        <a href={issuesUrl} target="_blank" rel="noreferrer" className={toolClass} title="Report a bug or send feedback">
          <Bug className="w-4 h-4" />
          Report a bug
        </a>
      </div>
      {children}
    </div>
  );
}
