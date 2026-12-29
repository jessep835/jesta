import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ nativeTheme: { shouldUseDarkColors: true }, net: { fetch: vi.fn() } }));

import { jestaSearchUrl, parseResultsUrl, resultsCss, searchParams, withFilters, type WebSearchPrefs } from '../src/shared/jesta-search';
import { BUILTIN_ENGINES, classifyInput, isLocalHost } from '../src/shared/omnibox';
import { parseSuggestions } from '../src/main/services/web-search';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';

const prefs: WebSearchPrefs = { safe: 'moderate', region: '', newTab: false, favicons: true, fullUrls: false, infinite: false, instantAnswers: true, autoloadImages: true, matchTheme: true };
const dark = { dark: true, accent: '#E2A55B' };

describe('JESTA Search addresses', () => {
  it('is the default engine, with keyword j', () => {
    expect(DEFAULT_SETTINGS['browser.searchEngine']).toBe('jesta');
    const r = classifyInput('j how do tides work', BUILTIN_ENGINES, 'google');
    expect(r).toMatchObject({ kind: 'search', query: 'how do tides work', engine: { id: 'jesta' } });
  });

  it('builds a results address with JESTA’s settings and theme', () => {
    const u = new URL(jestaSearchUrl('rainbows & light', prefs, dark));
    expect(u.origin).toBe('https://duckduckgo.com');
    expect(u.searchParams.get('q')).toBe('rainbows & light');
    expect(Object.fromEntries(u.searchParams)).toMatchObject({ t: 'jesta', kp: '-1', kae: 'd', k7: '101113', kx: 'E2A55B', kt: 'Segoe UI', kz: '1', kn: '-1' });
    expect(u.searchParams.has('kl')).toBe(false);
  });

  it('never removes DuckDuckGo’s branding or ads', () => {
    const p = searchParams({ ...prefs, safe: 'off' }, dark);
    for (const k of ['ko', 'kr', 'k1', 'k4']) expect(p).not.toHaveProperty(k);
    const css = resultsCss(dark);
    expect(css).not.toMatch(/display:\s*none|visibility:\s*hidden/);
  });

  it('maps SafeSearch, region and theme choices', () => {
    expect(searchParams({ ...prefs, safe: 'strict' }, dark).kp).toBe('1');
    expect(searchParams({ ...prefs, safe: 'off' }, dark).kp).toBe('-2');
    expect(searchParams({ ...prefs, region: 'uk-en' }, dark).kl).toBe('uk-en');
    expect(searchParams({ ...prefs, region: 'xx-evil' }, dark).kl).toBeUndefined();
    expect(searchParams({ ...prefs, matchTheme: false }, dark).k7).toBeUndefined();
    expect(searchParams(prefs, { dark: false, accent: '#A86A1E' })).toMatchObject({ kae: '-1', kx: 'A86A1E' });
  });

  it('recognises results pages and changes their filters', () => {
    const url = jestaSearchUrl('tides', { ...prefs, safe: 'strict' }, dark);
    expect(parseResultsUrl(url)).toEqual({ query: 'tides', safe: 'strict', time: '' });
    const week = withFilters(url, { time: 'w', safe: 'off' });
    expect(parseResultsUrl(week)).toEqual({ query: 'tides', safe: 'off', time: 'w' });
    expect(parseResultsUrl(withFilters(week, { time: '' }))?.time).toBe('');
    expect(parseResultsUrl('https://duckduckgo.com/settings')).toBeNull();
    expect(parseResultsUrl('https://duckduckgo.com.evil.example/?q=x')).toBeNull();
    expect(parseResultsUrl('http://duckduckgo.com/?q=x')).toBeNull();
  });
});

describe('search suggestions', () => {
  it('reads both suggestion formats and drops the typed text', () => {
    expect(parseSuggestions(['rainb', ['rainb', 'rainbow', 'rainbow six', 'rainbow']], 'rainb')).toEqual(['rainbow', 'rainbow six']);
    expect(parseSuggestions([{ phrase: 'tide times' }, { phrase: 42 }], 'tide')).toEqual(['tide times']);
    expect(parseSuggestions({ nope: true }, 'x')).toEqual([]);
  });
});

describe('HTTPS-only exceptions', () => {
  it('leaves this computer and the local network alone', () => {
    for (const h of ['localhost', 'app.localhost', 'printer', 'nas.local', 'site.test', '127.0.0.1', '10.1.2.3', '192.168.0.10', '172.20.0.1', '[::1]']) expect(isLocalHost(h), h).toBe(true);
    for (const h of ['example.com', '8.8.8.8', '172.32.0.1', 'neverssl.com']) expect(isLocalHost(h), h).toBe(false);
  });
});
