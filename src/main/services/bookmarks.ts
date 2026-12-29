import type { Database } from '../db/database';
import { newId } from './ids';
import type { Bookmark } from '../../shared/types';

interface BmRow { id: string; parent_id: string | null; kind: 'folder' | 'bookmark'; title: string; url: string | null; favicon: string | null; position: number; favorite: number; created_at: number }

const toBm = (r: BmRow): Bookmark => ({
  id: r.id,
  parentId: r.parent_id,
  kind: r.kind,
  title: r.title,
  url: r.url,
  favicon: r.favicon,
  position: r.position,
  favorite: !!r.favorite,
  createdAt: r.created_at,
});

export class BookmarkStore {
  constructor(private db: Database) {}

  list(): Bookmark[] {
    return this.db.all<BmRow>('SELECT * FROM bookmarks ORDER BY parent_id, position').map(toBm);
  }

  get(id: string): Bookmark | undefined {
    const r = this.db.get<BmRow>('SELECT * FROM bookmarks WHERE id = ?', id);
    return r ? toBm(r) : undefined;
  }

  findByUrl(url: string): Bookmark | undefined {
    const r = this.db.get<BmRow>("SELECT * FROM bookmarks WHERE kind = 'bookmark' AND url = ? LIMIT 1", url);
    return r ? toBm(r) : undefined;
  }

  add(input: { kind?: 'folder' | 'bookmark'; title: string; url?: string | null; parentId?: string | null; favicon?: string | null; favorite?: boolean; createdAt?: number }): Bookmark {
    const kind = input.kind ?? 'bookmark';
    if (kind === 'bookmark' && !input.url) throw new Error('Bookmark requires a URL');
    const parentId = input.parentId ?? null;
    if (parentId) {
      const parent = this.get(parentId);
      if (!parent || parent.kind !== 'folder') throw new Error('Parent must be a folder');
    }
    const pos = Number(this.db.get<{ p: number }>('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM bookmarks WHERE parent_id IS ?', parentId)?.p ?? 0);
    const id = newId('b');
    this.db.run(
      'INSERT INTO bookmarks(id, parent_id, kind, title, url, favicon, position, favorite, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      id, parentId, kind, input.title.trim() || (input.url ?? 'Untitled'), kind === 'bookmark' ? input.url! : null, input.favicon ?? null, pos, input.favorite ? 1 : 0, input.createdAt ?? Date.now(),
    );
    return this.get(id)!;
  }

  update(id: string, patch: { title?: string; url?: string; favorite?: boolean; favicon?: string | null }): void {
    if (patch.title !== undefined) this.db.run('UPDATE bookmarks SET title = ? WHERE id = ?', patch.title, id);
    if (patch.url !== undefined) this.db.run("UPDATE bookmarks SET url = ? WHERE id = ? AND kind = 'bookmark'", patch.url, id);
    if (patch.favorite !== undefined) this.db.run('UPDATE bookmarks SET favorite = ? WHERE id = ?', patch.favorite ? 1 : 0, id);
    if (patch.favicon !== undefined) this.db.run('UPDATE bookmarks SET favicon = ? WHERE id = ?', patch.favicon, id);
  }

  /** Move to a new parent/index. Refuses to move a folder into its own subtree. */
  move(id: string, parentId: string | null, index: number): void {
    const item = this.get(id);
    if (!item) throw new Error('Bookmark not found');
    if (parentId) {
      let cursor: string | null = parentId;
      while (cursor) {
        if (cursor === id) throw new Error('Cannot move a folder into itself');
        cursor = this.get(cursor)?.parentId ?? null;
      }
      if (this.get(parentId)?.kind !== 'folder') throw new Error('Parent must be a folder');
    }
    this.db.tx(() => {
      const siblings = this.db.all<{ id: string }>('SELECT id FROM bookmarks WHERE parent_id IS ? AND id != ? ORDER BY position', parentId, id).map((r) => r.id);
      siblings.splice(Math.min(index, siblings.length), 0, id);
      this.db.run('UPDATE bookmarks SET parent_id = ? WHERE id = ?', parentId, id);
      siblings.forEach((sid, i) => this.db.run('UPDATE bookmarks SET position = ? WHERE id = ?', i, sid));
    });
  }

  remove(id: string): void {
    this.db.run('DELETE FROM bookmarks WHERE id = ?', id);
  }

  setFaviconForUrl(url: string, favicon: string): void {
    this.db.run("UPDATE bookmarks SET favicon = ? WHERE url = ? AND kind = 'bookmark'", favicon, url);
  }

