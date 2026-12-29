// Download manager: tracks Electron DownloadItems, persists every download, and supports
// open / show / cancel / pause / resume / retry / remove.

import { app, dialog, shell, type BrowserWindow, type DownloadItem, type Session } from 'electron';
import { existsSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import type { AppContext } from '../context';
import { newId } from '../services/ids';
import type { Download, DownloadState } from '../../shared/types';

interface Live { item: DownloadItem; lastBytes: number; lastTime: number; speed: number }

export class DownloadManager {
  private live = new Map<string, Live>();
  private ephemeral = new Map<string, Download>();
  private emitTimer: NodeJS.Timeout | null = null;

  constructor(private ctx: AppContext) {}

  attach(session: Session, persist: boolean): void {
    session.on('will-download', (_e, item) => this.onDownload(item, persist));
  }

  directory(): string {
    const configured = this.ctx.settings.get('downloads.directory');
    return configured && existsSync(configured) ? configured : app.getPath('downloads');
  }

  private uniquePath(dir: string, name: string): string {
    const safe = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 200) || 'download';
    let p = join(dir, safe);
    const ext = extname(safe);
    const stem = basename(safe, ext);
    for (let i = 1; existsSync(p) && i < 1000; i++) p = join(dir, `${stem} (${i})${ext}`);
    return p;
  }

  private onDownload(item: DownloadItem, persist: boolean): void {
    const id = newId('d');
    if (!this.ctx.settings.get('downloads.askWhere')) item.setSavePath(this.uniquePath(this.directory(), item.getFilename()));
    else item.setSaveDialogOptions({ defaultPath: join(this.directory(), item.getFilename()) });
    const live: Live = { item, lastBytes: 0, lastTime: Date.now(), speed: 0 };
    if (this.ctx.settings.get('downloads.notifyStart')) this.ctx.broadcast('toast', { id: newId(), kind: 'info', title: 'Downloading', body: item.getFilename() });
    this.live.set(id, live);
    const now = Date.now();
    if (persist) {
      this.ctx.db.run(
        'INSERT INTO downloads(id, url, filename, path, mime, total_bytes, received_bytes, state, started_at) VALUES (?,?,?,?,?,?,?,?,?)',
        id, item.getURL(), item.getFilename(), item.getSavePath(), item.getMimeType(), item.getTotalBytes(), 0, 'progressing', now,
      );
    } else {
      this.ephemeral.set(id, { id, url: item.getURL(), filename: item.getFilename(), path: item.getSavePath(), mime: item.getMimeType(), totalBytes: item.getTotalBytes(), receivedBytes: 0, state: 'progressing', startedAt: now, endedAt: null, speed: 0, exists: false });
    }
    item.on('updated', (_e, state) => {
      const t = Date.now();
      const dt = (t - live.lastTime) / 1000;
      if (dt >= 0.5) {
        live.speed = Math.max(0, (item.getReceivedBytes() - live.lastBytes) / dt);
        live.lastBytes = item.getReceivedBytes();
        live.lastTime = t;
      }
      this.update(id, persist, item.isPaused() ? 'paused' : state === 'interrupted' ? 'interrupted' : 'progressing');
    });
    item.once('done', (_e, state) => {
      const final: DownloadState = state === 'completed' ? 'completed' : state === 'cancelled' ? 'cancelled' : 'interrupted';
      this.update(id, persist, final, Date.now());
      if (final !== 'interrupted') this.live.delete(id);
      if (final === 'completed') {
        this.ctx.broadcast('toast', { id: newId(), kind: 'success', title: 'Download complete', body: basename(item.getSavePath()) });
        app.addRecentDocument(item.getSavePath());
      }
    });
    this.emit();
    this.ctx.broadcast('toast', { id: newId(), kind: 'info', title: 'Downloading', body: item.getFilename() });
  }

  private update(id: string, persist: boolean, state: DownloadState, endedAt?: number): void {
    const live = this.live.get(id);
    if (!live) return;
    const it = live.item;
    if (persist) {
      this.ctx.db.run(
        'UPDATE downloads SET filename = ?, path = ?, total_bytes = ?, received_bytes = ?, state = ?, ended_at = COALESCE(?, ended_at) WHERE id = ?',
        basename(it.getSavePath() || it.getFilename()), it.getSavePath(), it.getTotalBytes(), it.getReceivedBytes(), state, endedAt ?? null, id,
      );
    } else {
      const d = this.ephemeral.get(id);
      if (d) Object.assign(d, { path: it.getSavePath(), filename: basename(it.getSavePath() || it.getFilename()), totalBytes: it.getTotalBytes(), receivedBytes: it.getReceivedBytes(), state, endedAt: endedAt ?? d.endedAt });
    }
    this.emit();
  }

  private emit(): void {
    if (this.emitTimer) return;
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null;
      this.ctx.broadcast('downloads:changed', this.list());
    }, 120);
  }

  list(): Download[] {
    const rows = this.ctx.db.all<{ id: string; url: string; filename: string; path: string; mime: string; total_bytes: number; received_bytes: number; state: DownloadState; started_at: number; ended_at: number | null }>(
      'SELECT * FROM downloads ORDER BY started_at DESC LIMIT 500',
    );
    const out: Download[] = rows.map((r) => ({
      id: r.id, url: r.url, filename: r.filename, path: r.path, mime: r.mime, totalBytes: r.total_bytes, receivedBytes: r.received_bytes,
      state: r.state === 'progressing' && !this.live.has(r.id) ? 'interrupted' : r.state, startedAt: r.started_at, endedAt: r.ended_at,
      speed: this.live.get(r.id)?.speed ?? 0, exists: r.state === 'completed' ? existsSync(r.path) : false,
    }));
    return [...this.ephemeral.values(), ...out].sort((a, b) => b.startedAt - a.startedAt);
  }

  async action(id: string, action: 'open' | 'show' | 'cancel' | 'pause' | 'resume' | 'retry' | 'remove'): Promise<void> {
    const d = this.list().find((x) => x.id === id);
    if (!d) return;
    const live = this.live.get(id);
    switch (action) {
      case 'open':
        if (d.state === 'completed' && existsSync(d.path)) {
          const err = await shell.openPath(d.path);
          if (err) this.ctx.broadcast('toast', { id: newId(), kind: 'error', title: 'Could not open file', body: err });
        }
        break;
      case 'show':
        if (existsSync(d.path)) shell.showItemInFolder(d.path);
        else shell.openPath(this.directory());
        break;
      case 'cancel':
        live?.item.cancel();
        break;
      case 'pause':
        live?.item.pause();
        break;
      case 'resume':
        if (live?.item.canResume()) live.item.resume();
        else await this.action(id, 'retry');
        break;
      case 'retry':
        this.remove(id);
        this.ctx.webSession.downloadURL(d.url);
        break;
      case 'remove':
        if (live && d.state === 'progressing') live.item.cancel();
        this.remove(id);
        break;
    }
    this.emit();
  }

  private remove(id: string): void {
    this.live.delete(id);
    this.ephemeral.delete(id);
    this.ctx.db.run('DELETE FROM downloads WHERE id = ?', id);
  }

  clearFinished(): void {
    this.ctx.db.run("DELETE FROM downloads WHERE state != 'progressing'");
    for (const [id, d] of this.ephemeral) if (d.state !== 'progressing') this.ephemeral.delete(id);
    this.emit();
  }

  async chooseDirectory(win: BrowserWindow): Promise<string | null> {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'], defaultPath: this.directory() });
    return r.canceled ? null : r.filePaths[0] ?? null;
  }
}
