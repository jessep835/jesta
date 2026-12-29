// Persistence for workspaces, their tabs, tab groups and recently closed tabs.
// The live TabManager owns runtime state; this store is the durable record.

import type { Database } from '../db/database';
import { json } from '../db/database';
import { newId } from './ids';
import type { HomeConfig, TabGroup, Workspace } from '../../shared/types';

export interface StoredTab {
  id: string;
  workspaceId: string;
  url: string;
  title: string;
  favicon: string | null;
  position: number;
  pinned: boolean;
  groupId: string | null;
  zoom: number;
  lastAccessed: number;
}

interface WsRow { id: string; name: string; color: string; icon: string; position: number; created_at: number; last_active_at: number; active_tab_id: string | null; home_config: string | null; tab_count: number }

export class WorkspaceStore {
  constructor(private db: Database) {}

  ensureDefault(): Workspace {
    const list = this.list();
    if (list.length) return list[0];
    return this.create('Personal', '#E2A55B', 'house');
  }

  list(): Workspace[] {
    return this.db
      .all<WsRow>(`SELECT w.*, (SELECT COUNT(*) FROM tabs t WHERE t.workspace_id = w.id) AS tab_count FROM workspaces w ORDER BY position, created_at`)
      .map(toWorkspace);
  }

  get(id: string): Workspace | undefined {
    const row = this.db.get<WsRow>(`SELECT w.*, (SELECT COUNT(*) FROM tabs t WHERE t.workspace_id = w.id) AS tab_count FROM workspaces w WHERE id = ?`, id);
    return row ? toWorkspace(row) : undefined;
  }

  create(name: string, color: string, icon = 'layers'): Workspace {
    const id = newId('w');
    const pos = (this.db.get<{ p: number }>('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM workspaces')?.p ?? 0) as number;
    const now = Date.now();
    this.db.run('INSERT INTO workspaces(id, name, color, icon, position, created_at, last_active_at) VALUES (?,?,?,?,?,?,?)', id, name.trim() || 'Untitled', color, icon, pos, now, 0);
    return this.get(id)!;
  }

  update(id: string, patch: { name?: string; color?: string; icon?: string; home?: HomeConfig | null }): void {
    if (patch.name !== undefined) this.db.run('UPDATE workspaces SET name = ? WHERE id = ?', patch.name.trim() || 'Untitled', id);
    if (patch.color !== undefined) this.db.run('UPDATE workspaces SET color = ? WHERE id = ?', patch.color, id);
    if (patch.icon !== undefined) this.db.run('UPDATE workspaces SET icon = ? WHERE id = ?', patch.icon, id);
    if (patch.home !== undefined) this.db.run('UPDATE workspaces SET home_config = ? WHERE id = ?', patch.home ? JSON.stringify(patch.home) : null, id);
  }

  touch(id: string): void {
    this.db.run('UPDATE workspaces SET last_active_at = ? WHERE id = ?', Date.now(), id);
  }

  /** Duplicates a workspace including tabs, groups and workspace-scoped pins. */
  duplicate(id: string): Workspace {
    const src = this.get(id);
    if (!src) throw new Error('Workspace not found');
    return this.db.tx(() => {
      const copy = this.create(`${src.name} copy`, src.color, src.icon);
      this.update(copy.id, { home: src.home });
      const groupMap = new Map<string, string>();
      for (const g of this.groups(id)) {
        const gid = newId('g');
        groupMap.set(g.id, gid);
        this.db.run('INSERT INTO tab_groups(id, workspace_id, name, color, collapsed) VALUES (?,?,?,?,?)', gid, copy.id, g.name, g.color, g.collapsed ? 1 : 0);
      }
      for (const t of this.tabs(id)) {
        this.db.run(
          'INSERT INTO tabs(id, workspace_id, url, title, favicon, position, pinned, group_id, zoom, last_accessed) VALUES (?,?,?,?,?,?,?,?,?,?)',
          newId('t'), copy.id, t.url, t.title, t.favicon, t.position, t.pinned ? 1 : 0, t.groupId ? groupMap.get(t.groupId) ?? null : null, t.zoom, t.lastAccessed,
        );
      }
      for (const p of this.db.all<Record<string, string | number | null>>('SELECT * FROM pins WHERE scope = ?', id)) {
        this.db.run('INSERT INTO pins(id, scope, kind, target, title, icon, position) VALUES (?,?,?,?,?,?,?)', newId('p'), copy.id, p.kind, p.target, p.title, p.icon, p.position);
      }
      return this.get(copy.id)!;
    });
  }

  delete(id: string): void {
    this.db.tx(() => {
      this.db.run('DELETE FROM pins WHERE scope = ?', id);
      this.db.run("DELETE FROM pins WHERE kind = 'workspace' AND target = ?", id);
      this.db.run('DELETE FROM closed_tabs WHERE workspace_id = ?', id);
      this.db.run('DELETE FROM workspaces WHERE id = ?', id);
    });
  }

