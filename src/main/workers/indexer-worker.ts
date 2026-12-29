// Background indexing worker (worker_threads). Walks user-selected roots off the main thread,
// extracts audio metadata and album art, and streams batches back to the main process,
// which owns all database writes.

import { parentPort } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { walk } from './walker';
import { compileExcludes, AUDIO_EXTS } from '../../shared/defaults';

export type WorkerRequest =
  | { type: 'scan'; jobId: number; rootId: number; root: string; kind: 'files' | 'media'; excludes: string[]; known: Record<string, number>; artDir: string; throttle: boolean }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'cancel' }
  | { type: 'metadata'; jobId: number; rootId: number; paths: string[]; artDir: string };

export interface FileEntry { path: string; name: string; ext: string; isDir: boolean; size: number; mtime: number }
export interface TrackMeta {
  path: string; size: number; mtime: number; title: string; artist: string; album: string; albumArtist: string; genre: string;
  trackNo: number; discNo: number; duration: number; year: number; artKey: string | null;
}

export type WorkerMessage =
  | { type: 'files'; jobId: number; rootId: number; entries: FileEntry[]; scanned: number; current: string }
  | { type: 'unchanged'; jobId: number; rootId: number; paths: string[] }
  | { type: 'tracks'; jobId: number; rootId: number; tracks: TrackMeta[]; scanned: number; current: string }
  | { type: 'done'; jobId: number; rootId: number; scanned: number; cancelled: boolean }
  | { type: 'error'; jobId: number; message: string };

let paused = false;
let cancelled = false;
let resumeWaiters: (() => void)[] = [];
const gate = () => (paused ? new Promise<void>((r) => resumeWaiters.push(r)) : Promise.resolve());
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type ParseFile = (path: string, opts?: { duration?: boolean; skipCovers?: boolean }) => Promise<{
  common: { title?: string; artist?: string; album?: string; albumartist?: string; genre?: string[]; track: { no: number | null }; disk: { no: number | null }; year?: number; picture?: { data: Uint8Array; format: string }[] };
  format: { duration?: number };
}>;
let parseFileFn: ParseFile | null = null;
async function getParser(): Promise<ParseFile> {
  if (!parseFileFn) {
    const mm = await import('music-metadata');
    parseFileFn = mm.parseFile as unknown as ParseFile;
  }
  return parseFileFn;
}

export function titleFromFilename(path: string): { title: string; trackNo: number; artist: string } {
  let name = basename(path, extname(path));
  let trackNo = 0;
  let artist = '';
  const num = /^(\d{1,3})[\s._-]+(.+)$/.exec(name);
  if (num) {
    trackNo = Number(num[1]);
    name = num[2];
  }
  const dash = /^(.+?)\s+-\s+(.+)$/.exec(name);
  if (dash) {
    artist = dash[1].trim();
    name = dash[2];
  }
  return { title: name.replace(/_/g, ' ').trim(), trackNo, artist };
}

async function readTrack(path: string, size: number, mtime: number, artDir: string): Promise<TrackMeta> {
  const fallback = titleFromFilename(path);
  const folder = basename(join(path, '..'));
  try {
    const parse = await getParser();
    const meta = await parse(path, { duration: true });
    const c = meta.common;
    let artKey: string | null = null;
    const pic = c.picture?.[0];
    if (pic && pic.data?.length) {
      const hash = createHash('sha1').update(pic.data).digest('hex').slice(0, 24);
      const ext = /png/i.test(pic.format) ? 'png' : 'jpg';
      artKey = `${hash}.${ext}`;
      const out = join(artDir, artKey);
      if (!existsSync(out)) writeFileSync(out, pic.data);
    }
    return {
      path, size, mtime,
      title: c.title?.trim() || fallback.title,
      artist: c.artist?.trim() || fallback.artist || 'Unknown artist',
      album: c.album?.trim() || folder || 'Unknown album',
      albumArtist: c.albumartist?.trim() || '',
      genre: c.genre?.[0]?.trim() ?? '',
      trackNo: c.track?.no ?? fallback.trackNo,
      discNo: c.disk?.no ?? 0,
      duration: meta.format.duration ?? 0,
      year: c.year ?? 0,
      artKey,
    };
  } catch {
    return { path, size, mtime, title: fallback.title, artist: fallback.artist || 'Unknown artist', album: folder || 'Unknown album', albumArtist: '', genre: '', trackNo: fallback.trackNo, discNo: 0, duration: 0, year: 0, artKey: null };
  }
}

