// Streamed music, played inside JESTA's own player:
//  • Audius — an open, artist-run music platform whose public API serves full tracks for free.
//  • Radio Browser — a community directory of internet radio stations (no key, no account).
// Responses are treated as untrusted: every field is type-checked, text is trimmed and
// only http(s) URLs are passed on. Nothing about the user is sent beyond the search text.

import type { Database } from '../db/database';
import type { RemoteSource, StreamProvider, Track } from '../../shared/types';

const AUDIUS_DISCOVERY = 'https://api.audius.co';
const AUDIUS_APP = 'JESTA';
const RADIO_HOSTS = ['https://de1.api.radio-browser.info', 'https://fi1.api.radio-browser.info', 'https://de2.api.radio-browser.info'];
const TIMEOUT_MS = 12_000;


type Json = Record<string, unknown>;

const str = (v: unknown, max = 300): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
export const safeUrl = (v: unknown): string | null => {
  const s = str(v, 2048);
  if (!s) return null;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
};

/** Stable negative id for a streamed item, so the player can mix it with library tracks. */
export function remoteId(provider: StreamProvider, sourceId: string): number {
  let h = 2166136261;
  for (const c of `${provider}:${sourceId}`) {
    h ^= c.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return -((h >>> 1) + 1);
}

function remoteTrack(t: { provider: StreamProvider; sourceId: string; title: string; artist: string; album: string; genre: string; duration: number; remote: Omit<RemoteSource, 'provider' | 'sourceId'> }): Track {
  return {
    id: remoteId(t.provider, t.sourceId),
    path: t.remote.pageUrl ?? t.remote.streamUrl,
    title: t.title,
    artist: t.artist,
    album: t.album,
    albumArtist: t.artist,
    genre: t.genre,
    trackNo: 0,
    discNo: 0,
    duration: t.duration,
    year: 0,
    artKey: null,
    favorite: false,
    playCount: 0,
    lastPlayed: 0,
    remote: { provider: t.provider, sourceId: t.sourceId, ...t.remote },
  };
}

async function getJson(url: string, userAgent: string): Promise<unknown> {
  const res = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': userAgent }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** Map one Audius API track; null when it can't be streamed. */
export function mapAudiusTrack(raw: unknown, host: string): Track | null {
  if (!raw || typeof raw !== 'object') return null;
  const t = raw as Json;
  const id = str(t.id, 64);
  if (!/^[A-Za-z0-9]+$/.test(id) || t.is_streamable === false || t.is_delete === true) return null;
  const user = (t.user ?? {}) as Json;
  const art = (t.artwork ?? {}) as Json;
  const plays = num(t.play_count);
  const permalink = str(t.permalink, 500);
  return remoteTrack({
    provider: 'audius',
    sourceId: id,
    title: str(t.title) || 'Untitled',
    artist: str(user.name) || str(user.handle) || 'Unknown artist',
    album: '',
    genre: str(t.genre, 60),
    duration: Math.max(0, num(t.duration)),
    remote: {
      streamUrl: `${host}/v1/tracks/${id}/stream?app_name=${AUDIUS_APP}`,
      artUrl: safeUrl(art['480x480']) ?? safeUrl(art['150x150']),
      live: false,
      pageUrl: permalink.startsWith('/') ? `https://audius.co${permalink}` : null,
      detail: [str(t.genre, 60), plays ? `${plays.toLocaleString('en')} plays` : ''].filter(Boolean).join(' · '),
    },
  });
}

/** Map one Radio Browser station; null when it has no usable stream. */
export function mapStation(raw: unknown): Track | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Json;
  const id = str(s.stationuuid, 64);
  const stream = safeUrl(s.url_resolved) ?? safeUrl(s.url);
  if (!/^[0-9a-f-]{36}$/i.test(id) || !stream || num(s.lastcheckok) === 0) return null;
  const tags = str(s.tags, 200).split(',').map((x) => x.trim()).filter(Boolean).slice(0, 3);
  const country = str(s.country, 80);
  const bitrate = num(s.bitrate);
  return remoteTrack({
    provider: 'radio',
    sourceId: id,
    title: str(s.name, 200) || 'Radio station',
    artist: country || 'Internet radio',
    album: 'Live radio',
    genre: tags[0] ?? '',
    duration: 0,
    remote: {
      streamUrl: stream,
      artUrl: safeUrl(s.favicon),
      live: true,
      pageUrl: safeUrl(s.homepage),
      detail: [tags.join(', '), str(s.codec, 20), bitrate ? `${bitrate} kbps` : ''].filter(Boolean).join(' · '),
    },
  });
}

export class StreamingService {
  private audiusHost: string | null = null;
  private readonly ua: string;

  constructor(private readonly db: Database, version: string) {
    this.ua = `JESTA/${version}`;
  }

  // ── Audius ────────────────────────────────────────────────────────
  private async host(): Promise<string> {
    if (this.audiusHost) return this.audiusHost;
    const j = (await getJson(AUDIUS_DISCOVERY, this.ua)) as Json;
    const hosts = Array.isArray(j.data) ? j.data.map((h) => safeUrl(h)).filter((h): h is string => !!h && h.startsWith('https:')) : [];
    this.audiusHost = (hosts[0] ?? AUDIUS_DISCOVERY).replace(/\/$/, '');
    return this.audiusHost;
  }

  private async audius(path: string, params: Record<string, string>): Promise<Track[]> {
    const host = await this.host();
    const qs = new URLSearchParams({ ...params, app_name: AUDIUS_APP });
    try {
      const j = (await getJson(`${host}${path}?${qs}`, this.ua)) as Json;
      return (Array.isArray(j.data) ? j.data : []).map((t) => mapAudiusTrack(t, host)).filter((t): t is Track => !!t);
    } catch (e) {
      this.audiusHost = null; // pick a fresh host next time
      throw e;
    }
  }

  trending(genre?: string): Promise<Track[]> {
    return this.audius('/v1/tracks/trending', { time: 'week', ...(genre ? { genre } : {}) });
  }

  searchTracks(query: string): Promise<Track[]> {
    return this.audius('/v1/tracks/search', { query: query.slice(0, 120) });
  }

  // ── Radio Browser ─────────────────────────────────────────────────
  private async radio(path: string, params: Record<string, string> = {}): Promise<Track[]> {
    const qs = new URLSearchParams({ hidebroken: 'true', ...params });
    let last: unknown = null;
    for (const h of RADIO_HOSTS) {
      try {
        const j = await getJson(`${h}${path}?${qs}`, this.ua);
        const seen = new Set<string>();
        return (Array.isArray(j) ? j : []).map(mapStation).filter((t): t is Track => {
          if (!t) return false;
          const k = t.title.toLowerCase();
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
      } catch (e) {
        last = e;
      }
    }
    throw last instanceof Error ? last : new Error('Radio directory unavailable');
  }

  topStations(): Promise<Track[]> {
    return this.radio('/json/stations/topclick/80');
  }

  searchStations(opts: { query?: string; tag?: string; countryCode?: string }): Promise<Track[]> {
    const p: Record<string, string> = { limit: '80', order: 'clickcount', reverse: 'true' };
    if (opts.query) p.name = opts.query.slice(0, 120);
    if (opts.tag) p.tag = opts.tag.slice(0, 60);
    if (opts.countryCode && /^[A-Z]{2}$/.test(opts.countryCode)) p.countrycode = opts.countryCode;
    return this.radio('/json/stations/search', p);
  }

  /** Radio Browser asks clients to report plays so popular stations rank well. */
  reportStationPlay(stationId: string): void {
    if (!/^[0-9a-f-]{36}$/i.test(stationId)) return;
    void fetch(`${RADIO_HOSTS[0]}/json/url/${stationId}`, { headers: { 'User-Agent': this.ua }, signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => undefined);
  }

  // ── Saved ─────────────────────────────────────────────────────────
  saved(): Track[] {
    return this.db
      .all<{ data: string }>('SELECT data FROM saved_streams ORDER BY added_at DESC')
      .map((r) => {
        try {
          return JSON.parse(r.data) as Track;
        } catch {
          return null;
        }
      })
      .filter((t): t is Track => !!t && !!t.remote)
      .map((t) => ({ ...t, favorite: true }));
  }

  savedIds(): Set<number> {
    return new Set(this.saved().map((t) => t.id));
  }

  setSaved(track: Track, saved: boolean): void {
    const r = track.remote;
    if (!r) return;
    if (!saved) {
      this.db.run('DELETE FROM saved_streams WHERE provider = ? AND source_id = ?', r.provider, r.sourceId);
      return;
    }
    // Store only the fields we produced; re-validate URLs that came back from the renderer.
    const clean: Track = {
      ...track,
      id: remoteId(r.provider, r.sourceId),
      favorite: true,
      remote: { ...r, streamUrl: safeUrl(r.streamUrl) ?? '', artUrl: safeUrl(r.artUrl), pageUrl: safeUrl(r.pageUrl) },
    };
    if (!clean.remote!.streamUrl) return;
    this.db.run(
      'INSERT INTO saved_streams(provider, source_id, data, added_at) VALUES (?,?,?,?) ON CONFLICT(provider, source_id) DO UPDATE SET data = excluded.data',
      r.provider, r.sourceId, JSON.stringify(clean), Date.now(),
    );
  }
}
