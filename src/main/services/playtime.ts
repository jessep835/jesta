// Play sessions recorded by JESTA for every game it sees running (launched from JESTA or not).
// Steam keeps its own total, which already includes sessions started from JESTA, so for Steam
// games the larger of the two totals is shown rather than their sum.

import type { Database } from '../db/database';

export interface Playtime { totalMinutes: number; weekMinutes: number; lastPlayed: number | null; sessions: number }

const MIN_SESSION_MS = 60_000;

export class PlayStore {
  constructor(private db: Database) {}

  add(itemId: number, startedAt: number, endedAt: number): boolean {
    if (endedAt - startedAt < MIN_SESSION_MS) return false;
    this.db.run('INSERT INTO play_sessions(item_id, started_at, ended_at) VALUES (?,?,?)', String(itemId), startedAt, endedAt);
    return true;
  }

  summary(now = Date.now()): Map<number, Playtime> {
    const weekAgo = now - 7 * 86_400_000;
    const rows = this.db.all<{ item_id: string; total: number; week: number; last: number; n: number }>(
      `SELECT item_id, SUM(ended_at - started_at) AS total,
              SUM(CASE WHEN ended_at > ? THEN ended_at - MAX(started_at, ?) ELSE 0 END) AS week,
              MAX(ended_at) AS last, COUNT(*) AS n
         FROM play_sessions GROUP BY item_id`,
      weekAgo, weekAgo,
    );
    const out = new Map<number, Playtime>();
    for (const r of rows) out.set(Number(r.item_id), { totalMinutes: Math.round(Number(r.total) / 60_000), weekMinutes: Math.round(Number(r.week) / 60_000), lastPlayed: Number(r.last) || null, sessions: Number(r.n) });
    return out;
  }

  forget(itemId: number): void {
    this.db.run('DELETE FROM play_sessions WHERE item_id = ?', String(itemId));
  }
}