  /** Import a Netscape bookmark file (the format exported by Chrome, Edge, Firefox). Returns count imported. */
  /** Import a tree of folders/bookmarks under one new folder. Skips URLs already bookmarked. */
  importTree(folderTitle: string, nodes: { title: string; url?: string; children?: unknown[]; addedAt?: number }[]): number {
    type N = { title: string; url?: string; children?: N[]; addedAt?: number };
    let added = 0;
    this.db.tx(() => {
      const root = this.add({ kind: 'folder', title: folderTitle });
      const walk = (list: N[], parentId: string) => {
        for (const n of list) {
          if (n.url) {
            if (this.findByUrl(n.url)) continue;
            this.add({ title: n.title, url: n.url, parentId, createdAt: n.addedAt || undefined });
            added++;
          } else if (n.children?.length) {
            const f = this.add({ kind: 'folder', title: n.title, parentId });
            walk(n.children, f.id);
          }
        }
      };
      walk(nodes as N[], root.id);
      if (!added) this.remove(root.id);
    });
    return added;
  }

  importNetscape(html: string): number {
    const parsed = parseNetscapeBookmarks(html);
    let count = 0;
    const existing = new Set(this.db.all<{ url: string }>("SELECT url FROM bookmarks WHERE kind = 'bookmark'").map((r) => r.url));
    this.db.tx(() => {
      const root = this.add({ kind: 'folder', title: `Imported ${new Date().toLocaleDateString()}` });
      const walk = (nodes: NetscapeNode[], parentId: string) => {
        for (const n of nodes) {
          if (n.kind === 'folder') {
            const f = this.add({ kind: 'folder', title: n.title, parentId });
            walk(n.children, f.id);
          } else if (!existing.has(n.url)) {
            this.add({ kind: 'bookmark', title: n.title, url: n.url, parentId, createdAt: n.addDate });
            existing.add(n.url);
            count++;
          }
        }
      };
      walk(parsed, root.id);
      // Nothing new (e.g. the same file imported twice): don't leave an empty folder behind.
      if (count === 0) this.remove(root.id);
    });
    return count;
  }

  exportNetscape(): string {
    const all = this.list();
    const children = (pid: string | null) => all.filter((b) => b.parentId === pid).sort((a, b) => a.position - b.position);
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const render = (pid: string | null, depth: number): string => {
      const pad = '    '.repeat(depth);
      return children(pid)
        .map((b) =>
          b.kind === 'folder'
            ? `${pad}<DT><H3 ADD_DATE="${Math.floor(b.createdAt / 1000)}">${esc(b.title)}</H3>\n${pad}<DL><p>\n${render(b.id, depth + 1)}${pad}</DL><p>\n`
            : `${pad}<DT><A HREF="${esc(b.url ?? '')}" ADD_DATE="${Math.floor(b.createdAt / 1000)}">${esc(b.title)}</A>\n`,
        )
        .join('');
    };
    return `<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<!-- This is an automatically generated file. -->\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n${render(null, 1)}</DL><p>\n`;
  }
}

export type NetscapeNode = { kind: 'folder'; title: string; children: NetscapeNode[] } | { kind: 'bookmark'; title: string; url: string; addDate?: number };

/** Tolerant tokenizer-based parser for Netscape bookmark HTML. */
export function parseNetscapeBookmarks(html: string): NetscapeNode[] {
  const root: NetscapeNode[] = [];
  const stack: NetscapeNode[][] = [root];
  let pendingFolder: { kind: 'folder'; title: string; children: NetscapeNode[] } | null = null;
  const decode = (s: string) =>
    s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').trim();
  const re = /<(\/?)(DL|H3|A)\b([^>]*)>([^<]*)/gi;
  let m: RegExpExecArray | null;
  let depthOpened = 0;
  while ((m = re.exec(html))) {
    const closing = m[1] === '/';
    const tag = m[2].toUpperCase();
    const attrs = m[3];
    const textAfter = m[4];
    if (tag === 'DL') {
      if (closing) {
        if (stack.length > 1) stack.pop();
      } else {
        depthOpened++;
        if (pendingFolder) {
          stack.push(pendingFolder.children);
          pendingFolder = null;
        } else if (depthOpened > 1) {
          stack.push(stack[stack.length - 1]);
        }
      }
    } else if (tag === 'H3' && !closing) {
      const folder = { kind: 'folder' as const, title: decode(textAfter) || 'Folder', children: [] as NetscapeNode[] };
      stack[stack.length - 1].push(folder);
      pendingFolder = folder;
    } else if (tag === 'A' && !closing) {
      const href = /HREF\s*=\s*"([^"]*)"/i.exec(attrs)?.[1];
      if (!href || !/^(https?|ftp|file):/i.test(decode(href))) continue;
      const add = /ADD_DATE\s*=\s*"(\d+)"/i.exec(attrs)?.[1];
      stack[stack.length - 1].push({ kind: 'bookmark', title: decode(textAfter) || decode(href), url: decode(href), addDate: add ? Number(add) * 1000 : undefined });
    }
  }
  return root;
}
