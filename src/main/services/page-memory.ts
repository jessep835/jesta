// Remembers what the pages you visit say, on this PC only, so search can find them later by
// their words ("brown butter cookies") or, with smart search on, by meaning ("that recipe I
// read last week"). Never for private windows, pages with a password field, or when history
// is off; cleared with history.

import type { Database } from '../db/database';

export interface PageHit { url: string; title: string; snippet: string; visitedAt: number; score: number }
interface Row { url: string; title: string; body: string; visited_at: number }

const MAX_BODY = 20000;

const STOPWORDS = new Set('a an and are as at be been but by can could did do does for from had has have how i if in into is it its me my of on or our so than that the their them then there these they this to was we were what when where which who why will with would you your about page article site thing stuff one some just'.split(' '));

/** FTS5 query from free text: each meaningful word is a prefix match, any may match (ranked by BM25). */
export function ftsQuery(text: string): string | null {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu)?.filter((w) => !STOPWORDS.has(w));
  if (!words?.length) return null;
  return [...new Set(words)].slice(0, 12).map((w) => `"${w}"*`).join(' OR ');
}

export function snippetFor(body: string, text: string, len = 160): string {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  const lower = body.toLowerCase();
  let at = -1;
  for (const w of words) {
    at = lower.indexOf(w);
    if (at >= 0) break;
  }
  const start = Math.max(0, at < 0 ? 0 : at - 50);
  const s = body.slice(start, start + len).replace(/\s+/g, ' ').trim();
  return (start > 0 ? '…' : '') + s + (start + len < body.length ? '…' : '');
}

export class PageMemory {
  constructor(private db: Database) {}

  record(url: string, title: string, body: string, at = Date.now()): void {
    const text = body.replace(/\s+/g, ' ').trim().slice(0, MAX_BODY);
    if (text.length < 80) return;
    const old = this.db.get<{ body: string }>('SELECT body FROM pages WHERE url = ?', url);
    if (old && old.body === text) {
      this.db.run('UPDATE pages SET title = ?, visited_at = ? WHERE url = ?', title, at, url);
      return;
    }
    this.db.tx(() => {
      this.db.run('DELETE FROM page_vectors WHERE url = ?', url);
      this.db.run(
        'INSERT INTO pages(url, title, body, visited_at, embedded) VALUES (?,?,?,?,0) ON CONFLICT(url) DO UPDATE SET title = excluded.title, body = excluded.body, visited_at = excluded.visited_at, embedded = 0',
        url, title, text, at,
      );
    });
  }

  count(): { pages: number; embedded: number } {
    const r = this.db.get<{ n: number; e: number }>('SELECT COUNT(*) AS n, COALESCE(SUM(embedded), 0) AS e FROM pages')!;
    return { pages: Number(r.n), embedded: Number(r.e) };
  }

  clear(sinceMs?: number): void {
    this.db.tx(() => {
      if (sinceMs === undefined) {
        this.db.run('DELETE FROM page_vectors');
        this.db.run('DELETE FROM pages');
      } else {
        this.db.run('DELETE FROM page_vectors WHERE url IN (SELECT url FROM pages WHERE visited_at >= ?)', sinceMs);
        this.db.run('DELETE FROM pages WHERE visited_at >= ?', sinceMs);
      }
    });
  }

  /** Drop pages whose URL is no longer anywhere in history (after history entries are deleted). */
  pruneToHistory(): void {
    this.db.tx(() => {
      this.db.run('DELETE FROM page_vectors WHERE url NOT IN (SELECT url FROM history)');
      this.db.run('DELETE FROM pages WHERE url NOT IN (SELECT url FROM history)');
    });
  }

  keyword(text: string, range: { from: number; to: number } | null, limit = 30): PageHit[] {
    const q = ftsQuery(text);
    if (!q) return [];
    const rows = this.db.all<Row & { rank: number }>(
      `SELECT p.url, p.title, p.body, p.visited_at, bm25(pages_fts, 4.0, 1.0) AS rank
         FROM pages_fts JOIN pages p ON p.rowid = pages_fts.rowid
        WHERE pages_fts MATCH ? AND p.visited_at BETWEEN ? AND ?
        ORDER BY rank LIMIT ?`,
      q, range?.from ?? 0, range?.to ?? Number.MAX_SAFE_INTEGER, limit,
    );
    return rows.map((r) => ({ url: r.url, title: r.title, snippet: snippetFor(r.body, text), visitedAt: r.visited_at, score: -r.rank }));
  }

  /** Pages still waiting for smart-search vectors, newest first. */
  pending(limit: number): { url: string; title: string; body: string }[] {
    return this.db.all<Row>('SELECT url, title, body FROM pages WHERE embedded = 0 ORDER BY visited_at DESC LIMIT ?', limit);
  }

  setVectors(url: string, vectors: Float32Array[]): void {
    this.db.tx(() => {
      this.db.run('DELETE FROM page_vectors WHERE url = ?', url);
      vectors.forEach((v, i) => this.db.run('INSERT INTO page_vectors(url, chunk, vec) VALUES (?,?,?)', url, i, Buffer.from(v.buffer, v.byteOffset, v.byteLength)));
      this.db.run('UPDATE pages SET embedded = 1 WHERE url = ?', url);
    });
  }

  /** Cosine similarity of the query vector against every stored passage; best passage per page. */
  nearest(query: Float32Array, range: { from: number; to: number } | null, limit = 30): PageHit[] {
    const rows = this.db.all<{ url: string; vec: Uint8Array }>(
      'SELECT v.url, v.vec FROM page_vectors v JOIN pages p ON p.url = v.url WHERE p.visited_at BETWEEN ? AND ?',
      range?.from ?? 0, range?.to ?? Number.MAX_SAFE_INTEGER,
    );
    const best = new Map<string, number>();
    for (const r of rows) {
      const v = new Float32Array(r.vec.buffer, r.vec.byteOffset, r.vec.byteLength / 4);
      let dot = 0;
      for (let i = 0; i < v.length && i < query.length; i++) dot += v[i] * query[i];
      if (dot > (best.get(r.url) ?? -1)) best.set(r.url, dot);
    }
    const top = [...best.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit);
    return top.map(([url, score]) => {
      const p = this.db.get<Row>('SELECT url, title, body, visited_at FROM pages WHERE url = ?', url)!;
      return { url, title: p.title, snippet: snippetFor(p.body, ''), visitedAt: p.visited_at, score };
    });
  }
}
