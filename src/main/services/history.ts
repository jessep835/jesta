import type { Database } from '../db/database';
import type { HistoryEntry } from '../../shared/types';

interface HRow { id: number; url: string; title: string; favicon: string | null; visited_at: number }
const toEntry = (r: HRow): HistoryEntry => ({ id: r.id, url: r.url, title: r.title, favicon: r.favicon, visitedAt: r.visited_at });

export interface UrlStat { url: string; title: string; favicon: string | null; visits: number; lastVisit: number }

export class HistoryStore {
  constructor(private db: Database) {}

  /** Record a visit. Consecutive visits to the same URL within 30 minutes update the existing entry. */
  addVisit(url: string, title: string, favicon: string | null, at = Date.now()): void {
    if (!/^(https?|file):/i.test(url)) return;
    const last = this.db.get<HRow>('SELECT * FROM history ORDER BY id DESC LIMIT 1');
    if (last && last.url === url && at - last.visited_at < 30 * 60_000) {
      this.db.run('UPDATE history SET title = ?, favicon = COALESCE(?, favicon), visited_at = ? WHERE id = ?', title || last.title, favicon, at, last.id);
      return;
    }
    this.db.run('INSERT INTO history(url, title, favicon, visited_at) VALUES (?,?,?,?)', url, title, favicon, at);
  }

  /** Bulk-add visits from another browser, skipping ones already recorded at the same time. Returns rows added. */
  importVisits(rows: { url: string; title: string; visitedAt: number }[]): number {
    let added = 0;
    this.db.tx(() => {
      for (const r of rows) {
        if (!/^(https?|file):/i.test(r.url)) continue;
        if (this.db.get('SELECT 1 AS x FROM history WHERE url = ? AND visited_at = ?', r.url, r.visitedAt)) continue;
        this.db.run('INSERT INTO history(url, title, favicon, visited_at) VALUES (?,?,NULL,?)', r.url, r.title, r.visitedAt);
        added++;
      }
    });
    return added;
  }

  updateTitle(url: string, title: string): void {
    this.db.run('UPDATE history SET title = ? WHERE id = (SELECT id FROM history WHERE url = ? ORDER BY id DESC LIMIT 1)', title, url);
  }

  updateFavicon(url: string, favicon: string): void {
    this.db.run('UPDATE history SET favicon = ? WHERE id = (SELECT id FROM history WHERE url = ? ORDER BY id DESC LIMIT 1)', favicon, url);
  }

  query(text = '', before = Number.MAX_SAFE_INTEGER, limit = 200): HistoryEntry[] {
    const t = text.trim();
    if (!t) return this.db.all<HRow>('SELECT * FROM history WHERE visited_at < ? ORDER BY visited_at DESC LIMIT ?', before, limit).map(toEntry);
    const like = `%${t.replace(/[%_\\]/g, (c) => '\\' + c)}%`;
    return this.db
      .all<HRow>("SELECT * FROM history WHERE visited_at < ? AND (title LIKE ? ESCAPE '\\' OR url LIKE ? ESCAPE '\\') ORDER BY visited_at DESC LIMIT ?", before, like, like, limit)
      .map(toEntry);
  }

  /** Aggregated per-URL stats, used for search ranking. */
  urlStats(text: string, limit = 60): UrlStat[] {
    const words = text.trim().split(/\s+/).filter(Boolean).slice(0, 4);
    if (!words.length) return [];
    const clauses = words.map(() => "(title LIKE ? ESCAPE '\\' OR url LIKE ? ESCAPE '\\')").join(' AND ');
    const params = words.flatMap((w) => {
      const l = `%${w.replace(/[%_\\]/g, (c) => '\\' + c)}%`;
      return [l, l];
    });
    return this.db.all<UrlStat>(
      `SELECT url, MAX(title) AS title, MAX(favicon) AS favicon, COUNT(*) AS visits, MAX(visited_at) AS lastVisit
       FROM history WHERE ${clauses} GROUP BY url ORDER BY lastVisit DESC LIMIT ?`,
      ...params,
      limit,
    );
  }

  recentUrls(limit = 12): UrlStat[] {
    return this.db.all<UrlStat>(
      `SELECT url, MAX(title) AS title, MAX(favicon) AS favicon, COUNT(*) AS visits, MAX(visited_at) AS lastVisit
       FROM history GROUP BY url ORDER BY lastVisit DESC LIMIT ?`,
      limit,
    );
  }

  remove(ids: number[]): void {
    this.db.tx(() => ids.forEach((id) => this.db.run('DELETE FROM history WHERE id = ?', id)));
  }

  clear(sinceMs?: number): void {
    if (sinceMs) this.db.run('DELETE FROM history WHERE visited_at >= ?', sinceMs);
    else this.db.run('DELETE FROM history');
  }
}
