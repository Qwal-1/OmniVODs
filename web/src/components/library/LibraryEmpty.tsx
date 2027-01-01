import { MoodEye } from '../MoodEye';
import { dialogButton } from './dialogStyles';
import './library-list.css';

/** Takes the place of the VODs when a search finds none, or when they couldn't be loaded. */
export function LibraryEmpty({ text, button, onClick, failed = false }: {
  text: string;
  button?: string;
  onClick: () => void;
  failed?: boolean;
}) {
  return (
    <div className="library-empty" role={failed ? 'alert' : 'status'}>
      <MoodEye mood={failed ? 'dizzy' : 'searching'} className="w-[98px] h-[70px]" />
      <p>{text}</p>
      {button && <button type="button" className={dialogButton} onClick={onClick}>{button}</button>}
    </div>
  );
}

/** Names what was searched for. */
export function emptySearchText(query: string, otherFilters: number): string {
  const searched = query.trim();
  if (searched) return `No VODs found for “${searched}”${otherFilters > 0 ? ' with these filters' : ''}.`;
  return otherFilters > 0 ? 'No VODs match these filters.' : 'There are no VODs here yet.';
}
