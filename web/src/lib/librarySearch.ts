export type SearchScopeOption = 'all' | 'title' | 'chapters';

function quoteIfNeeded(term: string): string {
  const clean = term.replace(/"/g, '').trim();
  if (!clean) return '';
  return /\s/.test(clean) ? `"${clean}"` : clean;
}

function splitFilterTerms(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function extractHighlightTerms(rawQuery: string, anyOfRaw: string): string[] {
  const terms: string[] = [];
  const seen = new Set<string>();
  const add = (t: string) => {
    const clean = t.trim();
    if (clean.length < 2) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    terms.push(clean);
  };

  for (const t of splitFilterTerms(anyOfRaw)) {
    add(t);
  }

  // Extract positive non-operator words & quoted phrases from rawQuery
  const re = /(-?"[^"]+"|\S+)/g;
  let m: RegExpExecArray | null;
  let skipNext = false;
  while ((m = re.exec(rawQuery)) !== null) {
    const tok = m[1];
    if (skipNext) {
      skipNext = false;
      continue;
    }
    if (tok === 'NOT') {
      skipNext = true;
      continue;
    }
    if (tok === 'AND' || tok === 'OR' || tok === '(' || tok === ')') continue;
    const cleaned = tok.replace(/^[()]+|[()]+$/g, '');
    if (!cleaned || cleaned.startsWith('-')) continue;
    if (/^[a-z]+:/i.test(cleaned)) continue;
    add(cleaned.replace(/^"|"$/g, ''));
  }

  // Sort longest first so multi-word phrases highlight before shorter substrings
  return terms.sort((a, b) => b.length - a.length).slice(0, 12);
}

const highlightRegexCache = new WeakMap<string[], RegExp | null>();

export function getHighlightRegex(terms: string[]): RegExp | null {
  if (!terms.length) return null;
  if (highlightRegexCache.has(terms)) {
    return highlightRegexCache.get(terms) ?? null;
  }
  const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(`(${escaped.join('|')})`, 'gi');
  highlightRegexCache.set(terms, re);
  return re;
}

export function buildEffectiveQuery(
  baseQuery: string,
  anyOfRaw: string,
  excludeRaw: string,
  scope: SearchScopeOption
): string {
  const parts: string[] = [];
  if (scope === 'title') parts.push('in:title');
  else if (scope === 'chapters') parts.push('in:chapters');

  const trimmed = baseQuery.trim();
  if (trimmed) parts.push(trimmed);

  const anyTerms = splitFilterTerms(anyOfRaw).map(quoteIfNeeded).filter(Boolean);
  if (anyTerms.length === 1) {
    parts.push(anyTerms[0]);
  } else if (anyTerms.length > 1) {
    parts.push(`(${anyTerms.join(' OR ')})`);
  }

  const exclTerms = splitFilterTerms(excludeRaw).map(quoteIfNeeded).filter(Boolean);
  for (const t of exclTerms) {
    parts.push(`-${t}`);
  }

  return parts.join(' ');
}
