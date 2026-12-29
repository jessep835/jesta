import { describe, expect, it } from 'vitest';
import { MIGRATIONS } from '../src/main/db/migrations';
import { LibraryStore, ftsQuery } from '../src/main/services/library';
import { MediaStore, albumKey } from '../src/main/services/media';
import { reopen, tempDb } from './helpers';

describe('Database', () => {
  it('applies every migration and records the schema version', () => {
    const { db } = tempDb();
    const version = db.get<{ user_version: number }>('PRAGMA user_version')!.user_version;
    expect(version).toBe(MIGRATIONS[MIGRATIONS.length - 1].version);
    const tables = db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type IN ('table')").map((r) => r.name);
    for (const t of ['settings', 'workspaces', 'tabs', 'pins', 'bookmarks', 'history', 'downloads', 'items', 'items_fts', 'tracks', 'playlists', 'collections', 'search_picks']) expect(tables).toContain(t);
  });

  it('is idempotent when reopened', () => {
    const { db, file } = tempDb();
    db.run("INSERT INTO settings(key, value) VALUES ('k', '1')");
    db.close();
    const again = reopen(file);
    expect(again.get<{ value: string }>("SELECT value FROM settings WHERE key = 'k'")?.value).toBe('1');
  });

  it('rolls back failed transactions, including nested ones', () => {
    const { db } = tempDb();
    expect(() =>
      db.tx(() => {
        db.run("INSERT INTO settings(key, value) VALUES ('a', '1')");
        db.tx(() => db.run("INSERT INTO settings(key, value) VALUES ('b', '2')"));
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(db.all('SELECT * FROM settings')).toEqual([]);
    db.tx(() => {
      db.run("INSERT INTO settings(key, value) VALUES ('c', '3')");
      try {
        db.tx(() => {
          db.run("INSERT INTO settings(key, value) VALUES ('d', '4')");
          throw new Error('inner');
        });
      } catch {
        /* inner rolled back only */
      }
    });
    expect(db.all<{ key: string }>('SELECT key FROM settings').map((r) => r.key)).toEqual(['c']);
  });
});

describe('LibraryStore', () => {
  const file = (name: string, extra: Partial<Parameters<LibraryStore['upsert']>[0]> = {}) => ({
    uid: `file:c:/docs/${name}`.toLowerCase(), kind: 'file' as const, source: 'index' as const, name, path: `C:/docs/${name}`, ext: name.split('.').pop(), category: 'document' as const, size: 100, mtime: 1, ...extra,
  });

  it('upserts by uid and preserves user customisations on rediscovery', () => {
    const { db } = tempDb();
    const lib = new LibraryStore(db);
    const id = lib.upsert({ uid: 'steam:1', kind: 'game', source: 'steam', name: 'Game', path: 'D:/g', meta: { appId: '1' } });
    lib.patchMeta(id, { customCover: 'C:/cover.png', args: '-x' });
    lib.rename(id, 'My Game');
    const again = lib.upsert({ uid: 'steam:1', kind: 'game', source: 'steam', name: 'Game', path: 'D:/g', meta: { appId: '1', lastPlayed: 5 } });
    expect(again).toBe(id);
    const it = lib.get(id)!;
    expect(it.name).toBe('My Game');
    expect(it.meta).toMatchObject({ appId: '1', lastPlayed: 5, customCover: 'C:/cover.png', args: '-x' });
  });

  it('finds items through full-text search with prefixes', () => {
    const { db } = tempDb();
    const lib = new LibraryStore(db);
    lib.upsertFiles([file('Quarterly Report.docx'), file('holiday photos.zip', { category: 'archive' }), file('notes.txt')]);
    expect(lib.query({ text: 'quart' }).items.map((i) => i.name)).toEqual(['Quarterly Report.docx']);
    expect(lib.query({ text: 'report quarterly' }).total).toBe(1);
    expect(lib.query({ categories: ['archive'] }).items.map((i) => i.name)).toEqual(['holiday photos.zip']);
    expect(lib.query({ sort: 'name' }).items.map((i) => i.name)).toEqual(['holiday photos.zip', 'notes.txt', 'Quarterly Report.docx']);
  });

  it('sanitises FTS syntax from user input', () => {
    expect(ftsQuery('   ')).toBeNull();
    const q = ftsQuery('a"b OR (c*')!;
    expect(q).not.toMatch(/\(|OR c/);
    const { db } = tempDb();
    const lib = new LibraryStore(db);
    expect(() => lib.query({ text: '"unbalanced (quote' })).not.toThrow();
  });

  it('removing hides discovered items without deleting the file, but deletes manual items', () => {
    const { db } = tempDb();
    const lib = new LibraryStore(db);
    const idx = lib.upsert(file('a.txt'));
    const manual = lib.upsert({ uid: 'manual:x', kind: 'app', source: 'manual', name: 'X', path: 'C:/x.exe' });
    lib.remove(idx);
    lib.remove(manual);
    expect(lib.get(idx)?.hidden).toBe(true);
    expect(lib.get(manual)).toBeNull();
    expect(lib.query({}).total).toBe(0);
    expect(lib.query({}, true).total).toBe(1);
    // a rescan must not resurrect a hidden item
    lib.upsert(file('a.txt'));
    expect(lib.get(idx)?.hidden).toBe(true);
  });

  it('prunes items that disappeared from a root after a scan', () => {
    const { db } = tempDb();
    const lib = new LibraryStore(db);
    const root = lib.addRoot('C:/docs', 'files');
    lib.upsertFiles([file('keep.txt', { rootId: root.id, scanId: 1 }), file('gone.txt', { rootId: root.id, scanId: 1 })]);
    lib.upsertFiles([file('keep.txt', { rootId: root.id, scanId: 2 })]);
    expect(lib.pruneRoot(root.id, 2)).toBe(1);
    expect(lib.query({}).items.map((i) => i.name)).toEqual(['keep.txt']);
  });

  it('records use, favourites and collections', () => {
    const { db } = tempDb();
    const lib = new LibraryStore(db);
    const a = lib.upsert(file('a.txt'));
    const b = lib.upsert(file('b.txt'));
    lib.recordUse(b);
    lib.recordUse(b);
    lib.setFavorite(a, true);
    expect(lib.query({ sort: 'frequent' }).items[0].id).toBe(b);
    expect(lib.get(b)!.launchCount).toBe(2);
    expect(lib.query({ favoritesOnly: true }).items.map((i) => i.id)).toEqual([a]);
    const col = lib.createCollection('Work', 'library');
    lib.addToCollection(col.id, a);
    lib.addToCollection(col.id, a);
    expect(lib.collections('library')).toEqual([{ ...col, count: 1 }]);
    expect(lib.query({ collectionId: col.id }).items.map((i) => i.id)).toEqual([a]);
    lib.deleteCollection(col.id);
    expect(lib.get(a)).not.toBeNull();
  });

  it('reports stats by kind and category', () => {
    const { db } = tempDb();
    const lib = new LibraryStore(db);
    lib.upsertFiles([file('a.docx'), file('b.png', { category: 'image' })]);
    lib.upsert({ uid: 'app:1', kind: 'app', source: 'startmenu', name: 'App', path: 'C:/a.lnk' });
    const s = lib.stats();
    expect(s).toMatchObject({ apps: 1, files: 2, games: 0 });
    expect(s.byCategory).toMatchObject({ document: 1, image: 1 });
  });
});

describe('MediaStore', () => {
  // Tracks belong to a music root (foreign key), so each test registers one first.
  const withRoot = () => {
    const { db } = tempDb();
    new LibraryStore(db).addRoot('C:/music', 'media');
    return db;
  };
  const track = (title: string, extra: Record<string, unknown> = {}) => ({
    path: `C:/music/${title}.mp3`, rootId: 1, scanId: 1, title, artist: 'Artist', album: 'Album', albumArtist: 'Artist', genre: '', trackNo: 1, discNo: 1, duration: 200, year: 2020, artKey: null, size: 1, mtime: 1, ...extra,
  });

  it('groups tracks into albums and artists', () => {
    const db = withRoot();
    const m = new MediaStore(db);
    m.upsert(track('One', { trackNo: 2 }));
    m.upsert(track('Two', { trackNo: 1 }));
    m.upsert(track('Other', { album: 'Second', artist: 'B', albumArtist: 'B' }));
    expect(m.albums().map((a) => a.name).sort()).toEqual(['Album', 'Second']);
    expect(m.artists().find((a) => a.name === 'Artist')).toMatchObject({ trackCount: 2, albumCount: 1 });
    expect(m.tracks({ album: albumKey('Artist', 'Album') }).map((t) => t.title)).toEqual(['Two', 'One']);
    expect(m.tracks({ text: 'oth' }).map((t) => t.title)).toEqual(['Other']);
  });

  it('manages playlists, favourites and plays', () => {
    const db = withRoot();
    const m = new MediaStore(db);
    const a = m.upsert(track('A'));
    const b = m.upsert(track('B'));
    const p = m.createPlaylist('Mix', [b, a]);
    expect(m.tracks({ playlistId: p.id }).map((t) => t.id)).toEqual([b, a]);
    m.removeFromPlaylist(p.id, b);
    expect(m.playlists()[0]).toMatchObject({ name: 'Mix', trackCount: 1 });
    m.setFavorite(a, true);
    m.recordPlay(b);
    expect(m.tracks({ favoritesOnly: true }).map((t) => t.id)).toEqual([a]);
    expect(m.tracks({ recent: true }).map((t) => t.id)).toEqual([b]);
  });

  it('updates in place by path and prunes missing files', () => {
    const db = withRoot();
    const m = new MediaStore(db);
    const id = m.upsert(track('A'));
    expect(m.upsert(track('A', { title: 'A (Remaster)', scanId: 2 }))).toBe(id);
    m.upsert(track('Gone'));
    expect(m.pruneRoot(1, 2)).toBe(1);
    expect(m.tracks().map((t) => t.title)).toEqual(['A (Remaster)']);
  });
});