async function scanFiles(req: Extract<WorkerRequest, { type: 'scan' }>) {
  const exclude = compileExcludes(req.excludes);
  let batch: FileEntry[] = [];
  let scanned = 0;
  for await (const e of walk(req.root, { exclude, includeDirs: true, gate, cancelled: () => cancelled })) {
    batch.push(e);
    scanned++;
    if (batch.length >= 400) {
      post({ type: 'files', jobId: req.jobId, rootId: req.rootId, entries: batch, scanned, current: e.path });
      batch = [];
      if (req.throttle) await sleep(8);
    }
  }
  if (batch.length) post({ type: 'files', jobId: req.jobId, rootId: req.rootId, entries: batch, scanned, current: '' });
  post({ type: 'done', jobId: req.jobId, rootId: req.rootId, scanned, cancelled });
}

async function scanMedia(req: Extract<WorkerRequest, { type: 'scan' }>) {
  const exclude = compileExcludes(req.excludes);
  mkdirSync(req.artDir, { recursive: true });
  let tracks: TrackMeta[] = [];
  let unchanged: string[] = [];
  let scanned = 0;
  for await (const e of walk(req.root, { exclude, fileFilter: (x) => AUDIO_EXTS.has(x), gate, cancelled: () => cancelled })) {
    scanned++;
    const known = req.known[e.path];
    if (known !== undefined && known === e.mtime) {
      unchanged.push(e.path);
      if (unchanged.length >= 500) {
        post({ type: 'unchanged', jobId: req.jobId, rootId: req.rootId, paths: unchanged });
        unchanged = [];
      }
      continue;
    }
    tracks.push(await readTrack(e.path, e.size, e.mtime, req.artDir));
    if (tracks.length >= 40) {
      post({ type: 'tracks', jobId: req.jobId, rootId: req.rootId, tracks, scanned, current: e.path });
      tracks = [];
      if (req.throttle) await sleep(5);
    }
  }
  if (unchanged.length) post({ type: 'unchanged', jobId: req.jobId, rootId: req.rootId, paths: unchanged });
  if (tracks.length) post({ type: 'tracks', jobId: req.jobId, rootId: req.rootId, tracks, scanned, current: '' });
  post({ type: 'done', jobId: req.jobId, rootId: req.rootId, scanned, cancelled });
}

function post(msg: WorkerMessage) {
  parentPort?.postMessage(msg);
}

let queue: Promise<void> = Promise.resolve();

parentPort?.on('message', (req: WorkerRequest) => {
  switch (req.type) {
    case 'pause':
      paused = true;
      return;
    case 'resume':
      paused = false;
      resumeWaiters.forEach((r) => r());
      resumeWaiters = [];
      return;
    case 'cancel':
      cancelled = true;
      paused = false;
      resumeWaiters.forEach((r) => r());
      resumeWaiters = [];
      return;
    case 'scan':
      queue = queue.then(async () => {
        cancelled = false;
        try {
          await (req.kind === 'media' ? scanMedia(req) : scanFiles(req));
        } catch (e) {
          post({ type: 'error', jobId: req.jobId, message: String((e as Error)?.message ?? e) });
          post({ type: 'done', jobId: req.jobId, rootId: req.rootId, scanned: 0, cancelled: true });
        }
      });
      return;
    case 'metadata':
      queue = queue.then(async () => {
        mkdirSync(req.artDir, { recursive: true });
        const { stat } = await import('node:fs/promises');
        const tracks: TrackMeta[] = [];
        for (const p of req.paths) {
          try {
            const st = await stat(p);
            tracks.push(await readTrack(p, st.size, Math.floor(st.mtimeMs), req.artDir));
          } catch {
            /* removed */
          }
        }
        post({ type: 'tracks', jobId: req.jobId, rootId: req.rootId, tracks, scanned: tracks.length, current: '' });
      });
      return;
  }
});
