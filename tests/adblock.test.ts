import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '.' }, ipcMain: { handle: vi.fn() }, net: { fetch: vi.fn() } }));

import { FiltersEngine } from '@ghostery/adblocker';
import { AdBlocker, siteOf } from '../src/main/services/adblock';

function blocker(allow: string[] = [], on = true) {
  const settings = { get: (k: string) => (k === 'privacy.blockAds' ? on : allow) } as never;
  const seen: number[] = [];
  const b = new AdBlocker(settings, (_id, n) => seen.push(n));
  (b as unknown as { engine: FiltersEngine }).engine = FiltersEngine.parse('||ads.example.net^\n||track.example.org^$third-party');
  return { b, seen };
}
const req = (url: string, top: string, resourceType = 'script') => ({ id: 1, url, resourceType, referrer: top, webContentsId: 7, webContents: { getURL: () => top } }) as never;

describe('ad and tracker blocking', () => {
  it('blocks listed ad and tracker requests and counts them per tab', () => {
    const { b, seen } = blocker();
    expect(b.check(req('https://ads.example.net/banner.js', 'https://news.example.com/'))).toEqual({ cancel: true });
    expect(b.check(req('https://track.example.org/pixel.gif', 'https://news.example.com/', 'image'))).toEqual({ cancel: true });
    expect(b.check(req('https://cdn.example.com/app.js', 'https://news.example.com/'))).toBeNull();
    expect(seen).toEqual([1, 2]);
    b.resetTab(7);
    expect(b.stats.perTab.get(7)).toBeUndefined();
  });

  it('never blocks the page itself', () => {
    expect(blocker().b.check(req('https://ads.example.net/', 'https://ads.example.net/', 'mainFrame'))).toBeNull();
  });

  it('respects the per-site allow list and the master switch', () => {
    expect(blocker(['news.example.com']).b.check(req('https://ads.example.net/x.js', 'https://www.news.example.com/'))).toBeNull();
    expect(blocker([], false).b.check(req('https://ads.example.net/x.js', 'https://news.example.com/'))).toBeNull();
  });

  it('normalises sites', () => {
    expect(siteOf('https://WWW.Example.com/a?b')).toBe('example.com');
    expect(siteOf('not a url')).toBe('');
  });
});
