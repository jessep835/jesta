import { describe, expect, it } from 'vitest';
import { WorkspaceStore, type StoredTab } from '../src/main/services/workspaces';
import { PinStore } from '../src/main/services/pins';
import { reopen, tempDb } from './helpers';

const tab = (id: string, url: string, position: number, extra: Partial<StoredTab> = {}): StoredTab => ({
  id, workspaceId: '', url, title: url, favicon: null, position, pinned: false, groupId: null, zoom: 0, lastAccessed: position, ...extra,
});

describe('WorkspaceStore', () => {
  it('creates a default workspace once', () => {
    const { db } = tempDb();
    const ws = new WorkspaceStore(db);
    const a = ws.ensureDefault();
    const b = ws.ensureDefault();
    expect(a.id).toBe(b.id);
    expect(ws.list()).toHaveLength(1);
  });

  it('persists tabs, groups and the active tab across restarts', () => {
    const { db, file } = tempDb();
    const ws = new WorkspaceStore(db);
    const w = ws.create('Study', '#7FA8E8', 'graduation-cap');
    const group = { id: 'g1', workspaceId: w.id, name: 'Reading', color: '#8FB79A', collapsed: false };
    ws.saveTabs(w.id, [tab('t1', 'https://a.com', 0, { workspaceId: w.id, pinned: true }), tab('t2', 'https://b.com', 1, { workspaceId: w.id, groupId: 'g1', zoom: 2 })], 't2', [group]);
    db.close();
    const again = new WorkspaceStore(reopen(file));
    const tabs = again.tabs(w.id);
    expect(tabs.map((t) => [t.id, t.url, t.pinned, t.groupId, t.zoom])).toEqual([
      ['t1', 'https://a.com', true, null, 0],
      ['t2', 'https://b.com', false, 'g1', 2],
    ]);
    expect(again.activeTabId(w.id)).toBe('t2');
    expect(again.groups(w.id)).toEqual([group]);
    expect(again.get(w.id)).toMatchObject({ name: 'Study', icon: 'graduation-cap', tabCount: 2 });
  });

  it('keeps each workspace’s tabs separate', () => {
    const { db } = tempDb();
    const ws = new WorkspaceStore(db);
    const a = ws.create('A', '#fff');
    const b = ws.create('B', '#000');
    ws.saveTabs(a.id, [tab('a1', 'https://a.com', 0)], 'a1', []);
    ws.saveTabs(b.id, [tab('b1', 'https://b.com', 0), tab('b2', 'https://c.com', 1)], 'b2', []);
    ws.saveTabs(a.id, [tab('a1', 'https://a2.com', 0)], 'a1', []);
    expect(ws.tabs(a.id).map((t) => t.url)).toEqual(['https://a2.com']);
    expect(ws.tabs(b.id).map((t) => t.url)).toEqual(['https://b.com', 'https://c.com']);
  });

  it('duplicates tabs, groups and pins with fresh ids', () => {
    const { db } = tempDb();
    const ws = new WorkspaceStore(db);
    const pins = new PinStore(db);
    const w = ws.create('Work', '#E2A55B');
    ws.saveTabs(w.id, [tab('t1', 'https://x.com', 0, { groupId: 'g1' })], 't1', [{ id: 'g1', workspaceId: w.id, name: 'G', color: '#fff', collapsed: true }]);
    pins.add(w.id, 'web', 'https://x.com', 'X', null);
    const copy = ws.duplicate(w.id);
    expect(copy.id).not.toBe(w.id);
    expect(copy.name).toMatch(/Work/);
    const copied = ws.tabs(copy.id);
    expect(copied).toHaveLength(1);
    expect(copied[0].id).not.toBe('t1');
    expect(copied[0].groupId).not.toBe('g1');
    expect(ws.groups(copy.id)[0]).toMatchObject({ name: 'G', collapsed: true });
    expect(pins.list(copy.id).map((p) => p.target)).toEqual(['https://x.com']);
    // the original is untouched
    expect(ws.tabs(w.id)[0].id).toBe('t1');
  });

  it('renames, reorders, updates home config and deletes', () => {
    const { db } = tempDb();
    const ws = new WorkspaceStore(db);
    const a = ws.create('A', '#111');
    const b = ws.create('B', '#222');
    const c = ws.create('C', '#333');
    ws.update(b.id, { name: 'Bee', home: { showPinned: false, showContinue: true, showGames: true } });
    ws.reorder([c.id, a.id, b.id]);
    expect(ws.list().map((w) => w.name)).toEqual(['C', 'A', 'Bee']);
    expect(ws.get(b.id)!.home).toEqual({ showPinned: false, showContinue: true, showGames: true });
    ws.saveTabs(a.id, [tab('x', 'https://x.com', 0)], 'x', []);
    ws.delete(a.id);
    expect(ws.get(a.id)).toBeUndefined();
    expect(db.all('SELECT * FROM tabs WHERE workspace_id = ?', a.id)).toEqual([]);
  });

  it('keeps a stack of closed tabs per workspace', () => {
    const { db } = tempDb();
    const ws = new WorkspaceStore(db);
    const w = ws.create('W', '#fff');
    ws.pushClosed(w.id, 'https://1.com', 'One', null, 0);
    ws.pushClosed(w.id, 'https://2.com', 'Two', null, 1);
    expect(ws.closedCount(w.id)).toBe(2);
    expect(ws.popClosed(w.id)?.url).toBe('https://2.com');
    expect(ws.popClosed(w.id)?.url).toBe('https://1.com');
    expect(ws.popClosed(w.id)).toBeNull();
  });
});

describe('PinStore', () => {
  it('adds without duplicates, reorders and removes per scope', () => {
    const { db } = tempDb();
    const pins = new PinStore(db);
    const a = pins.add('home', 'web', 'https://a.com', 'A', null);
    pins.add('home', 'web', 'https://a.com', 'A again', null);
    const b = pins.add('home', 'app', '12', 'App', null);
    pins.add('ws1', 'web', 'https://a.com', 'A', null);
    expect(pins.list('home')).toHaveLength(2);
    pins.reorder('home', [b.id, a.id]);
    expect(pins.list('home').map((p) => p.id)).toEqual([b.id, a.id]);
    pins.removeForItem(12);
    expect(pins.list('home').map((p) => p.id)).toEqual([a.id]);
    pins.rename(a.id, 'Renamed');
    expect(pins.list('home')[0].title).toBe('Renamed');
    expect(pins.scopeOf(a.id)).toBe('home');
    expect(pins.list('ws1')).toHaveLength(1);
  });
});
