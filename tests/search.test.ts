import { describe, expect, it } from 'vitest';
import { SearchService } from '../src/main/services/search';
import { LibraryStore } from '../src/main/services/library';
import { MediaStore } from '../src/main/services/media';
import { BookmarkStore } from '../src/main/services/bookmarks';
import { HistoryStore } from '../src/main/services/history';
import { WorkspaceStore } from '../src/main/services/workspaces';
import { SettingsStore } from '../src/main/services/settings';
import type { TabState } from '../src/shared/types';
import { tempDb } from './helpers';

function setup(tabs: Partial<TabState>[] = []) {
  const { db } = tempDb();
  const library = new LibraryStore(db);
  const media = new MediaStore(db);
  const bookmarks = new BookmarkStore(db);
  const history = new HistoryStore(db);
  const workspaces = new WorkspaceStore(db);
  const settings = new SettingsStore(db);
  const search = new SearchService({ db, library, media, bookmarks, history, workspaces, settings, openTabs: () => tabs as TabState[] });
  return { db, library, media, bookmarks, history, workspaces, settings, search };
}

describe('SearchService', () => {
  it('returns nothing for an empty query', () => {
    expect(setup().search.query('   ').results).toEqual([]);
  });

  it('searches across apps, games, files, bookmarks, history, music, workspaces, settings and commands', () => {
    const s = setup([{ id: 't1', url: 'https://github.com/x', title: 'Pull requests', workspaceId: 'w' }]);
    s.library.upsert({ uid: 'app:code', kind: 'app', source: 'startmenu', name: 'Visual Studio Code', path: 'C:/code.lnk' });
    s.library.upsert({ uid: 'steam:424242', kind: 'game', source: 'steam', name: 'Skyline Drift', path: 'D:/wf', meta: { appId: '424242' } });
    s.library.upsertFiles([{ uid: 'file:c:/d/budget.xlsx', kind: 'file', source: 'index', name: 'Budget 2026.xlsx', path: 'C:/d/Budget 2026.xlsx', ext: 'xlsx', category: 'spreadsheet' }]);
    s.bookmarks.add({ title: 'Rust Book', url: 'https://doc.rust-lang.org/book/' });
    s.history.addVisit('https://news.example.com/', 'Morning News', null);
    const musicRoot = s.library.addRoot('C:/m', 'media');
    s.media.upsert({ path: 'C:/m/a.mp3', rootId: musicRoot.id, scanId: 1, title: 'Clair de Lune', artist: 'Debussy', album: 'Suite', albumArtist: 'Debussy', genre: '', trackNo: 1, discNo: 1, duration: 300, year: 1905, artKey: null, size: 1, mtime: 1 });
    s.workspaces.create('Research', '#fff');

    const first = (q: string) => s.search.query(q).results[0];
    expect(first('vscode')).toMatchObject({ category: 'app', title: 'Visual Studio Code', action: { type: 'launch-item' } });
    expect(first('skyl')).toMatchObject({ category: 'game', title: 'Skyline Drift' });
    expect(s.search.query('budget').results.some((r) => r.category === 'file' && r.title === 'Budget 2026.xlsx')).toBe(true);
    expect(s.search.query('rust book').results.some((r) => r.category === 'bookmark')).toBe(true);
    expect(s.search.query('morning news').results.some((r) => r.category === 'history')).toBe(true);
    expect(s.search.query('clair').results.some((r) => r.category === 'media' && r.action.type === 'play-track')).toBe(true);
    expect(s.search.query('research').results.some((r) => r.category === 'workspace')).toBe(true);
    expect(s.search.query('pull requests').results.some((r) => r.category === 'tab' && r.action.type === 'activate-tab')).toBe(true);
    expect(s.search.query('keyboard shortcuts').results.some((r) => r.category === 'setting')).toBe(true);
    expect(s.search.query('new private window').results.some((r) => r.category === 'command')).toBe(true);
  });

  it('puts a typed URL first and always offers a web search', () => {
    const s = setup();
    const r = s.search.query('example.com').results;
    expect(r[0]).toMatchObject({ category: 'web', action: { type: 'navigate', url: 'https://example.com' } });
    const q = s.search.query('zzqx unmatched words').results;
    expect(q[q.length - 1]).toMatchObject({ category: 'web', action: { type: 'search-web', engineId: 'duckduckgo' } });
  });

  it('respects scopes and source settings', () => {
    const s = setup();
    s.library.upsert({ uid: 'app:notes', kind: 'app', source: 'startmenu', name: 'Notes', path: 'C:/n.lnk' });
    s.library.upsertFiles([{ uid: 'file:c:/notes.txt', kind: 'file', source: 'index', name: 'notes.txt', path: 'C:/notes.txt', ext: 'txt', category: 'document' }]);
    expect(s.search.query('notes', 'files').results.every((r) => r.category === 'file' || r.category === 'folder')).toBe(true);
    expect(s.search.query('notes', 'apps').results.every((r) => r.category === 'app')).toBe(true);
    s.settings.set('search.includeFiles', false);
    expect(s.search.query('notes').results.some((r) => r.category === 'file')).toBe(false);
  });

  it('learns from picks so a chosen result ranks first next time', () => {
    const s = setup();
    const a = s.library.upsert({ uid: 'app:photos', kind: 'app', source: 'startmenu', name: 'Photos', path: 'C:/p.lnk' });
    const b = s.library.upsert({ uid: 'app:photoshop', kind: 'app', source: 'startmenu', name: 'Photoshop', path: 'C:/ps.lnk' });
    expect(s.search.query('photo').results[0].id).toBe(`item:${a}`);
    for (let i = 0; i < 3; i++) s.search.recordPick('photo', `item:${b}`);
    expect(s.search.query('photo').results[0].id).toBe(`item:${b}`);
    expect(s.search.recentQueries()).toEqual(['photo']);
  });

  it('hides library items the user removed', () => {
    const s = setup();
    const id = s.library.upsert({ uid: 'app:junk', kind: 'app', source: 'startmenu', name: 'Junkware', path: 'C:/j.lnk' });
    expect(s.search.query('junkware').results.some((r) => r.id === `item:${id}`)).toBe(true);
    s.library.remove(id);
    s.search.invalidate();
    expect(s.search.query('junkware').results.some((r) => r.id === `item:${id}`)).toBe(false);
  });

  it('includes user-defined search engines', () => {
    const s = setup();
    s.settings.set('browser.customEngines', [{ id: 'c1', name: 'Docs', url: 'https://docs.example/?q=%s', keyword: 'd' }]);
    expect(s.search.engines().map((e) => e.id)).toContain('c1');
  });
});
