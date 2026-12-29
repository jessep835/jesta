// Library catalogue: applications, games, indexed files/folders and custom shortcuts.
// Items are keyed by a stable `uid` so repeated discovery never duplicates records.

import { existsSync } from 'node:fs';
import type { Database } from '../db/database';
import { json } from '../db/database';
import type { Collection, FileCategory, IndexRoot, ItemKind, LibraryItem, LibraryPage, LibraryQuery, LibraryStats } from '../../shared/types';

export interface ItemUpsert {
  uid: string;
  kind: ItemKind;
  source: LibraryItem['source'];
  name: string;
  path: string;
  ext?: string;
  category?: FileCategory | null;
  size?: number;
  mtime?: number;
  rootId?: number | null;
  scanId?: number;
  meta?: Record<string, unknown>;
}

type ItemRow = {
  id: number; uid: string; kind: ItemKind; source: LibraryItem['source']; name: string; path: string; ext: string; category: FileCategory | null;
  size: number; mtime: number; hidden: number; favorite: number; launch_count: number; last_used: number; added_at: number; meta: string;
};

export const toItem = (r: ItemRow): LibraryItem => ({
  id: r.id,
  kind: r.kind,
  source: r.source,
  name: r.name,
  path: r.path,
  ext: r.ext,
  category: r.category,
  size: r.size,
  mtime: r.mtime,
  favorite: !!r.favorite,
  hidden: !!r.hidden,
  launchCount: r.launch_count,
  lastUsed: r.last_used,
  addedAt: r.added_at,
  meta: json(r.meta, {}),
});

/** Build an FTS5 MATCH expression with prefix matching for every token. */
export function ftsQuery(text: string): string | null {
  const tokens = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}_]+/u)
    .filter(Boolean)
    .slice(0, 8);
  if (!tokens.length) return null;
  return tokens.map((t) => `"${t.replace(/"/g, '')}"*`).join(' ');
}

export class LibraryStore {
  constructor(private db: Database) {}

  upsert(item: ItemUpsert): number {
    const now = Date.now();
    const existing = this.db.get<{ id: number; meta: string }>('SELECT id, meta FROM items WHERE uid = ?', item.uid);
    if (existing) {
      // Merge meta so user customisations (custom cover, args) survive rediscovery.
      const merged = { ...json<Record<string, unknown>>(existing.meta, {}), ...(item.meta ?? {}) };
      for (const keep of ['customCover', 'args', 'customName']) {
        const prev = json<Record<string, unknown>>(existing.meta, {})[keep];
        if (prev !== undefined) merged[keep] = prev;
      }
      const prevName = json<Record<string, unknown>>(existing.meta, {}).customName;
      this.db.run(
        'UPDATE items SET kind = ?, source = ?, name = ?, path = ?, ext = ?, category = ?, size = ?, mtime = ?, root_id = ?, scan_id = ?, meta = ? WHERE id = ?',
        item.kind, item.source, typeof prevName === 'string' ? prevName : item.name, item.path, item.ext ?? '', item.category ?? null, item.size ?? 0, item.mtime ?? 0,
        item.rootId ?? null, item.scanId ?? 0, JSON.stringify(merged), existing.id,
      );
      return existing.id;
    }
    return this.db.run(
      'INSERT INTO items(uid, kind, source, name, path, ext, category, size, mtime, root_id, scan_id, added_at, meta) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
      item.uid, item.kind, item.source, item.name, item.path, item.ext ?? '', item.category ?? null, item.size ?? 0, item.mtime ?? 0,
      item.rootId ?? null, item.scanId ?? 0, now, JSON.stringify(item.meta ?? {}),
    ).lastInsertRowid;
  }

