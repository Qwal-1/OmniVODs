import { subjectColor } from '../../lib/format';

/** A category in its colour. The inner element mixes that colour with the text colour, so it stays readable. */
export function ChapterTag({ subject }: { subject: string }) {
  return (
    <span className={`chapter-tag ${subjectColor(subject)}`}>
      <span>{subject}</span>
    </span>
  );
}