  reorder(ids: string[]): void {
    this.db.tx(() => ids.forEach((wid, i) => this.db.run('UPDATE workspaces SET position = ? WHERE id = ?', i, wid)));
  }

  // ── tabs ──────────────────────────────────────────────────────────────
  tabs(workspaceId: string): StoredTab[] {
    return this.db
      .all<Record<string, string | number | null>>('SELECT * FROM tabs WHERE workspace_id = ? ORDER BY position', workspaceId)
      .map((r) => ({
        id: r.id as string,
        workspaceId: r.workspace_id as string,
        url: r.url as string,
        title: r.title as string,
        favicon: (r.favicon as string) ?? null,
        position: r.position as number,
        pinned: !!r.pinned,
        groupId: (r.group_id as string) ?? null,
        zoom: r.zoom as number,
        lastAccessed: r.last_accessed as number,
      }));
  }

  /** Replace the full persisted tab set of a workspace (called debounced by TabManager). */
  saveTabs(workspaceId: string, tabs: StoredTab[], activeTabId: string | null, groups: TabGroup[]): void {
    this.db.tx(() => {
      const groupIds = new Set(groups.map((g) => g.id));
      this.db.run('DELETE FROM tabs WHERE workspace_id = ?', workspaceId);
      const existingGroups = new Set(this.db.all<{ id: string }>('SELECT id FROM tab_groups WHERE workspace_id = ?', workspaceId).map((g) => g.id));
      for (const g of groups) {
        if (existingGroups.has(g.id)) this.db.run('UPDATE tab_groups SET name = ?, color = ?, collapsed = ? WHERE id = ?', g.name, g.color, g.collapsed ? 1 : 0, g.id);
        else this.db.run('INSERT INTO tab_groups(id, workspace_id, name, color, collapsed) VALUES (?,?,?,?,?)', g.id, workspaceId, g.name, g.color, g.collapsed ? 1 : 0);
      }
      for (const gid of existingGroups) if (!groupIds.has(gid)) this.db.run('DELETE FROM tab_groups WHERE id = ?', gid);
      tabs.forEach((t, i) => {
        this.db.run(
          'INSERT INTO tabs(id, workspace_id, url, title, favicon, position, pinned, group_id, zoom, last_accessed) VALUES (?,?,?,?,?,?,?,?,?,?)',
          t.id, workspaceId, t.url, t.title, t.favicon, i, t.pinned ? 1 : 0, t.groupId && groupIds.has(t.groupId) ? t.groupId : null, t.zoom, t.lastAccessed,
        );
      });
      this.db.run('UPDATE workspaces SET active_tab_id = ? WHERE id = ?', activeTabId, workspaceId);
    });
  }

  activeTabId(workspaceId: string): string | null {
    return (this.db.get<{ active_tab_id: string | null }>('SELECT active_tab_id FROM workspaces WHERE id = ?', workspaceId)?.active_tab_id as string | null) ?? null;
  }

  groups(workspaceId: string): TabGroup[] {
    return this.db
      .all<{ id: string; workspace_id: string; name: string; color: string; collapsed: number }>('SELECT * FROM tab_groups WHERE workspace_id = ?', workspaceId)
      .map((g) => ({ id: g.id, workspaceId: g.workspace_id, name: g.name, color: g.color, collapsed: !!g.collapsed }));
  }

  // ── closed tabs ───────────────────────────────────────────────────────
  pushClosed(workspaceId: string, url: string, title: string, favicon: string | null, position: number): void {
    if (!url) return;
    this.db.run('INSERT INTO closed_tabs(workspace_id, url, title, favicon, position, closed_at) VALUES (?,?,?,?,?,?)', workspaceId, url, title, favicon, position, Date.now());
    this.db.run('DELETE FROM closed_tabs WHERE id NOT IN (SELECT id FROM closed_tabs ORDER BY id DESC LIMIT 100)');
  }

  popClosed(workspaceId: string): { url: string; title: string; position: number } | null {
    const row = this.db.get<{ id: number; url: string; title: string; position: number }>('SELECT id, url, title, position FROM closed_tabs WHERE workspace_id = ? ORDER BY id DESC LIMIT 1', workspaceId);
    if (!row) return null;
    this.db.run('DELETE FROM closed_tabs WHERE id = ?', row.id);
    return { url: row.url, title: row.title, position: row.position };
  }

  closedCount(workspaceId: string): number {
    return Number(this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM closed_tabs WHERE workspace_id = ?', workspaceId)?.n ?? 0);
  }
}

function toWorkspace(r: WsRow): Workspace {
  return {
    id: r.id,
    name: r.name,
    color: r.color,
    icon: r.icon,
    position: r.position,
    createdAt: r.created_at,
    lastActiveAt: r.last_active_at,
    tabCount: Number(r.tab_count ?? 0),
    home: json<HomeConfig | null>(r.home_config, null),
  };
}
