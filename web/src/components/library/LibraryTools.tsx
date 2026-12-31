import { Bug, MessageSquare, Play, Tv, type LucideIcon } from 'lucide-react';

export interface LibraryTool {
  label: string;
  title?: string;
  Icon: LucideIcon;
  onClick?: () => void;
  href?: string;
}

export function libraryTools({
  openCustomVod,
  openChatOnly,
  openTvApp,
  issuesUrl,
}: {
  openCustomVod: () => void;
  openChatOnly: () => void;
  openTvApp: () => void;
  issuesUrl: string;
}): LibraryTool[] {
  return [
    { label: 'Custom VOD', Icon: Play, onClick: openCustomVod },
    {
      label: 'Chat only',
      title: 'Replay DGG chat logs from a specific date and time',
      Icon: MessageSquare,
      onClick: openChatOnly,
    },
    { label: 'Android TV', title: 'Install OmniVODs on Android TV / Shield / Fire TV', Icon: Tv, onClick: openTvApp },
    { label: 'Report a bug', title: 'Report a bug or send feedback', Icon: Bug, href: issuesUrl },
  ];
}

/** One tool as a button or link. `role` is set inside a menu, and `onUse` closes that menu. */
export function LibraryToolItem({
  tool: { label, title, Icon, onClick, href },
  className,
  role,
  onUse,
}: {
  tool: LibraryTool;
  className: string;
  role?: 'menuitem';
  onUse?: () => void;
}) {
  const content = (
    <>
      <Icon className="w-4 h-4 shrink-0" />
      {label}
    </>
  );
  return href ? (
    <a href={href} target="_blank" rel="noreferrer" title={title} role={role} onClick={onUse} className={className}>
      {content}
    </a>
  ) : (
    <button
      type="button"
      title={title}
      role={role}
      onClick={() => {
        onUse?.();
        onClick?.();
      }}
      className={className}
    >
      {content}
    </button>
  );
}
