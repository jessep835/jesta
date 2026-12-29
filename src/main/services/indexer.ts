// Coordinates background indexing: owns the worker thread, writes results into the
// database in batched transactions, watches roots for changes, and reports progress.

import { EventEmitter } from 'node:events';
import { Worker } from 'node:worker_threads';
import { watch, type FSWatcher, statSync, existsSync } from 'node:fs';
import { basename, extname, join, sep } from 'node:path';
import type { LibraryStore, ItemUpsert } from './library';
import type { MediaStore } from './media';
import type { SettingsStore } from './settings';
import type { WorkerMessage, WorkerRequest, FileEntry } from '../workers/indexer-worker';
import { AUDIO_EXTS, categoryForExt, compileExcludes } from '../../shared/defaults';
import type { IndexProgress, IndexRoot } from '../../shared/types';

export const fileUid = (p: string) => `file:${p.toLowerCase()}`;

export function entryToItem(e: FileEntry, rootId: number, scanId: number): ItemUpsert {
  return {
    uid: fileUid(e.path),
    kind: e.isDir ? 'folder' : 'file',
    source: 'index',
    name: e.name,
    path: e.path,
    ext: e.ext,
    category: e.isDir ? null : categoryForExt(e.ext),
    size: e.size,
    mtime: e.mtime,
    rootId,
    scanId,
  };
}

interface Job { jobId: number; root: IndexRoot; scanId: number }

export class Indexer extends EventEmitter {
  private worker: Worker | null = null;
  private jobs: Job[] = [];
  private current: Job | null = null;
  private jobSeq = 1;
  private paused = false;
  private watchers = new Map<number, FSWatcher>();
  private pendingChanges = new Map<number, Set<string>>();
  private changeTimer: NodeJS.Timeout | null = null;
  private progress: IndexProgress = { rootId: null, phase: 'idle', scanned: 0, added: 0, currentPath: '' };
  private lastEmit = 0;

  constructor(
    private workerPath: string,
    private library: LibraryStore,
    private media: MediaStore,
    private settings: SettingsStore,
    private artDir: string,
  ) {
    super();
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(this.workerPath);
    w.on('message', (m: WorkerMessage) => this.onMessage(m));
    w.on('error', (err) => {
      this.emit('error', err);
      this.worker = null;
      this.current = null;
      this.next();
    });
    w.on('exit', () => {
      if (this.worker === w) this.worker = null;
    });
    this.worker = w;
    return w;
  }

  getProgress(): IndexProgress {
    return { ...this.progress };
  }

  /** Queue scans for the given roots (or all enabled roots). */
  scan(rootIds?: number[]): void {
    const roots = this.library.roots().filter((r) => r.enabled && r.exists && (!rootIds || rootIds.includes(r.id)));
    for (const root of roots) {
      if (this.current?.root.id === root.id || this.jobs.some((j) => j.root.id === root.id)) continue;
      this.jobs.push({ jobId: this.jobSeq++, root, scanId: Date.now() % 2_000_000_000 });
    }
    this.next();
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.worker?.postMessage({ type: paused ? 'pause' : 'resume' } satisfies WorkerRequest);
    if (this.current) this.setProgress({ phase: paused ? 'paused' : 'scanning' }, true);
  }

  cancelRoot(rootId: number): void {
    this.jobs = this.jobs.filter((j) => j.root.id !== rootId);
    if (this.current?.root.id === rootId) this.worker?.postMessage({ type: 'cancel' } satisfies WorkerRequest);
    this.unwatch(rootId);
  }

  private next(): void {
    if (this.current || !this.jobs.length) {
      if (!this.current && this.progress.phase !== 'idle') this.setProgress({ rootId: null, phase: 'idle', currentPath: '' }, true);
      return;
    }
    const job = this.jobs.shift()!;
    this.current = job;
    this.setProgress({ rootId: job.root.id, phase: this.paused ? 'paused' : 'scanning', scanned: 0, added: 0, currentPath: job.root.path }, true);
    const known: Record<string, number> = {};
    if (job.root.kind === 'media') {
      Object.assign(known, this.media.knownUnder(job.root.path));
    }
    const w = this.ensureWorker();
    if (this.paused) w.postMessage({ type: 'pause' } satisfies WorkerRequest);
    w.postMessage({
      type: 'scan',
      jobId: job.jobId,
      rootId: job.root.id,
      root: job.root.path,
      kind: job.root.kind,
      excludes: this.settings.get('library.excludePatterns'),
      known,
      artDir: this.artDir,
      throttle: this.settings.get('performance.indexerThrottle'),
    } satisfies WorkerRequest);
  }

