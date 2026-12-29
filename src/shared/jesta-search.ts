// JESTA Search: DuckDuckGo's results, shown with JESTA's settings and look.
//
// Everything here uses the settings DuckDuckGo documents for its results page
// (duckduckgo.com/duckduckgo-help-pages/settings/params). Its branding and ads are left
// alone, as those docs ask of apps; JESTA only sets colours, fonts and behaviour.

export const JESTA_ENGINE_ID = 'jesta';
export const JESTA_ENGINE = { id: JESTA_ENGINE_ID, name: 'JESTA Search', url: 'https://duckduckgo.com/?q=%s&t=jesta', keyword: 'j' };

export type SafeSearch = 'strict' | 'moderate' | 'off';
export type TimeFilter = '' | 'd' | 'w' | 'm' | 'y';

export interface WebSearchPrefs {
  safe: SafeSearch;
  /** DuckDuckGo region code such as `uk-en`; empty lets DuckDuckGo decide. */
  region: string;
  newTab: boolean;
  favicons: boolean;
  fullUrls: boolean;
  infinite: boolean;
  instantAnswers: boolean;
  autoloadImages: boolean;
  matchTheme: boolean;
}

export interface SearchTheme {
  dark: boolean;
  /** Accent colour as #rrggbb. */
  accent: string;
}

export const SAFE_LABELS: Record<SafeSearch, string> = { strict: 'Strict', moderate: 'Moderate', off: 'Off' };
export const TIME_LABELS: Record<TimeFilter, string> = { '': 'Any time', d: 'Past day', w: 'Past week', m: 'Past month', y: 'Past year' };

const SAFE_PARAM: Record<SafeSearch, string> = { strict: '1', moderate: '-1', off: '-2' };
const onOff = (b: boolean) => (b ? '1' : '-1');

export const REGIONS: { code: string; label: string }[] = [
  { code: '', label: 'Automatic' },
  { code: 'wt-wt', label: 'No region' },
  { code: 'ar-es', label: 'Argentina' },
  { code: 'au-en', label: 'Australia' },
  { code: 'at-de', label: 'Austria' },
  { code: 'be-nl', label: 'Belgium (nl)' },
  { code: 'be-fr', label: 'Belgium (fr)' },
  { code: 'br-pt', label: 'Brazil' },
  { code: 'ca-en', label: 'Canada (en)' },
  { code: 'ca-fr', label: 'Canada (fr)' },
  { code: 'cn-zh', label: 'China' },
  { code: 'dk-da', label: 'Denmark' },
  { code: 'fi-fi', label: 'Finland' },
  { code: 'fr-fr', label: 'France' },
  { code: 'de-de', label: 'Germany' },
  { code: 'hk-tzh', label: 'Hong Kong' },
  { code: 'in-en', label: 'India' },
  { code: 'id-en', label: 'Indonesia' },
  { code: 'ie-en', label: 'Ireland' },
  { code: 'it-it', label: 'Italy' },
  { code: 'jp-jp', label: 'Japan' },
  { code: 'kr-kr', label: 'Korea' },
  { code: 'my-en', label: 'Malaysia' },
  { code: 'mx-es', label: 'Mexico' },
  { code: 'nl-nl', label: 'Netherlands' },
  { code: 'nz-en', label: 'New Zealand' },
  { code: 'no-no', label: 'Norway' },
  { code: 'ph-en', label: 'Philippines' },
  { code: 'pl-pl', label: 'Poland' },
  { code: 'pt-pt', label: 'Portugal' },
  { code: 'ru-ru', label: 'Russia' },
  { code: 'sg-en', label: 'Singapore' },
  { code: 'za-en', label: 'South Africa' },
  { code: 'es-es', label: 'Spain' },
  { code: 'se-sv', label: 'Sweden' },
  { code: 'ch-de', label: 'Switzerland (de)' },
  { code: 'ch-fr', label: 'Switzerland (fr)' },
  { code: 'tw-tzh', label: 'Taiwan' },
  { code: 'tr-tr', label: 'Turkey' },
  { code: 'ua-uk', label: 'Ukraine' },
  { code: 'uk-en', label: 'United Kingdom' },
  { code: 'us-en', label: 'United States' },
  { code: 'vn-vi', label: 'Vietnam' },
];
export const REGION_CODES = new Set(REGIONS.map((r) => r.code));

