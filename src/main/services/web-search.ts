// Main-process side of JESTA Search: builds results addresses from the user's settings and
// the current theme, and fetches address-bar suggestions.

import { nativeTheme, net } from 'electron';
import { ACCENTS } from '../../shared/defaults';
import { buildSearchUrl } from '../../shared/omnibox';
import { JESTA_ENGINE_ID, jestaSearchUrl, type SearchTheme, type WebSearchPrefs } from '../../shared/jesta-search';
import type { SearchEngine } from '../../shared/types';
import type { SettingsStore } from './settings';

export function searchTheme(settings: SettingsStore): SearchTheme {
  const mode = settings.get('appearance.theme');
  const dark = mode === 'system' ? nativeTheme.shouldUseDarkColors : mode === 'dark';
  const a = settings.get('appearance.accent');
  const found = ACCENTS.find((x) => x.id === a);
  const accent = found ? (dark ? found.dark : found.light) : /^#[0-9a-f]{6}$/i.test(a) ? a : ACCENTS[0].dark;
  return { dark, accent };
}

export function webPrefs(settings: SettingsStore): WebSearchPrefs {
  return {
    safe: settings.get('search.web.safe'),
    region: settings.get('search.web.region'),
    newTab: settings.get('search.web.newTab'),
    favicons: settings.get('search.web.favicons'),
    fullUrls: settings.get('search.web.fullUrls'),
    infinite: settings.get('search.web.infinite'),
    instantAnswers: settings.get('search.web.instantAnswers'),
    autoloadImages: settings.get('search.web.autoloadImages'),
    matchTheme: settings.get('search.web.matchTheme'),
  };
}

/** The results address for a query, honouring JESTA Search settings when that engine is used. */
export function searchUrlFor(settings: SettingsStore, engine: SearchEngine, query: string): string {
  return engine.id === JESTA_ENGINE_ID ? jestaSearchUrl(query, webPrefs(settings), searchTheme(settings)) : buildSearchUrl(engine, query);
}

export function usingJestaSearch(settings: SettingsStore): boolean {
  return settings.get('browser.searchEngine') === JESTA_ENGINE_ID;
}

/** Parse DuckDuckGo's suggestion list format: `["query", ["one", "two"]]` or `[{phrase}]`. */
export function parseSuggestions(body: unknown, query: string): string[] {
  let list: unknown[] = [];
  if (Array.isArray(body) && Array.isArray(body[1])) list = body[1];
  else if (Array.isArray(body)) list = body.map((x) => (x && typeof x === 'object' ? (x as { phrase?: unknown }).phrase : x));
  const q = query.trim().toLowerCase();
  const out: string[] = [];
  for (const x of list) {
    if (typeof x !== 'string') continue;
    const s = x.replace(/\s+/g, ' ').trim().slice(0, 200);
    if (s && s.toLowerCase() !== q && !out.includes(s)) out.push(s);
    if (out.length >= 5) break;
  }
  return out;
}

/** Search suggestions for what's typed. Sent without cookies; never used in private windows. */
export async function fetchSuggestions(query: string, region: string): Promise<string[]> {
  const u = new URL('https://duckduckgo.com/ac/');
  u.searchParams.set('q', query);
  u.searchParams.set('type', 'list');
  if (region) u.searchParams.set('kl', region);
  try {
    const res = await net.fetch(u.toString(), { credentials: 'omit', signal: AbortSignal.timeout(2500) } as RequestInit);
    if (!res.ok) return [];
    return parseSuggestions(await res.json(), query);
  } catch {
    return [];
  }
}
