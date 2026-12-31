import type { WatchStatusFilter } from '../../api/client';
import type { SearchScopeOption } from '../../lib/librarySearch';

export const CATEGORY_CHIPS: { key: string; label: string }[] = [
  { key: 'debate', label: 'Debate' },
  { key: 'talking', label: 'Talking / Convo' },
  { key: 'research', label: 'Research' },
  { key: 'watching', label: 'Watching' },
  { key: 'gaming', label: 'Gaming' },
  { key: 'events', label: 'Events' },
  { key: 'callins', label: 'Call-ins' },
  { key: 'drama', label: 'Drama' },
  { key: 'chatting', label: 'Chatting' },
  { key: 'reading', label: 'Reading' },
];

export const YEAR_PRESETS: { label: string; from: string; to: string }[] = [
  { label: '2026', from: '2026-01-01', to: '2026-12-31' },
  { label: '2025', from: '2025-01-01', to: '2025-12-31' },
  { label: '2024', from: '2024-01-01', to: '2024-12-31' },
  { label: '2023', from: '2023-01-01', to: '2023-12-31' },
  { label: '2020–2022', from: '2020-01-01', to: '2022-12-31' },
];

export type SortOption = 'newest' | 'oldest' | 'longest';

export interface LibraryFilters {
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
