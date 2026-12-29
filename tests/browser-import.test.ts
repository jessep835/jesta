import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { chromiumTime, countBookmarks, detectSources, parseChromiumBookmarks, readSource } from '../src/main/services/browser-import';

// 2025-01-01T00:00:00Z in Chromium time (µs since 1601).
const T = (BigInt(Date.UTC(2025, 0, 1)) + 11644473600000n) * 1000n;

function fakeEnv() {
  const root = mkdtempSync(join(tmpdir(), 'jesta-imp-'));
  const local = join(root, 'Local'), roaming = join(root, 'Roaming');
  const chrome = join(local, 'Google', 'Chrome', 'User Data');
  mkdirSync(join(chrome, 'Default'), { recursive: true });
  writeFileSync(join(chrome, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Work' } } } }));
  writeFileSync(join(chrome, 'Default', 'Bookmarks'), JSON.stringify({
    roots: {
      bookmark_bar: { type: 'folder', name: 'Bookmarks bar', children: [
        { type: 'url', name: 'Example', url: 'https://example.com/', date_added: String(T) },
        { type: 'url', name: 'Bad', url: 'javascript:alert(1)' },
        { type: 'folder', name: 'News', children: [{ type: 'url', name: 'BBC', url: 'https://bbc.co.uk/' }] },
      ] },
      other: { type: 'folder', name: 'Other', children: [] },
    },
  }));
  const h = new DatabaseSync(join(chrome, 'Default', 'History'));
  h.exec('CREATE TABLE urls (id INTEGER PRIMARY KEY, url TEXT, title TEXT, last_visit_time INTEGER, hidden INTEGER DEFAULT 0)');
  h.prepare('INSERT INTO urls (url, title, last_visit_time) VALUES (?,?,?)').run('https://example.com/a', 'A page', T);
  h.prepare('INSERT INTO urls (url, title, last_visit_time, hidden) VALUES (?,?,?,1)').run('https://hidden.example/', 'x', T);
  h.close();

  const ff = join(roaming, 'Mozilla', 'Firefox', 'Profiles', 'abcd1234.default-release');
  mkdirSync(ff, { recursive: true });
  const p = new DatabaseSync(join(ff, 'places.sqlite'));
  p.exec(`CREATE TABLE moz_places (id INTEGER PRIMARY KEY, url TEXT, title TEXT, last_visit_date INTEGER, hidden INTEGER DEFAULT 0);
          CREATE TABLE moz_bookmarks (id INTEGER PRIMARY KEY, type INTEGER, fk INTEGER, parent INTEGER, position INTEGER, title TEXT, dateAdded INTEGER);
          INSERT INTO moz_places VALUES (1, 'https://mozilla.org/', 'Mozilla', ${Date.UTC(2025, 0, 2) * 1000}, 0);
          INSERT INTO moz_bookmarks VALUES (1, 2, NULL, 0, 0, '', 0), (2, 2, NULL, 1, 0, 'toolbar', 0), (3, 1, 1, 2, 0, 'Mozilla', ${Date.UTC(2025, 0, 2) * 1000});`);
  p.close();
  return { LOCALAPPDATA: local, APPDATA: roaming } as NodeJS.ProcessEnv;
}

describe('importing from other browsers', () => {
  it('converts Chromium timestamps', () => {
    expect(chromiumTime(T)).toBe(Date.UTC(2025, 0, 1));
    expect(chromiumTime(0)).toBe(0);
  });

  it('finds Chrome and Firefox profiles with their names', () => {
    const s = detectSources(fakeEnv());
    expect(s.map((x) => [x.browser, x.profileName])).toEqual([['chrome', 'Work'], ['firefox', 'default-release']]);
  });

  it('reads Chrome bookmarks (dropping unsafe links) and visible history', () => {
    const [chrome] = detectSources(fakeEnv());
    const r = readSource(chrome, { bookmarks: true, history: true });
    expect(countBookmarks(r.bookmarks)).toBe(2);
    expect(r.bookmarks[0].children?.[1]).toMatchObject({ title: 'News', children: [{ url: 'https://bbc.co.uk/' }] });
    expect(r.history).toEqual([{ url: 'https://example.com/a', title: 'A page', visitedAt: Date.UTC(2025, 0, 1) }]);
  });

  it('reads Firefox bookmarks and history', () => {
    const ff = detectSources(fakeEnv())[1];
    const r = readSource(ff, { bookmarks: true, history: true });
    expect(r.bookmarks).toEqual([{ title: 'toolbar', children: [{ title: 'Mozilla', url: 'https://mozilla.org/', addedAt: Date.UTC(2025, 0, 2) }] }]);
    expect(r.history[0]).toMatchObject({ url: 'https://mozilla.org/', visitedAt: Date.UTC(2025, 0, 2) });
  });

  it('ignores a corrupt bookmarks file root', () => {
    expect(parseChromiumBookmarks('{}')).toEqual([]);
  });
});
