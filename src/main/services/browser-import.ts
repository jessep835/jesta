// Import bookmarks and history from other browsers on this computer. Runs only when the user
// asks. Files are copied to a temporary folder first so the other browser can stay open, and
// they are opened read-only. Passwords come from the CSV file browsers export (see passwords.ts).

import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type BrowserKind = 'chrome' | 'edge' | 'brave' | 'vivaldi' | 'opera' | 'firefox';

export interface ImportSource {
  id: string;
  browser: BrowserKind;
  browserName: string;
  profileName: string;
  dir: string;
  bookmarks: boolean;
  history: boolean;
}

export interface BookmarkNode { title: string; url?: string; children?: BookmarkNode[]; addedAt?: number }
export interface HistoryRow { url: string; title: string; visitedAt: number }

const CHROMIUM: { browser: BrowserKind; name: string; dir: (env: NodeJS.ProcessEnv) => string; single?: boolean }[] = [
  { browser: 'chrome', name: 'Google Chrome', dir: (e) => join(e.LOCALAPPDATA ?? '', 'Google', 'Chrome', 'User Data') },
  { browser: 'edge', name: 'Microsoft Edge', dir: (e) => join(e.LOCALAPPDATA ?? '', 'Microsoft', 'Edge', 'User Data') },
  { browser: 'brave', name: 'Brave', dir: (e) => join(e.LOCALAPPDATA ?? '', 'BraveSoftware', 'Brave-Browser', 'User Data') },
  { browser: 'vivaldi', name: 'Vivaldi', dir: (e) => join(e.LOCALAPPDATA ?? '', 'Vivaldi', 'User Data') },
  { browser: 'opera', name: 'Opera', dir: (e) => join(e.APPDATA ?? '', 'Opera Software', 'Opera Stable'), single: true },
];

/** Chromium stores time as microseconds since 1601-01-01. */
export const chromiumTime = (t: number | bigint | null | undefined): number => {
  const n = typeof t === 'bigint' ? Number(t / 1000n) : Number(t ?? 0) / 1000;
  return n > 0 ? Math.round(n - 11644473600000) : 0;
};

const safeUrl = (u: unknown): string | null => (typeof u === 'string' && /^(https?|ftp|file):/i.test(u) && u.length < 8192 ? u : null);

function chromiumProfileNames(userData: string): Record<string, string> {
  try {
    const state = JSON.parse(readFileSync(join(userData, 'Local State'), 'utf8')) as { profile?: { info_cache?: Record<string, { name?: string }> } };
    const out: Record<string, string> = {};
    for (const [dir, info] of Object.entries(state.profile?.info_cache ?? {})) if (info?.name) out[dir] = info.name;
    return out;
  } catch {
    return {};
  }
}

export function detectSources(env: NodeJS.ProcessEnv = process.env): ImportSource[] {
  const out: ImportSource[] = [];
  for (const b of CHROMIUM) {
    const root = b.dir(env);
    if (!existsSync(root)) continue;
    const names = chromiumProfileNames(root);
    const dirs = b.single ? [''] : readdirSafe(root).filter((d) => d === 'Default' || /^Profile \d+$/.test(d));
    for (const d of dirs) {
      const dir = join(root, d);
      const bookmarks = existsSync(join(dir, 'Bookmarks'));
      const history = existsSync(join(dir, 'History'));
      if (!bookmarks && !history) continue;
      out.push({ id: `${b.browser}:${d || 'default'}`, browser: b.browser, browserName: b.name, profileName: names[d] || (d === 'Default' || !d ? 'Default profile' : d), dir, bookmarks, history });
    }
  }
  const ff = join(env.APPDATA ?? '', 'Mozilla', 'Firefox', 'Profiles');
  for (const d of readdirSafe(ff)) {
    const dir = join(ff, d);
    if (!existsSync(join(dir, 'places.sqlite'))) continue;
    out.push({ id: `firefox:${d}`, browser: 'firefox', browserName: 'Mozilla Firefox', profileName: d.replace(/^[a-z0-9]+\./, ''), dir, bookmarks: true, history: true });
  }
  return out;
}

