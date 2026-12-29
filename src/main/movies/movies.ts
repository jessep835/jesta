// JESTA Movies: free films from the Internet Archive, listed by a catalog bundled with the app
// (see scripts/build-movie-catalog.mjs for how films qualify). Videos stream straight from
// archive.org; nothing about the viewer is sent beyond the normal requests for the video.

import { readFileSync } from 'node:fs';
import type { Database } from '../db/database';
import type { Movie, MoviePlayback, MovieProgress } from '../../shared/types';
import { downloadUrl, isArchiveId, pickSubtitles, pickVideo, srtToVtt, type ArchiveMeta } from './archive';

const UA = 'JESTA (+https://github.com/jessep835/jesta)';
const META_TTL_MS = 60 * 60_000;
const MAX_SUBTITLE_BYTES = 2 * 1024 * 1024;
/** Counts as watched once this close to the end (credits). */
const FINISH_MARGIN = 0.95;

interface CatalogFile { generated: string; cutoffYear: number; films: Movie[] }

const str = (v: unknown, max = 400) => (typeof v === 'string' ? v.slice(0, max) : '');
const httpsUrl = (v: unknown): string | null => {
  const s = str(v, 1000);
  try {
    return s && new URL(s).protocol === 'https:' ? s : null;
  } catch {
    return null;
  }
};

/** Validates the bundled catalog defensively: it is data, so a bad entry is dropped, never trusted. */
export function parseCatalog(raw: unknown): { films: Movie[]; generated: string; cutoffYear: number } {
  const file = (raw ?? {}) as Partial<CatalogFile>;
  const films: Movie[] = [];
  const seen = new Set<string>();
  for (const f of Array.isArray(file.films) ? file.films : []) {
    const x = (f ?? {}) as unknown as Record<string, unknown>;
    const id = str(x.id, 20);
    const sources = (Array.isArray(x.sources) ? x.sources : []).filter(isArchiveId).slice(0, 3);
    if (!/^Q\d+$/.test(id) || seen.has(id) || !sources.length || !str(x.title)) continue;
    seen.add(id);
    const strs = (v: unknown, n: number) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string').map((s) => s.slice(0, 80)).slice(0, n) : []);
    films.push({
      id,
      title: str(x.title, 200),
      year: typeof x.year === 'number' ? x.year : null,
      minutes: typeof x.minutes === 'number' && x.minutes > 0 ? x.minutes : null,
      genres: strs(x.genres, 12),
      directors: strs(x.directors, 3),
      cast: strs(x.cast, 6),
      blurb: str(x.blurb, 200),
      plot: str(x.plot, 1000),
      poster: httpsUrl(x.poster),
      wiki: httpsUrl(x.wiki),
      imdb: /^tt\d+$/.test(str(x.imdb, 20)) ? str(x.imdb, 20) : null,
      popularity: typeof x.popularity === 'number' ? x.popularity : 0,
      quality: typeof x.quality === 'number' ? x.quality : 0,
      basis: x.basis === 'pd' ? 'pd' : 'age',
      sources,
    });
  }
  return { films, generated: str(file.generated, 40), cutoffYear: typeof file.cutoffYear === 'number' ? file.cutoffYear : 0 };
}

export class Movies {
  private catalog: { films: Movie[]; generated: string; cutoffYear: number } | null = null;
  private byId = new Map<string, Movie>();
  private meta = new Map<string, { at: number; meta: ArchiveMeta | null }>();

