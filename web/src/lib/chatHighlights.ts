export interface ChatHighlights {
  hasUser(nick: string): boolean;
  hasText(text: string): boolean;
  /** Where the entries are in a text, as start and end. */
  find(text: string): [start: number, end: number][];
}

const WORD = '[\\p{L}\\p{N}_]';
const STARTS_WITH_WORD = new RegExp(`^${WORD}`, 'u');
const ENDS_WITH_WORD = new RegExp(`${WORD}$`, 'u');

/** A comma-separated list from the chat settings, in lower case. */
export function parseChatList(input: string): string[] {
  return input.split(',').map((entry) => entry.trim().toLowerCase()).filter(Boolean);
}

/** Matches whole words only, so that "art" does not find "start". */
function entryPattern(entry: string): string {
  const escaped = entry.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&').replace(/\s+/g, '\\s+');
  return `${STARTS_WITH_WORD.test(entry) ? `(?<!${WORD})` : ''}${escaped}${ENDS_WITH_WORD.test(entry) ? `(?!${WORD})` : ''}`;
}

/** The viewer's own highlights. Each entry is a username and a word or phrase at once. */
export function parseChatHighlights(input: string): ChatHighlights {
  const entries = [...new Set(parseChatList(input).map((entry) => entry.replace(/^@\s*/, '')).filter(Boolean))];
  const users = new Set(entries);
  // The longest first, so that a phrase wins over its first word.
  const patterns = [...entries].sort((a, b) => b.length - a.length).map(entryPattern);
  const pattern = patterns.length > 0 ? new RegExp(patterns.join('|'), 'giu') : null;
  const find = (text: string): [number, number][] =>
    pattern ? Array.from(text.matchAll(pattern), (match) => [match.index, match.index + match[0].length]) : [];
  return {
    hasUser: (nick) => users.has(nick.toLowerCase()),
    hasText: (text) => find(text).length > 0,
    find,
  };
}

export const NO_CHAT_HIGHLIGHTS = parseChatHighlights('');