  /** Fast path for bulk file indexing: only touches rows whose size/mtime changed. Returns number of new rows. */
  upsertFiles(rows: ItemUpsert[]): number {
    let added = 0;
    this.db.tx(() => {
      for (const r of rows) {
        const ex = this.db.get<{ id: number; size: number; mtime: number }>('SELECT id, size, mtime FROM items WHERE uid = ?', r.uid);
        if (ex) {
          if (ex.size === (r.size ?? 0) && ex.mtime === (r.mtime ?? 0)) this.db.run('UPDATE items SET scan_id = ? WHERE id = ?', r.scanId ?? 0, ex.id);
          else this.db.run('UPDATE items SET size = ?, mtime = ?, scan_id = ?, name = ?, path = ? WHERE id = ?', r.size ?? 0, r.mtime ?? 0, r.scanId ?? 0, r.name, r.path, ex.id);
        } else {
          this.upsert(r);
          added++;
        }
      }
    });
    return added;
  }

  get(id: number): LibraryItem | null {
    const r = this.db.get<ItemRow>('SELECT * FROM items WHERE id = ?', id);
    return r ? toItem(r) : null;
  }

  getByUid(uid: string): LibraryItem | null {
    const r = this.db.get<ItemRow>('SELECT * FROM items WHERE uid = ?', uid);
    return r ? toItem(r) : null;
  }