  constructor(
    private readonly catalogPath: string,
    private readonly db: Database,
    private readonly fetchJson: (url: string) => Promise<unknown> = async (url) => {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
  ) {}

  list(): { films: Movie[]; generated: string; cutoffYear: number } {
    if (!this.catalog) {
      try {
        this.catalog = parseCatalog(JSON.parse(readFileSync(this.catalogPath, 'utf8')));
      } catch {
        this.catalog = { films: [], generated: '', cutoffYear: 0 };
      }
      this.byId = new Map(this.catalog.films.map((f) => [f.id, f]));
    }
    return this.catalog;
  }

  get(id: string): Movie | null {
    this.list();
    return this.byId.get(id) ?? null;
  }

  private async archiveMeta(id: string): Promise<ArchiveMeta | null> {
    const hit = this.meta.get(id);
    if (hit && Date.now() - hit.at < META_TTL_MS) return hit.meta;
    const meta = (await this.fetchJson(`https://archive.org/metadata/${encodeURIComponent(id)}`).catch(() => null)) as ArchiveMeta | null;
    this.meta.set(id, { at: Date.now(), meta });
    return meta;
  }

  /** Where to stream a film from: tries its Archive copies in order of quality. */
  async playback(movieId: string): Promise<MoviePlayback> {
    const film = this.get(movieId);
    if (!film) throw new Error('Unknown film');
    for (const source of film.sources) {
      const meta = await this.archiveMeta(source);
      const pick = pickVideo(meta, (film.minutes ?? 0) * 60);
      if (!pick) continue;
      return {
        movieId,
        source,
        page: `https://archive.org/details/${encodeURIComponent(source)}`,
        parts: pick.parts.map((p) => ({ url: downloadUrl(source, p.name), seconds: p.seconds, height: p.height })),
        subtitles: pickSubtitles(meta).map((s) => ({ name: s.name, label: s.label })),
      };
    }
    throw new Error('This film isn’t available from the Internet Archive right now. Try again later.');
  }

  /** A subtitle file as WebVTT text; only files the item really lists are fetched. */
  async subtitle(movieId: string, source: string, name: string): Promise<string> {
    const film = this.get(movieId);
    if (!film || !film.sources.includes(source)) throw new Error('Unknown film');
    const meta = await this.archiveMeta(source);
    if (!pickSubtitles(meta).some((s) => s.name === name)) throw new Error('Unknown subtitle file');
    const res = await fetch(downloadUrl(source, name), { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_SUBTITLE_BYTES) throw new Error('Subtitle file too large');
    const text = buf.toString('utf8');
    return /\.vtt$/i.test(name) ? text : srtToVtt(text);
  }

  // ── what you've watched ───────────────────────────────────────────────
  state(): { progress: Record<string, MovieProgress>; list: string[] } {
    const progress: Record<string, MovieProgress> = {};
    for (const r of this.db.all<{ movie_id: string; part: number; position: number; total: number; finished: number; updated_at: number }>('SELECT * FROM movie_progress')) {
      progress[r.movie_id] = { part: Number(r.part), position: Number(r.position), total: Number(r.total), finished: !!r.finished, updatedAt: Number(r.updated_at) };
    }
    const list = this.db.all<{ movie_id: string }>('SELECT movie_id FROM movie_list ORDER BY added_at DESC').map((r) => r.movie_id);
    return { progress, list };
  }

  setProgress(movieId: string, part: number, position: number, total: number, elapsed: number): void {
    if (!this.get(movieId)) return;
    // Only a believable position near the end of a real-length film counts as watched.
    const finished = total >= 120 && elapsed >= total * FINISH_MARGIN && elapsed <= total + 30;
    this.db.run(
      `INSERT INTO movie_progress(movie_id, part, position, total, finished, updated_at) VALUES (?,?,?,?,?,?)
       ON CONFLICT(movie_id) DO UPDATE SET part = excluded.part, position = excluded.position, total = excluded.total, finished = excluded.finished, updated_at = excluded.updated_at`,
      movieId, part, finished ? 0 : position, total, finished ? 1 : 0, Date.now(),
    );
  }

  setListed(movieId: string, listed: boolean): void {
    if (!this.get(movieId)) return;
    if (listed) this.db.run('INSERT OR IGNORE INTO movie_list(movie_id, added_at) VALUES (?,?)', movieId, Date.now());
    else this.db.run('DELETE FROM movie_list WHERE movie_id = ?', movieId);
  }

  forgetProgress(movieId?: string): void {
    if (movieId) this.db.run('DELETE FROM movie_progress WHERE movie_id = ?', movieId);
    else this.db.run('DELETE FROM movie_progress');
  }
}