  private onMessage(m: WorkerMessage): void {
    const job = this.current;
    switch (m.type) {
      case 'files': {
        if (!job || job.jobId !== m.jobId) return;
        const added = this.library.upsertFiles(m.entries.map((e) => entryToItem(e, m.rootId, job.scanId)));
        this.setProgress({ scanned: m.scanned, added: this.progress.added + added, currentPath: m.current });
        if (added) this.emit('changed', ['file', 'folder']);
        break;
      }
      case 'unchanged': {
        if (!job || job.jobId !== m.jobId) return;
        for (const p of m.paths) {
          const ex = this.media.existing(p);
          if (ex) this.media.touch(ex.id, job.scanId);
        }
        break;
      }
      case 'tracks': {
        const scanId = job && job.jobId === m.jobId ? job.scanId : 0;
        for (const t of m.tracks) this.media.upsert({ ...t, rootId: m.rootId, scanId });
        this.setProgress({ phase: 'metadata', scanned: m.scanned || this.progress.scanned, added: this.progress.added + m.tracks.length, currentPath: m.current });
        this.emit('media-changed');
        break;
      }
      case 'done': {
        if (!job || job.jobId !== m.jobId) return;
        if (!m.cancelled) {
          const removed = job.root.kind === 'media' ? this.media.pruneRoot(job.root.id, job.scanId) : this.library.pruneRoot(job.root.id, job.scanId);
          this.library.markRootScanned(job.root.id);
          if (removed) this.emit(job.root.kind === 'media' ? 'media-changed' : 'changed', ['file', 'folder']);
          this.watchRoot(job.root);
        }
        this.emit('root-done', job.root.id);
        this.emit(job.root.kind === 'media' ? 'media-changed' : 'changed', ['file', 'folder']);
        this.current = null;
        this.next();
        break;
      }
      case 'error':
        this.emit('error', new Error(m.message));
        break;
    }
  }

  private setProgress(patch: Partial<IndexProgress>, force = false): void {
    this.progress = { ...this.progress, ...patch };
    const now = Date.now();
    if (force || now - this.lastEmit > 150) {
      this.lastEmit = now;
      this.emit('progress', this.getProgress());
    }
  }

  // ── filesystem change monitoring ─────────────────────────────────────
  watchRoot(root: IndexRoot): void {
    if (this.watchers.has(root.id) || !existsSync(root.path)) return;
    try {
      const w = watch(root.path, { recursive: true, persistent: false }, (_evt, filename) => {
        if (!filename) return;
        const full = join(root.path, filename.toString());
        let set = this.pendingChanges.get(root.id);
        if (!set) this.pendingChanges.set(root.id, (set = new Set()));
        set.add(full);
        if (this.changeTimer) clearTimeout(this.changeTimer);
        this.changeTimer = setTimeout(() => this.flushChanges(), 800);
      });
      w.on('error', () => this.unwatch(root.id));
      this.watchers.set(root.id, w);
    } catch {
      /* watching unsupported for this path */
    }
  }

  unwatch(rootId: number): void {
    this.watchers.get(rootId)?.close();
    this.watchers.delete(rootId);
  }

  private flushChanges(): void {
    const roots = new Map(this.library.roots().map((r) => [r.id, r]));
    const exclude = compileExcludes(this.settings.get('library.excludePatterns'));
    let fileChanged = false;
    const mediaPaths: { rootId: number; path: string }[] = [];
    for (const [rootId, paths] of this.pendingChanges) {
      const root = roots.get(rootId);
      if (!root) continue;
      for (const p of paths) {
        const rel = p.slice(root.path.length).split(sep);
        if (rel.some((seg) => seg && exclude(seg))) continue;
        let st: ReturnType<typeof statSync> | null = null;
        try {
          st = statSync(p);
        } catch {
          st = null;
        }
        if (root.kind === 'files') {
          if (!st) {
            if (this.library.deleteByUid(fileUid(p)) !== null) fileChanged = true;
          } else {
            const ext = extname(p).slice(1).toLowerCase();
            this.library.upsert(entryToItem({ path: p, name: basename(p), ext: st.isDirectory() ? '' : ext, isDir: st.isDirectory(), size: st.isDirectory() ? 0 : st.size, mtime: Math.floor(st.mtimeMs) }, rootId, this.scanIdOf(rootId)));
            fileChanged = true;
          }
        } else {
          const ext = extname(p).slice(1).toLowerCase();
          if (!AUDIO_EXTS.has(ext)) continue;
          if (!st) this.media.removeByPath(p);
          else mediaPaths.push({ rootId, path: p });
        }
      }
    }
    this.pendingChanges.clear();
    if (fileChanged) this.emit('changed', ['file', 'folder']);
    if (mediaPaths.length) {
      const byRoot = new Map<number, string[]>();
      for (const m of mediaPaths) byRoot.set(m.rootId, [...(byRoot.get(m.rootId) ?? []), m.path]);
      for (const [rootId, paths] of byRoot) this.ensureWorker().postMessage({ type: 'metadata', jobId: 0, rootId, paths, artDir: this.artDir } satisfies WorkerRequest);
    } else if (!fileChanged) {
      this.emit('media-changed');
    }
  }

  private scanIdOf(rootId: number): number {
    // Watched updates keep the item alive for the next prune by matching the latest scan id.
    return this.library.latestScanId(rootId);
  }

  watchAll(): void {
    for (const r of this.library.roots()) if (r.enabled && r.lastScanAt) this.watchRoot(r);
  }

  async dispose(): Promise<void> {
    for (const id of [...this.watchers.keys()]) this.unwatch(id);
    if (this.changeTimer) clearTimeout(this.changeTimer);
    await this.worker?.terminate();
    this.worker = null;
  }
}
