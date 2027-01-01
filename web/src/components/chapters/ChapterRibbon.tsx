import { Icon } from '../Icon';
import './chapter-ribbon.css';

/**
 * The bookmark on the chapter lid, with a list icon and the number of chapters. It rolls up while the list is open.
 * `note` says why the chapters aren't complete, which a clock shows.
 */
export function ChapterRibbon({ count, note, busy }: { count: number; note: string | null; busy: boolean }) {
  return (
    <span className="lid-ribbon" aria-hidden="true" title={note ?? `${count} ${count === 1 ? 'chapter' : 'chapters'}`}>
      {(count > 0 || note) && (
        <>
          <span className="ribbon-cloth">
            <Icon name="list" className="ribbon-list" />
            {note && <Icon name="clock" className={`ribbon-clock ${busy ? 'animate-pulse' : ''}`} />}
            {count > 0 && count}
          </span>
          <span className="ribbon-roll" />
        </>
      )}
      <Icon name="previous" className="ribbon-shut" />
    </span>
  );
}
