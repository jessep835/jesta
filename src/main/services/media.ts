import type { Database } from '../db/database';
import type { Album, Artist, Playlist, Track } from '../../shared/types';

type TrackRow = {
  id: number; path: string; title: string; artist: string; album: string; album_artist: string; genre: string; track_no: number; disc_no: number;
  duration: number; year: number; art_key: string | null; favorite: number; play_count: number; last_played: number;
};

const toTrack = (r: TrackRow): Track => ({
  id: r.id,
  path: r.path,
  title: r.title,
  artist: r.artist,
  album: r.album,
  albumArtist: r.album_artist,
  genre: r.genre,
  trackNo: r.track_no,
  discNo: r.disc_no,
  duration: r.duration,
  year: r.year,
  artKey: r.art_key,
  favorite: !!r.favorite,
  playCount: r.play_count,
  lastPlayed: r.last_played,
});

export interface TrackUpsert {
  path: string;
  rootId: number;
  scanId: number;
  title: string;
  artist: string;
  album: string;
  albumArtist: string;
  genre: string;
  trackNo: number;
  discNo: number;
  duration: number;
  year: number;
  artKey: string | null;
  size: number;
  mtime: number;
}

/** Album identity: album artist (or artist) + album title, case-insensitive. */
export function albumKey(albumArtist: string, album: string): string {
  return `${albumArtist.trim().toLowerCase()}\u241F${album.trim().toLowerCase()}`;
}

const ALBUM_ARTIST_SQL = "COALESCE(NULLIF(album_artist, ''), artist)";

export class MediaStore {
  constructor(private db: Database) {}

  existing(path: string): { id: number; size: number; mtime: number } | undefined {
    return this.db.get('SELECT id, size, mtime FROM tracks WHERE path = ?', path);
  }

  /** path → mtime for tracks under a root directory (used to skip unchanged files). */
  knownUnder(rootPath: string): Record<string, number> {
    const prefix = rootPath.replace(/[\\/]+$/, '').toLowerCase() + '\\';
    const out: Record<string, number> = {};
    for (const r of this.db.all<{ path: string; mtime: number }>('SELECT path, mtime FROM tracks')) {
      if (r.path.toLowerCase().startsWith(prefix)) out[r.path] = r.mtime;
    }
    return out;
  }

  touch(id: number, scanId: number): void {
    this.db.run('UPDATE tracks SET scan_id = ? WHERE id = ?', scanId, id);
  }

  upsert(t: TrackUpsert): number {
    const ex = this.existing(t.path);
    if (ex) {
      this.db.run(
        'UPDATE tracks SET root_id=?, scan_id=?, title=?, artist=?, album=?, album_artist=?, genre=?, track_no=?, disc_no=?, duration=?, year=?, art_key=?, size=?, mtime=? WHERE id=?',
        t.rootId, t.scanId, t.title, t.artist, t.album, t.albumArtist, t.genre, t.trackNo, t.discNo, t.duration, t.year, t.artKey, t.size, t.mtime, ex.id,
      );
      return ex.id;
    }
    return this.db.run(
      'INSERT INTO tracks(path, root_id, scan_id, title, artist, album, album_artist, genre, track_no, disc_no, duration, year, art_key, size, mtime) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      t.path, t.rootId, t.scanId, t.title, t.artist, t.album, t.albumArtist, t.genre, t.trackNo, t.discNo, t.duration, t.year, t.artKey, t.size, t.mtime,
    ).lastInsertRowid;
  }

  removeByPath(path: string): void {
    this.db.run('DELETE FROM tracks WHERE path = ?', path);
  }

  pruneRoot(rootId: number, scanId: number): number {
    return this.db.run('DELETE FROM tracks WHERE root_id = ? AND scan_id != ?', rootId, scanId).changes;
  }

  get(id: number): Track | null {
    const r = this.db.get<TrackRow>('SELECT * FROM tracks WHERE id = ?', id);
    return r ? toTrack(r) : null;
  }

  tracks(opts: { text?: string; album?: string; artist?: string; playlistId?: number; favoritesOnly?: boolean; recent?: boolean; ids?: number[] } = {}): Track[] {
    if (opts.ids) {
      if (!opts.ids.length) return [];
      const rows = new Map(this.db.all<TrackRow>(`SELECT * FROM tracks WHERE id IN (${opts.ids.map(() => '?').join(',')})`, ...opts.ids).map((r) => [r.id, toTrack(r)]));
      return opts.ids.map((id) => rows.get(id)).filter((t): t is Track => !!t);
    }
    if (opts.playlistId) {
      return this.db
        .all<TrackRow>('SELECT t.* FROM playlist_tracks p JOIN tracks t ON t.id = p.track_id WHERE p.playlist_id = ? ORDER BY p.position', opts.playlistId)
        .map(toTrack);
    }
    const where: string[] = [];
    const params: string[] = [];
    if (opts.album !== undefined) {
      const [artist, album] = opts.album.split('\u241F');
      where.push(`LOWER(${ALBUM_ARTIST_SQL}) = ? AND LOWER(album) = ?`);
      params.push(artist ?? '', album ?? '');
    }
    if (opts.artist !== undefined) {
      where.push(`(LOWER(artist) = LOWER(?) OR LOWER(album_artist) = LOWER(?))`);
      params.push(opts.artist, opts.artist);
    }
    if (opts.favoritesOnly) where.push('favorite = 1');
    if (opts.recent) where.push('last_played > 0');
    if (opts.text?.trim()) {
      for (const w of opts.text.trim().split(/\s+/).slice(0, 5)) {
        const l = `%${w.replace(/[%_\\]/g, (c) => '\\' + c)}%`;
        where.push("(title LIKE ? ESCAPE '\\' OR artist LIKE ? ESCAPE '\\' OR album LIKE ? ESCAPE '\\')");
        params.push(l, l, l);
      }
    }
    const order = opts.recent ? 'last_played DESC' : opts.album !== undefined ? 'disc_no, track_no, title COLLATE NOCASE' : `${ALBUM_ARTIST_SQL} COLLATE NOCASE, album COLLATE NOCASE, disc_no, track_no`;
    return this.db.all<TrackRow>(`SELECT * FROM tracks ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${order} LIMIT ${opts.recent ? 50 : 20000}`, ...params).map(toTrack);
  }

