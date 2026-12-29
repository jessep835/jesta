import type { Database } from '../db/database';
import { newId } from './ids';
import type { Pin, PinKind } from '../../shared/types';

export class PinStore {
  constructor(private db: Database) {}

  list(scope: string): Pin[] {
    return this.db.all<Record<string, string | number | null>>('SELECT * FROM pins WHERE scope = ? ORDER BY position', scope).map((r) => ({
      id: r.id as string,
      scope: r.scope as string,
      kind: r.kind as PinKind,
      target: r.target as string,
      title: r.title as string,
      icon: (r.icon as string) ?? null,
      position: r.position as number,
      autostart: !!r.autostart,
    }));
  }

  add(scope: string, kind: PinKind, target: string, title: string, icon: string | null): Pin {
    const existing = this.db.get<{ id: string }>('SELECT id FROM pins WHERE scope = ? AND kind = ? AND target = ?', scope, kind, target);
    if (existing) {
      this.db.run('UPDATE pins SET title = ?, icon = COALESCE(?, icon) WHERE id = ?', title, icon, existing.id);
      return this.list(scope).find((p) => p.id === existing.id)!;
    }
    const pos = Number(this.db.get<{ p: number }>('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM pins WHERE scope = ?', scope)?.p ?? 0);
    const id = newId('p');
    this.db.run('INSERT INTO pins(id, scope, kind, target, title, icon, position) VALUES (?,?,?,?,?,?,?)', id, scope, kind, target, title, icon, pos);
    return this.list(scope).find((p) => p.id === id)!;
  }

  setAutostart(id: string, on: boolean): void {
    this.db.run('UPDATE pins SET autostart = ? WHERE id = ?', on ? 1 : 0, id);
  }

  scopeOf(id: string): string | null {
    return (this.db.get<{ scope: string }>('SELECT scope FROM pins WHERE id = ?', id)?.scope as string) ?? null;
  }

  remove(id: string): void {
    this.db.run('DELETE FROM pins WHERE id = ?', id);
  }

  rename(id: string, title: string): void {
    this.db.run('UPDATE pins SET title = ? WHERE id = ?', title, id);
  }

  reorder(scope: string, ids: string[]): void {
    this.db.tx(() => ids.forEach((pid, i) => this.db.run('UPDATE pins SET position = ? WHERE id = ? AND scope = ?', i, pid, scope)));
  }

  /** Remove pins that reference a library item that no longer exists. */
  removeForItem(itemId: number): void {
    this.db.run("DELETE FROM pins WHERE kind IN ('app','game','file','folder') AND target = ?", String(itemId));
  }
}
