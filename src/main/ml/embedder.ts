// Smart search: downloads the small sentence model once (when the user turns smart search on),
// checks it against a pinned SHA-256, then embeds remembered pages in the background and
// search queries on demand. Model: sentence-transformers all-MiniLM-L6-v2 (Apache-2.0).

import { net } from 'electron';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { EmbedReply } from '../workers/embed-worker';
import type { PageMemory } from '../services/page-memory';
import { WordPiece } from './wordpiece';

export const MODEL_FILES = [
  { name: 'model.onnx', url: 'https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/751bff37182d3f1213fa05d7196b954e230abad9/onnx/model_quantized.onnx', sha256: 'afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1', size: 22972370 },
  { name: 'vocab.txt', url: 'https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2/resolve/1110a243fdf4706b3f48f1d95db1a4f5529b4d41/vocab.txt', sha256: '07eced375cec144d27c900241f3e339478dec958f92fddbc551f295c992038a3', size: 231508 },
] as const;

export type SmartState = 'off' | 'downloading' | 'ready' | 'error';
export interface SmartStatus { state: SmartState; progress: number; error: string | null; pages: number; embedded: number; modelBytes: number }

export class Embedder {
  private state: SmartState = 'off';
  private progress = 0;
  private error: string | null = null;
  private worker: Worker | null = null;
  private seq = 0;
  private waiting = new Map<number, (r: EmbedReply) => void>();
  private busy = false;
  private wp: WordPiece | null = null;

  constructor(
    private dir: string,
    private ortDir: string,
    private workerPath: string,
    private pages: PageMemory,
    private onChange: () => void,
  ) {}

  private installed(): boolean {
    return MODEL_FILES.every((f) => existsSync(join(this.dir, f.name)) && statSync(join(this.dir, f.name)).size === f.size);
  }

  status(): SmartStatus {
    const c = this.pages.count();
    return { state: this.state, progress: this.progress, error: this.error, pages: c.pages, embedded: c.embedded, modelBytes: this.installed() ? MODEL_FILES.reduce((n, f) => n + f.size, 0) : 0 };
  }

  get ready(): boolean {
    return this.state === 'ready';
  }

  /** Turn smart search on: fetch the model if needed, then start embedding in the background. */
  async enable(): Promise<void> {
    if (this.state === 'ready' || this.state === 'downloading') return;
    this.error = null;
    try {
      if (!this.installed()) await this.download();
      this.state = 'ready';
      this.onChange();
      void this.drain();
    } catch (e) {
      this.state = 'error';
      this.error = (e as Error).message;
      this.onChange();
    }
  }

  disable(removeModel: boolean): void {
    this.state = 'off';
    void this.worker?.terminate();
    this.worker = null;
    if (removeModel) rmSync(this.dir, { recursive: true, force: true });
    this.onChange();
  }

  private async download(): Promise<void> {
    this.state = 'downloading';
    this.progress = 0;
    this.onChange();
    mkdirSync(this.dir, { recursive: true });
    const total = MODEL_FILES.reduce((n, f) => n + f.size, 0);
    let done = 0;
    for (const f of MODEL_FILES) {
      const res = await net.fetch(f.url, { signal: AbortSignal.timeout(180_000) } as RequestInit);
      if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}) for ${f.name}`);
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let got = 0;
      let lastTick = 0;
      for (;;) {
        const { done: end, value } = await reader.read();
        if (end) break;
        chunks.push(value);
        got += value.length;
        if (got - lastTick > 1_000_000) {
          lastTick = got;
          this.progress = (done + got) / total;
          this.onChange();
        }
      }
      const buf = Buffer.concat(chunks);
      const hash = createHash('sha256').update(buf).digest('hex');
      if (hash !== f.sha256) throw new Error(`${f.name} didn’t match its expected checksum, so it wasn’t used.`);
      writeFileSync(join(this.dir, `${f.name}.part`), buf);
      renameSync(join(this.dir, `${f.name}.part`), join(this.dir, f.name));
      done += f.size;
    }
    this.progress = 1;
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(this.workerPath, { workerData: { ortDir: this.ortDir, modelPath: join(this.dir, 'model.onnx'), vocabPath: join(this.dir, 'vocab.txt') } });
    w.on('message', (m: EmbedReply) => {
      this.waiting.get(m.id)?.(m);
      this.waiting.delete(m.id);
    });
    w.on('error', (err: Error) => {
      for (const cb of this.waiting.values()) cb({ id: -1, error: err.message });
      this.waiting.clear();
      this.worker = null;
    });
    w.unref();
    this.worker = w;
    return w;
  }

  embed(texts: string[]): Promise<Float32Array[]> {
    if (!this.ready) return Promise.reject(new Error('Smart search is off'));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, (r) => (r.vectors ? resolve(r.vectors) : reject(new Error(r.error ?? 'embedding failed'))));
      this.ensureWorker().postMessage({ id, texts });
    });
  }

  /** Embed remembered pages that don't have vectors yet, a few at a time, without hurrying. */
  async drain(): Promise<void> {
    if (this.busy || !this.ready) return;
    this.busy = true;
    try {
      this.wp ??= new WordPiece(readFileSync(join(this.dir, 'vocab.txt'), 'utf8'));
      for (;;) {
        if (!this.ready) break;
        const batch = this.pages.pending(4);
        if (!batch.length) break;
        for (const p of batch) {
          const passages = [`${p.title}. ${this.wp.passages(p.body, 110, 1)[0] ?? ''}`, ...this.wp.passages(p.body, 128, 6).slice(1)];
          const vectors = await this.embed(passages);
          this.pages.setVectors(p.url, vectors);
        }
        this.onChange();
        await new Promise((r) => setTimeout(r, 150));
      }
    } catch (e) {
      console.warn('[smart-search]', (e as Error).message);
    } finally {
      this.busy = false;
    }
  }
}