  albums(artist?: string): Album[] {
    const rows = this.db.all<{ name: string; artist: string; year: number; art: string | null; n: number; dur: number }>(
      `SELECT album AS name, ${ALBUM_ARTIST_SQL} AS artist, MAX(year) AS year, MAX(art_key) AS art, COUNT(*) AS n, SUM(duration) AS dur
       FROM tracks ${artist ? `WHERE LOWER(artist) = LOWER(?) OR LOWER(album_artist) = LOWER(?)` : ''}
       GROUP BY LOWER(${ALBUM_ARTIST_SQL}), LOWER(album) ORDER BY ${ALBUM_ARTIST_SQL} COLLATE NOCASE, year, album COLLATE NOCASE`,
      ...(artist ? [artist, artist] : []),
    );
    return rows.map((r) => ({ key: albumKey(r.artist, r.name), name: r.name || 'Unknown album', artist: r.artist || 'Unknown artist', year: r.year, artKey: r.art, trackCount: Number(r.n), duration: r.dur }));
  }

  artists(): Artist[] {
    return this.db
      .all<{ name: string; albums: number; n: number; art: string | null }>(
        `SELECT ${ALBUM_ARTIST_SQL} AS name, COUNT(DISTINCT LOWER(album)) AS albums, COUNT(*) AS n, MAX(art_key) AS art FROM tracks GROUP BY LOWER(${ALBUM_ARTIST_SQL}) ORDER BY name COLLATE NOCASE`,
      )
      .map((r) => ({ name: r.name || 'Unknown artist', albumCount: Number(r.albums), trackCount: Number(r.n), artKey: r.art }));
  }

  setFavorite(id: number, fav: boolean): void {
    this.db.run('UPDATE tracks SET favorite = ? WHERE id = ?', fav ? 1 : 0, id);
  }

  recordPlay(id: number): void {
    this.db.run('UPDATE tracks SET play_count = play_count + 1, last_played = ? WHERE id = ?', Date.now(), id);
  }

  playlists(): Playlist[] {
    return this.db
      .all<{ id: number; name: string; created_at: number; n: number }>('SELECT p.*, (SELECT COUNT(*) FROM playlist_tracks pt WHERE pt.playlist_id = p.id) AS n FROM playlists p ORDER BY name COLLATE NOCASE')
      .map((p) => ({ id: p.id, name: p.name, createdAt: p.created_at, trackCount: Number(p.n) }));
  }

  createPlaylist(name: string, trackIds: number[] = []): Playlist {
    const id = this.db.run('INSERT INTO playlists(name, created_at) VALUES (?,?)', name.trim() || 'Playlist', Date.now()).lastInsertRowid;
    if (trackIds.length) this.addToPlaylist(id, trackIds);
    return this.playlists().find((p) => p.id === id)!;
  }

  renamePlaylist(id: number, name: string): void {
    this.db.run('UPDATE playlists SET name = ? WHERE id = ?', name, id);
  }

  deletePlaylist(id: number): void {
    this.db.run('DELETE FROM playlists WHERE id = ?', id);
  }

  addToPlaylist(id: number, trackIds: number[]): void {
    this.db.tx(() => {
      let pos = Number(this.db.get<{ p: number }>('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM playlist_tracks WHERE playlist_id = ?', id)?.p ?? 0);
      for (const t of trackIds) this.db.run('INSERT INTO playlist_tracks(playlist_id, track_id, position) VALUES (?,?,?)', id, t, pos++);
    });
  }

  removeFromPlaylist(id: number, trackId: number): void {
    this.db.tx(() => {
      this.db.run('DELETE FROM playlist_tracks WHERE playlist_id = ? AND track_id = ?', id, trackId);
      const rest = this.db.all<{ track_id: number; position: number }>('SELECT track_id, position FROM playlist_tracks WHERE playlist_id = ? ORDER BY position', id);
      this.db.run('DELETE FROM playlist_tracks WHERE playlist_id = ?', id);
      rest.forEach((r, i) => this.db.run('INSERT INTO playlist_tracks(playlist_id, track_id, position) VALUES (?,?,?)', id, r.track_id, i));
    });
  }

  count(): number {
    return Number(this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM tracks')?.n ?? 0);
  }
}
