// Address-bar input classification: decides whether text is a URL or a search.

import type { SearchEngine } from './types';
import { JESTA_ENGINE } from './jesta-search';

export const BUILTIN_ENGINES: SearchEngine[] = [
  JESTA_ENGINE,
  { id: 'duckduckgo', name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=%s', keyword: 'ddg' },
  { id: 'google', name: 'Google', url: 'https://www.google.com/search?q=%s', keyword: 'g' },
  { id: 'bing', name: 'Bing', url: 'https://www.bing.com/search?q=%s', keyword: 'b' },
  { id: 'brave', name: 'Brave Search', url: 'https://search.brave.com/search?q=%s', keyword: 'br' },
  { id: 'startpage', name: 'Startpage', url: 'https://www.startpage.com/do/search?q=%s', keyword: 'sp' },
  { id: 'wikipedia', name: 'Wikipedia', url: 'https://en.wikipedia.org/w/index.php?search=%s', keyword: 'w' },
  { id: 'youtube', name: 'YouTube', url: 'https://www.youtube.com/results?search_query=%s', keyword: 'yt' },
  { id: 'github', name: 'GitHub', url: 'https://github.com/search?q=%s', keyword: 'gh' },
];

const KNOWN_TLDS = new Set(
  ('com net org io dev app ai co uk us de fr nl es it se no fi dk pl cz ru jp cn kr in au nz ca br mx ar ch at be ie pt gr tr za ' +
    'edu gov mil int info biz xyz me tv gg ly sh so to cc fm am is tech site online store blog page wiki news live cloud ' +
    'design studio art games game shop app eu asia mobi pro name museum aero coop jobs travel local localhost test').split(' '),
);

export type OmniboxResult =
  | { kind: 'url'; url: string }
  | { kind: 'search'; query: string; engine: SearchEngine };

/** Addresses HTTPS-only mode leaves alone: this computer, the local network and intranet names. */
export function isLocalHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (!h.includes('.') || h === 'localhost' || /\.(localhost|local|test|internal|lan|home\.arpa)$/.test(h)) return true;
  const ip = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(h);
  if (ip) {
    const a = Number(ip[1]), b = Number(ip[2]);
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  return h === '::1' || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe80:/.test(h);
}

export function buildSearchUrl(engine: SearchEngine, query: string): string {
  return engine.url.replace('%s', encodeURIComponent(query));
}

export function isAllowedScheme(url: string): boolean {
  try {
    const u = new URL(url);
    return ['http:', 'https:', 'file:', 'about:', 'view-source:', 'data:'].includes(u.protocol);
  } catch {
    return false;
  }
}

export function classifyInput(raw: string, engines: SearchEngine[], defaultEngineId: string): OmniboxResult {
  const input = raw.trim();
  const engine = engines.find((e) => e.id === defaultEngineId) ?? engines[0];
  if (!input) return { kind: 'search', query: '', engine };

  // Keyword search: "w quantum mechanics"
  const space = input.indexOf(' ');
  if (space > 0) {
    const kw = input.slice(0, space).toLowerCase();
    const kwEngine = engines.find((e) => e.keyword && e.keyword.toLowerCase() === kw);
    if (kwEngine && input.slice(space + 1).trim()) return { kind: 'search', query: input.slice(space + 1).trim(), engine: kwEngine };
  }

  // Leading "?" forces search
  if (input.startsWith('?')) return { kind: 'search', query: input.slice(1).trim(), engine };

  // Windows path → file URL. Checked before the whitespace and scheme rules:
  // paths may contain spaces, and "C:" would otherwise parse as a URL scheme.
  if (/^[a-zA-Z]:[\\/]/.test(input)) return { kind: 'url', url: encodeURI('file:///' + input.replace(/\\/g, '/')) };

  // Contains whitespace → search (URLs can't contain raw spaces)
  if (/\s/.test(input)) return { kind: 'search', query: input, engine };

  // Explicit scheme
  const schemeMatch = /^([a-z][a-z0-9+.-]*):/i.exec(input);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (['http', 'https', 'file', 'about', 'view-source', 'data'].includes(scheme)) {
      if ((scheme === 'http' || scheme === 'https') && !/^https?:\/\//i.test(input)) {
        return { kind: 'url', url: `${scheme}://${input.slice(scheme.length + 1).replace(/^\/*/, '')}` };
      }
      return { kind: 'url', url: input };
    }
    // host:port like localhost:3000 or example.com:8080
    if (!/^[a-z][a-z0-9+.-]*:\d+/i.test(input)) return { kind: 'search', query: input, engine };
  }

  // localhost / IPs
  const hostPart = input.split(/[/?#]/)[0];
  const host = hostPart.replace(/:\d+$/, '').toLowerCase();
  if (host === 'localhost' || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || /^\[[0-9a-f:]+\]$/i.test(host)) {
    const local = host === 'localhost' || host.startsWith('127.') || host.startsWith('192.168.') || host.startsWith('10.') || host === '[::1]';
    return { kind: 'url', url: `${local ? 'http' : 'https'}://${input}` };
  }

  // domain.tld
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(host)) {
    const tld = host.slice(host.lastIndexOf('.') + 1);
    if (KNOWN_TLDS.has(tld) || /^xn--/.test(tld) || (tld.length >= 2 && tld.length <= 6 && /^[a-z]+$/.test(tld) && hostPart !== input)) {
      return { kind: 'url', url: `https://${input}` };
    }
  }
  return { kind: 'search', query: input, engine };
}

/** Human-friendly display of a URL in the address bar when not focused. */
export function displayUrl(url: string): string {
  if (!url) return '';
  try {
    const u = new URL(url);
    if (u.protocol === 'http:' || u.protocol === 'https:') {
      const host = u.host.replace(/^www\./, '');
      const rest = (u.pathname === '/' ? '' : u.pathname) + u.search + u.hash;
      return host + rest;
    }
    return url;
  } catch {
    return url;
  }
}

export function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}