  query(q: LibraryQuery, showHidden = false): LibraryPage {
    const where: string[] = [];
    const params: (string | number)[] = [];
    let from = 'items i';
    if (!showHidden) where.push('i.hidden = 0');
    if (q.kinds?.length) {
      where.push(`i.kind IN (${q.kinds.map(() => '?').join(',')})`);
      params.push(...q.kinds);
    }
    if (q.categories?.length) {
      where.push(`i.category IN (${q.categories.map(() => '?').join(',')})`);
      params.push(...q.categories);
    }
    if (q.favoritesOnly) where.push('i.favorite = 1');
    if (q.collectionId) {
      from += ' JOIN collection_items ci ON ci.item_id = i.id';
      where.push('ci.collection_id = ?');
      params.push(q.collectionId);
    }
    const fts = q.text ? ftsQuery(q.text) : null;
    if (fts) {
      from += ' JOIN items_fts f ON f.rowid = i.id';
      where.push('items_fts MATCH ?');
      params.push(fts);
    }
    const order =
      q.sort === 'recent' ? 'i.last_used DESC, i.name COLLATE NOCASE'
        : q.sort === 'modified' ? 'i.mtime DESC'
          : q.sort === 'size' ? 'i.size DESC'
            : q.sort === 'frequent' ? 'i.launch_count DESC, i.last_used DESC'
              : q.sort === 'added' ? 'i.added_at DESC'
                : fts && !q.sort ? 'rank'
                  : 'i.name COLLATE NOCASE';
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = Number(this.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${from} ${whereSql}`, ...params)?.n ?? 0);
    const rows = this.db.all<ItemRow>(`SELECT i.* FROM ${from} ${whereSql} ORDER BY ${order} LIMIT ? OFFSET ?`, ...params, q.limit ?? 100, q.offset ?? 0);
    return { items: rows.map(toItem), total };
  }

  /** Candidate items for universal search: FTS on name/path. */
  searchCandidates(text: string, kinds: ItemKind[], limit = 80): LibraryItem[] {
    const fts = ftsQuery(text);
    if (!fts) return [];
    const rows = this.db.all<ItemRow>(
      `SELECT i.* FROM items_fts f JOIN items i ON i.id = f.rowid
       WHERE items_fts MATCH ? AND i.hidden = 0 AND i.kind IN (${kinds.map(() => '?').join(',')})
       ORDER BY (i.kind IN ('app','game')) DESC, bm25(items_fts, 10.0, 1.0) LIMIT ?`,
      fts, ...kinds, limit,
    );
    return rows.map(toItem);
  }

  /** All items of the given kinds (used for small sets like apps/games where in-memory fuzzy matching is affordable). */
  allOfKinds(kinds: ItemKind[], includeHidden = false): LibraryItem[] {
    return this.db
      .all<ItemRow>(`SELECT * FROM items WHERE kind IN (${kinds.map(() => '?').join(',')}) ${includeHidden ? '' : 'AND hidden = 0'} ORDER BY name COLLATE NOCASE`, ...kinds)
      .map(toItem);
  }

  recent(limit = 12, kinds?: ItemKind[]): LibraryItem[] {
    const k = kinds?.length ? `AND kind IN (${kinds.map(() => '?').join(',')})` : '';
    return this.db.all<ItemRow>(`SELECT * FROM items WHERE last_used > 0 AND hidden = 0 ${k} ORDER BY last_used DESC LIMIT ?`, ...(kinds ?? []), limit).map(toItem);
  }

  recordUse(id: number): void {
    this.db.run('UPDATE items SET launch_count = launch_count + 1, last_used = ? WHERE id = ?', Date.now(), id);
  }

  setFavorite(id: number, fav: boolean): void {
    this.db.run('UPDATE items SET favorite = ? WHERE id = ?', fav ? 1 : 0, id);
  }

  setHidden(id: number, hidden: boolean): void {
    this.db.run('UPDATE items SET hidden = ? WHERE id = ?', hidden ? 1 : 0, id);
  }

  rename(id: number, name: string): void {
    const it = this.get(id);
    if (!it) return;
    this.db.run('UPDATE items SET name = ?, meta = ? WHERE id = ?', name, JSON.stringify({ ...it.meta, customName: name }), id);
  }

  patchMeta(id: number, patch: Record<string, unknown>): void {
    const it = this.get(id);
    if (!it) return;
    const meta: Record<string, unknown> = { ...it.meta, ...patch };
    for (const [k, v] of Object.entries(patch)) if (v === undefined || v === null) delete meta[k];
    this.db.run('UPDATE items SET meta = ? WHERE id = ?', JSON.stringify(meta), id);
  }

  /**
   * Remove from JESTA's library only. Discovered items are hidden (so rediscovery won't resurrect them);
   * manual items are deleted outright. Never touches files on disk.
   */
  remove(id: number): void {
    const it = this.get(id);
    if (!it) return;
    if (it.source === 'manual') this.db.run('DELETE FROM items WHERE id = ?', id);
    else this.setHidden(id, true);
  }

  deleteByUid(uid: string): number | null {
    const row = this.db.get<{ id: number }>('SELECT id FROM items WHERE uid = ?', uid);
    if (!row) return null;
    this.db.run('DELETE FROM items WHERE id = ?', row.id);
    return row.id;
  }

  /** Delete items from a source that were not seen in the latest discovery pass. */
  pruneSource(source: LibraryItem['source'], kind: ItemKind, seenUids: Set<string>): number {
    const rows = this.db.all<{ id: number; uid: string }>('SELECT id, uid FROM items WHERE source = ? AND kind = ?', source, kind);
    let n = 0;
    this.db.tx(() => {
      for (const r of rows) {
        if (!seenUids.has(r.uid)) {
          this.db.run('DELETE FROM items WHERE id = ?', r.id);
          n++;
        }
      }
    });
    return n;
  }

  pruneRoot(rootId: number, scanId: number): number {
    return this.db.run('DELETE FROM items WHERE root_id = ? AND scan_id != ?', rootId, scanId).changes;
  }

  stats(): LibraryStats {
    const counts = Object.fromEntries(this.db.all<{ kind: string; n: number }>('SELECT kind, COUNT(*) AS n FROM items WHERE hidden = 0 GROUP BY kind').map((r) => [r.kind, Number(r.n)]));
    const byCategory = Object.fromEntries(
      this.db.all<{ category: string; n: number }>("SELECT category, COUNT(*) AS n FROM items WHERE hidden = 0 AND kind = 'file' GROUP BY category").map((r) => [r.category, Number(r.n)]),
    );
    const tracks = Number(this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM tracks')?.n ?? 0);
    return { apps: counts.app ?? 0, games: counts.game ?? 0, files: counts.file ?? 0, folders: counts.folder ?? 0, tracks, byCategory };
  }

  // ── index roots ───────────────────────────────────────────────────────
  roots(kind?: 'files' | 'media'): IndexRoot[] {
    const rows = this.db.all<{ id: number; path: string; kind: 'files' | 'media'; enabled: number; last_scan_at: number | null }>(
      kind ? 'SELECT * FROM index_roots WHERE kind = ? ORDER BY path' : 'SELECT * FROM index_roots ORDER BY kind, path',
      ...(kind ? [kind] : []),
    );
    return rows.map((r) => ({
      id: r.id,
      path: r.path,
      kind: r.kind,
      enabled: !!r.enabled,
      lastScanAt: r.last_scan_at,
      itemCount: Number(
        this.db.get<{ n: number }>(r.kind === 'media' ? 'SELECT COUNT(*) AS n FROM tracks WHERE root_id = ?' : 'SELECT COUNT(*) AS n FROM items WHERE root_id = ?', r.id)?.n ?? 0,
      ),
      exists: existsSync(r.path),
    }));
  }

  addRoot(path: string, kind: 'files' | 'media'): IndexRoot {
    const norm = path.replace(/[\\/]+$/, '');
    const existing = this.db.get<{ id: number }>('SELECT id FROM index_roots WHERE path = ? AND kind = ?', norm, kind);
    if (!existing) this.db.run('INSERT INTO index_roots(path, kind) VALUES (?, ?)', norm, kind);
    return this.roots(kind).find((r) => r.path === norm)!;
  }

  removeRoot(id: number): void {
    this.db.run('DELETE FROM index_roots WHERE id = ?', id);
  }

  setRootEnabled(id: number, enabled: boolean): void {
    this.db.run('UPDATE index_roots SET enabled = ? WHERE id = ?', enabled ? 1 : 0, id);
  }

  latestScanId(rootId: number): number {
    return Number(this.db.get<{ s: number }>('SELECT MAX(scan_id) AS s FROM items WHERE root_id = ?', rootId)?.s ?? 0);
  }

  markRootScanned(id: number): void {
    this.db.run('UPDATE index_roots SET last_scan_at = ? WHERE id = ?', Date.now(), id);
  }

  // ── collections ───────────────────────────────────────────────────────
  collections(scope: 'library' | 'games'): Collection[] {
    return this.db
      .all<{ id: number; name: string; scope: 'library' | 'games'; count: number }>(
        'SELECT c.id, c.name, c.scope, (SELECT COUNT(*) FROM collection_items ci WHERE ci.collection_id = c.id) AS count FROM collections c WHERE scope = ? ORDER BY name COLLATE NOCASE',
        scope,
      )
      .map((c) => ({ ...c, count: Number(c.count) }));
  }

  createCollection(name: string, scope: 'library' | 'games'): Collection {
    const id = this.db.run('INSERT INTO collections(name, scope, created_at) VALUES (?,?,?)', name.trim() || 'Collection', scope, Date.now()).lastInsertRowid;
    return { id, name, scope, count: 0 };
  }

  renameCollection(id: number, name: string): void {
    this.db.run('UPDATE collections SET name = ? WHERE id = ?', name, id);
  }

  deleteCollection(id: number): void {
    this.db.run('DELETE FROM collections WHERE id = ?', id);
  }

  addToCollection(collectionId: number, itemId: number): void {
    this.db.run('INSERT OR IGNORE INTO collection_items(collection_id, item_id, added_at) VALUES (?,?,?)', collectionId, itemId, Date.now());
  }

  removeFromCollection(collectionId: number, itemId: number): void {
    this.db.run('DELETE FROM collection_items WHERE collection_id = ? AND item_id = ?', collectionId, itemId);
  }
}
