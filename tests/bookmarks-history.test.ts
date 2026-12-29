import { describe, expect, it } from 'vitest';
import { BookmarkStore, parseNetscapeBookmarks } from '../src/main/services/bookmarks';
import { HistoryStore } from '../src/main/services/history';
import { tempDb } from './helpers';

const NETSCAPE = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
  <DT><H3 ADD_DATE="1600000000">Bookmarks bar</H3>
  <DL><p>
    <DT><A HREF="https://example.com/" ADD_DATE="1600000001">Example &amp; Co</A>
    <DT><H3>Dev</H3>
    <DL><p>
      <DT><A HREF="https://developer.mozilla.org/">MDN</A>
      <DT><A HREF="javascript:alert(1)">Bad</A>
    </DL><p>
  </DL><p>
  <DT><A HREF="https://news.ycombinator.com/">HN</A>
</DL><p>`;

describe('bookmarks', () => {
  it('parses Netscape bookmark files with nested folders and entities', () => {
    const tree = parseNetscapeBookmarks(NETSCAPE);
    expect(tree[0]).toMatchObject({ kind: 'folder', title: 'Bookmarks bar' });
    const bar = tree[0] as Extract<(typeof tree)[0], { kind: 'folder' }>;
    expect(bar.children[0]).toMatchObject({ kind: 'bookmark', title: 'Example & Co', url: 'https://example.com/' });
    expect(tree[1]).toMatchObject({ kind: 'bookmark', title: 'HN' });
  });

  it('imports (skipping unsafe and duplicate URLs) and exports round-trip', () => {
    const { db } = tempDb();
    const bm = new BookmarkStore(db);
    expect(bm.importNetscape(NETSCAPE)).toBe(3);
    expect(bm.importNetscape(NETSCAPE)).toBe(0);
    const all = bm.list();
    expect(all.some((b) => b.url?.startsWith('javascript:'))).toBe(false);
    const html = bm.exportNetscape();
    expect(html).toContain('NETSCAPE-Bookmark-file-1');
    expect(html).toContain('Example &amp; Co');
    const { db: db2 } = tempDb();
    const bm2 = new BookmarkStore(db2);
    expect(bm2.importNetscape(html)).toBe(3);
    expect(bm2.list().filter((b) => b.kind === 'folder').map((b) => b.title)).toEqual(expect.arrayContaining(['Bookmarks bar', 'Dev']));
    expect(bm.list().filter((b) => b.kind === 'folder' && b.title.startsWith('Imported'))).toHaveLength(1);
  });

  it('moves bookmarks between folders and prevents cycles', () => {
    const { db } = tempDb();
    const bm = new BookmarkStore(db);
    const f1 = bm.add({ kind: 'folder', title: 'One' });
    const f2 = bm.add({ kind: 'folder', title: 'Two', parentId: f1.id });
    const b = bm.add({ title: 'Site', url: 'https://site.com' });
    bm.move(b.id, f2.id, 0);
    expect(bm.get(b.id)!.parentId).toBe(f2.id);
    expect(() => bm.move(f1.id, f2.id, 0)).toThrow(/itself/);
    expect(() => bm.move(b.id, b.id, 0)).toThrow();
    expect(bm.findByUrl('https://site.com')?.id).toBe(b.id);
    bm.remove(f1.id);
    expect(bm.list()).toEqual([]);
  });

  it('reorders siblings by index', () => {
    const { db } = tempDb();
    const bm = new BookmarkStore(db);
    const a = bm.add({ title: 'A', url: 'https://a.com' });
    const b = bm.add({ title: 'B', url: 'https://b.com' });
    const c = bm.add({ title: 'C', url: 'https://c.com' });
    bm.move(c.id, null, 0);
    expect(bm.list().sort((x, y) => x.position - y.position).map((x) => x.id)).toEqual([c.id, a.id, b.id]);
  });
});

describe('history', () => {
  it('records visits, merges quick revisits and searches', () => {
    const { db } = tempDb();
    const h = new HistoryStore(db);
    const t0 = Date.UTC(2026, 5, 1, 12);
    h.addVisit('https://a.com/', 'Alpha', null, t0);
    h.addVisit('https://a.com/', 'Alpha', null, t0 + 60_000);
    h.addVisit('https://b.com/', 'Beta docs', null, t0 + 120_000);
    h.addVisit('https://a.com/', 'Alpha', null, t0 + 3 * 3600_000);
    const all = h.query();
    expect(all.map((e) => e.url)).toEqual(['https://a.com/', 'https://b.com/', 'https://a.com/']);
    expect(h.query('docs').map((e) => e.url)).toEqual(['https://b.com/']);
    expect(h.query('', t0 + 120_000).map((e) => e.url)).toEqual(['https://a.com/']);
    expect(h.query('100%_').length).toBe(0);
    const stats = h.urlStats('alpha');
    expect(stats[0]).toMatchObject({ url: 'https://a.com/' });
    expect(stats[0].visits).toBeGreaterThanOrEqual(2);
  });

  it('removes entries and clears ranges', () => {
    const { db } = tempDb();
    const h = new HistoryStore(db);
    const now = Date.now();
    h.addVisit('https://old.com/', 'Old', null, now - 10 * 86400_000);
    h.addVisit('https://new.com/', 'New', null, now - 1000);
    h.clear(now - 3600_000);
    expect(h.query().map((e) => e.url)).toEqual(['https://old.com/']);
    h.remove(h.query().map((e) => e.id));
    expect(h.query()).toEqual([]);
  });
});
