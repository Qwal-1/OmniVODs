import type { WatchStatusFilter } from '../../api/client';
import type { SearchScopeOption } from '../../lib/librarySearch';

export const CATEGORY_CHIPS: { key: string; label: string }[] = [
  { key: 'debate', label: 'Debate' },
  { key: 'talking', label: 'Talking' },
  { key: 'research', label: 'Research' },
  { key: 'watching', label: 'Watching' },
  { key: 'gaming', label: 'Gaming' },
  { key: 'events', label: 'Events' },
  { key: 'callins', label: 'Call-ins' },
  { key: 'drama', label: 'Drama' },
  { key: 'chatting', label: 'Chatting' },
  { key: 'reading', label: 'Reading' },
];

export const WATCH_LABELS = { unwatched: 'Not watched', in_progress: 'Started', watched: 'Watched' } as const;
export const SCOPE_LABELS = { all: 'Everything', title: 'Titles', chapters: 'Chapters' } as const;
export const SORT_LABELS = { newest: 'Newest', oldest: 'Oldest', longest: 'Longest' } as const;

export type SortOption = keyof typeof SORT_LABELS;

export interface LibraryFilters {
  query: string;
  setQuery: (value: string) => void;
  anyOfText: string;
  setAnyOfText: (value: string) => void;
  excludeText: string;
  setExcludeText: (value: string) => void;
  searchScope: SearchScopeOption;
  setSearchScope: (value: SearchScopeOption) => void;
  dateFrom: string;
  setDateFrom: (value: string) => void;
  dateTo: string;
  setDateTo: (value: string) => void;
  categories: string[];
  hasChaptersOnly: boolean;
  setHasChaptersOnly: (value: boolean) => void;
  hasChatOnly: boolean;
  setHasChatOnly: (value: boolean) => void;
  watchStatus: WatchStatusFilter;
  setWatchStatus: (value: WatchStatusFilter) => void;
  sortBy: SortOption;
  setSortBy: (value: SortOption) => void;
  toggleCategory: (key: string) => void;
  resetFilters: () => void;
  setPage: (value: number) => void;
}