/** JESTA's palette, as the hex values DuckDuckGo's colour settings take (no #). */
function palette(theme: SearchTheme) {
  const accent = /^#[0-9a-f]{6}$/i.test(theme.accent) ? theme.accent.slice(1) : 'E2A55B';
  return theme.dark
    ? { kae: 'd', k7: '101113', kj: '141518', k8: 'a8abb3', k9: 'eceef1', kx: accent, kaa: '8d9099' }
    : { kae: '-1', k7: 'f4f2ee', kj: 'eeece8', k8: '54575e', k9: '1c1d20', kx: accent, kaa: '6f7279' };
}

/** All the settings parameters for a results page. */
export function searchParams(prefs: WebSearchPrefs, theme: SearchTheme): Record<string, string> {
  const p: Record<string, string> = {
    t: 'jesta',
    kp: SAFE_PARAM[prefs.safe] ?? '-1',
    kn: onOff(prefs.newTab),
    kf: prefs.favicons ? '1' : '-1',
    kaf: onOff(prefs.fullUrls),
    kav: onOff(prefs.infinite),
    kz: onOff(prefs.instantAnswers),
    kc: onOff(prefs.autoloadImages),
  };
  if (prefs.region && REGION_CODES.has(prefs.region)) p.kl = prefs.region;
  if (prefs.matchTheme) Object.assign(p, palette(theme), { kt: 'Segoe UI', ka: 'Segoe UI' });
  return p;
}

export function jestaSearchUrl(query: string, prefs: WebSearchPrefs, theme: SearchTheme): string {
  const u = new URL('https://duckduckgo.com/');
  u.searchParams.set('q', query);
  for (const [k, v] of Object.entries(searchParams(prefs, theme))) u.searchParams.set(k, v);
  return u.toString();
}

/** If this is a DuckDuckGo results page, its query and filters. */
export function parseResultsUrl(url: string): { query: string; safe: SafeSearch | null; time: TimeFilter } | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || !/^(www\.)?duckduckgo\.com$/.test(u.hostname) || u.pathname !== '/') return null;
  const query = u.searchParams.get('q');
  if (!query) return null;
  const kp = u.searchParams.get('kp');
  const safe = (Object.keys(SAFE_PARAM) as SafeSearch[]).find((k) => SAFE_PARAM[k] === kp) ?? null;
  const df = u.searchParams.get('df') ?? '';
  const time = (['d', 'w', 'm', 'y'] as const).find((x) => x === df) ?? '';
  return { query, safe, time };
}

/** The same results page with different SafeSearch or time filters. */
export function withFilters(url: string, f: { safe?: SafeSearch; time?: TimeFilter }): string {
  const u = new URL(url);
  if (f.safe) u.searchParams.set('kp', SAFE_PARAM[f.safe]);
  if (f.time !== undefined) {
    if (f.time) u.searchParams.set('df', f.time);
    else u.searchParams.delete('df');
  }
  return u.toString();
}

/**
 * JESTA's page style for results pages: rounded result cards, JESTA spacing, focus rings,
 * selection and scrollbars. It only restyles; nothing is hidden, including DuckDuckGo's
 * own branding and ads.
 */
export function resultsCss(theme: SearchTheme): string {
  const a = /^#[0-9a-f]{6}$/i.test(theme.accent) ? theme.accent : '#E2A55B';
  const d = theme.dark;
  const card = d ? '#17181b' : '#ffffff';
  const cardHover = d ? '#1c1d21' : '#fbfaf8';
  const line = d ? 'rgba(255,255,255,0.06)' : 'rgba(30,28,24,0.08)';
  const thumb = d ? 'rgba(255,255,255,0.14)' : 'rgba(30,28,24,0.18)';
  return `
html, body, input, button, textarea, select { font-family: 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif !important; }
::selection { background: ${a}55; }
:focus-visible { outline: 2px solid ${a} !important; outline-offset: 2px; border-radius: 6px; }
::-webkit-scrollbar { width: 10px; height: 10px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb { background: ${thumb}; border-radius: 10px; border: 2px solid transparent; background-clip: padding-box; }
::-webkit-scrollbar-thumb:hover { background-color: ${a}88; }
article[data-testid="result"] {
  background: ${card} !important;
  border: 1px solid ${line} !important;
  border-radius: 12px !important;
  padding: 14px 16px !important;
  margin-bottom: 10px !important;
  transition: background 110ms ease, border-color 110ms ease;
}
article[data-testid="result"]:hover { background: ${cardHover} !important; border-color: ${a}40 !important; }
[data-testid="result-title-a"] { font-weight: 600 !important; letter-spacing: -0.01em; }
[data-testid="result-title-a"]:hover { text-decoration: none !important; color: ${a} !important; }
[data-testid="result-snippet"] { line-height: 1.55 !important; }
input[type="text"], input[type="search"] { border-radius: 10px !important; }
img { border-radius: 6px; }
`;
}