function readdirSafe(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

// ── Chromium ─────────────────────────────────────────────────────────

export function parseChromiumBookmarks(json: string): BookmarkNode[] {
  const data = JSON.parse(json) as { roots?: Record<string, unknown> };
  const conv = (n: Record<string, unknown>): BookmarkNode | null => {
    if (n.type === 'url') {
      const url = safeUrl(n.url);
      return url ? { title: String(n.name ?? url).slice(0, 500), url, addedAt: chromiumTime(typeof n.date_added === 'string' && /^\d+$/.test(n.date_added) ? BigInt(n.date_added) : 0) } : null;
    }
    if (n.type === 'folder') {
      const children = (Array.isArray(n.children) ? n.children : []).map((c) => conv(c as Record<string, unknown>)).filter((c): c is BookmarkNode => !!c);
      return { title: String(n.name ?? 'Folder').slice(0, 500), children };
    }
    return null;
  };
  const roots = data.roots ?? {};
  const out: BookmarkNode[] = [];
  for (const key of ['bookmark_bar', 'other', 'synced']) {
    const r = roots[key] as Record<string, unknown> | undefined;
    if (!r) continue;
    const node = conv(r);
    if (node?.children?.length) out.push({ title: key === 'bookmark_bar' ? 'Bookmarks bar' : key === 'other' ? 'Other bookmarks' : 'Mobile bookmarks', children: node.children });
  }
  return out;
}

/** Open a copy of a SQLite file (with its -wal/-journal) read-only, run fn, then clean up. */
function withCopy<T>(file: string, fn: (db: DatabaseSync) => T): T {
  const tmp = mkdtempSync(join(tmpdir(), 'jesta-import-'));
  try {
    const copy = join(tmp, 'db.sqlite');
    copyFileSync(file, copy);
    for (const ext of ['-wal', '-journal']) if (existsSync(file + ext)) copyFileSync(file + ext, copy + ext);
    // Chromium/Firefox timestamps are microseconds, too large for a JS number: read them as BigInt.
    const db = new DatabaseSync(copy, { readOnly: false, readBigInts: true });
    try {
      return fn(db);
    } finally {
      db.close();
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

export function readChromiumHistory(dir: string, limit = 50000): HistoryRow[] {
  return withCopy(join(dir, 'History'), (db) =>
    (db.prepare('SELECT url, title, last_visit_time AS t FROM urls WHERE hidden = 0 ORDER BY last_visit_time DESC LIMIT ?').all(limit) as { url: string; title: string; t: bigint }[])
      .map((r) => ({ url: safeUrl(r.url) ?? '', title: String(r.title ?? '').slice(0, 1000), visitedAt: chromiumTime(r.t) }))
      .filter((r) => r.url && r.visitedAt > 0),
  );
}

// ── Firefox ──────────────────────────────────────────────────────────

export function readFirefox(dir: string, limit = 50000): { bookmarks: BookmarkNode[]; history: HistoryRow[] } {
  return withCopy(join(dir, 'places.sqlite'), (db) => {
    const history = (db.prepare('SELECT url, title, last_visit_date AS t FROM moz_places WHERE last_visit_date IS NOT NULL AND hidden = 0 ORDER BY last_visit_date DESC LIMIT ?').all(limit) as { url: string; title: string | null; t: bigint }[])
      .map((r) => ({ url: safeUrl(r.url) ?? '', title: String(r.title ?? '').slice(0, 1000), visitedAt: Number(BigInt(r.t) / 1000n) }))
      .filter((r) => r.url);
    const rows = db.prepare('SELECT b.id, b.type, b.parent, b.title, b.position, b.dateAdded AS added, p.url FROM moz_bookmarks b LEFT JOIN moz_places p ON p.id = b.fk ORDER BY b.parent, b.position').all() as { id: bigint; type: bigint; parent: bigint; title: string | null; added: bigint | null; url: string | null }[];
    const kids = new Map<string, typeof rows>();
    for (const r of rows) kids.set(String(r.parent), [...(kids.get(String(r.parent)) ?? []), r]);
    const build = (id: string): BookmarkNode[] =>
      (kids.get(id) ?? []).flatMap((r): BookmarkNode[] => {
        if (Number(r.type) === 1) {
          const url = safeUrl(r.url);
          return url && !url.startsWith('place:') ? [{ title: (r.title || url).slice(0, 500), url, addedAt: Number(BigInt(r.added ?? 0) / 1000n) }] : [];
        }
        if (Number(r.type) === 2) return [{ title: (r.title || 'Folder').slice(0, 500), children: build(String(r.id)) }];
        return [];
      });
    // Root (id 1) holds menu, toolbar, unfiled and mobile folders.
    const bookmarks = build('1').filter((f) => f.children?.length);
    return { bookmarks, history };
  });
}

export function readSource(src: ImportSource, want: { bookmarks: boolean; history: boolean }): { bookmarks: BookmarkNode[]; history: HistoryRow[] } {
  if (src.browser === 'firefox') {
    const r = readFirefox(src.dir);
    return { bookmarks: want.bookmarks ? r.bookmarks : [], history: want.history ? r.history : [] };
  }
  return {
    bookmarks: want.bookmarks && src.bookmarks ? parseChromiumBookmarks(readFileSync(join(src.dir, 'Bookmarks'), 'utf8')) : [],
    history: want.history && src.history ? readChromiumHistory(src.dir) : [],
  };
}

export function countBookmarks(nodes: BookmarkNode[]): number {
  return nodes.reduce((n, b) => n + (b.url ? 1 : countBookmarks(b.children ?? [])), 0);
}
