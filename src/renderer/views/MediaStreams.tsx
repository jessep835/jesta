// Streamed music inside JESTA: Discover (Audius), Radio (Radio Browser), Saved, and
// web music services that open as JESTA tabs. Everything plays in JESTA itself.
import { useCallback, useEffect, useState } from 'react';
import { useApp } from '../stores/app';
import { usePlayer } from '../stores/player';
import { invoke } from '../lib/api';
import { useDebounced } from '../lib/hooks';
import { Icon } from '../components/Icon';
import { Button, EmptyState, IconButton, Spinner, TextField, Thumb } from '../components/ui';
import { formatDuration } from '@shared/defaults';
import type { Track } from '@shared/types';

export const STREAM_GENRES = ['Electronic', 'Hip-Hop/Rap', 'Pop', 'Lo-Fi', 'Alternative', 'R&B/Soul', 'Rock', 'House', 'Ambient', 'Jazz', 'Classical', 'Latin'];
const RADIO_TAGS = ['pop', 'rock', 'dance', 'hiphop', 'jazz', 'classical', 'chillout', 'lofi', 'country', 'news', 'talk'];

interface ListState { tracks: Track[]; loading: boolean; error: string | null }

function useStream(load: () => Promise<Track[]>, deps: unknown[]): ListState & { reload: () => void } {
  const [st, setSt] = useState<ListState>({ tracks: [], loading: true, error: null });
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    setSt((s) => ({ ...s, loading: true, error: null }));
    load().then(
      (tracks) => live && setSt({ tracks, loading: false, error: null }),
      (e) => live && setSt({ tracks: [], loading: false, error: (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `load` closes over `deps`
  }, [...deps, n]);
  return { ...st, reload: () => setN((x) => x + 1) };
}

function Chips({ items, value, onChange }: { items: { id: string; label: string }[]; value: string; onChange: (id: string) => void }) {
  return (
    <div className="stream-chips" role="tablist">
      {items.map((c) => (
        <button key={c.id} role="tab" aria-selected={value === c.id} className={`stream-chip ${value === c.id ? 'is-active' : ''}`} onClick={() => onChange(c.id)}>
          {c.label}
        </button>
      ))}
    </div>
  );
}

function Header({ title, subtitle, children }: { title: string; subtitle: string; children?: React.ReactNode }) {
  return (
    <div className="media-head">
      <div className="surface-header" style={{ marginBottom: 14 }}>
        <div>
          <h1 className="surface-title">{title}</h1>
          <p className="surface-subtitle">{subtitle}</p>
        </div>
      </div>
      {children}
    </div>
  );
}

async function toggleSaved(t: Track) {
  try {
    await invoke('music:setSaved', { trackId: t.id, saved: !t.favorite });
    const cur = usePlayer.getState().current;
    if (cur?.id === t.id) usePlayer.setState({ current: { ...cur, favorite: !t.favorite } });
    usePlayer.getState().tracks.set(t.id, { ...t, favorite: !t.favorite });
  } catch (e) {
    useApp.getState().toast({ kind: 'error', title: 'Couldn’t save', body: (e as Error).message });
  }
}

function StreamList({ state, emptyTitle, emptyBody, emptyIcon }: { state: ListState & { reload: () => void }; emptyTitle: string; emptyBody?: string; emptyIcon: string }) {
  const currentId = usePlayer((s) => s.current?.id);
  const playing = usePlayer((s) => s.playing);
  const buffering = usePlayer((s) => s.buffering);
  const [favs, setFavs] = useState<Map<number, boolean>>(new Map());
  useEffect(() => window.jesta.on('music:savedChanged', () => setFavs(new Map())), []);

  if (state.loading) return <div className="stream-loading"><Spinner /> Loading…</div>;
  if (state.error)
    return (
      <EmptyState icon="wifi-off" title="Couldn’t load music" body={state.error}>
        <Button icon="refresh-cw" onClick={state.reload}>Try again</Button>
      </EmptyState>
    );
  if (!state.tracks.length) return <EmptyState icon={emptyIcon} title={emptyTitle} body={emptyBody} />;

  const list = state.tracks.map((t) => (favs.has(t.id) ? { ...t, favorite: favs.get(t.id)! } : t));
  const play = (i: number) => usePlayer.getState().playTracks(list, i);
  return (
    <div className="stream-list" role="list">
      {list.map((t, i) => {
        const isCur = currentId === t.id;
        return (
          <div key={t.id} role="listitem" className={`stream-row ${isCur ? 'is-current' : ''}`} onDoubleClick={() => play(i)}>
            <button className="stream-art" onClick={() => (isCur ? usePlayer.getState().toggle() : play(i))} aria-label={isCur && playing ? `Pause ${t.title}` : `Play ${t.title}`}>
              <Thumb src={t.remote?.artUrl} alt="" fallbackIcon={t.remote?.live ? 'radio' : 'music'} />
              <span className="stream-art-play">{isCur && buffering && playing ? <Spinner size={14} /> : <Icon name={isCur && playing ? 'pause' : 'play'} size={16} />}</span>
            </button>
            <span className="stream-text">
              <span className="ellipsis stream-title">{t.title}</span>
              <span className="ellipsis stream-sub">{t.artist}{t.remote?.detail ? ` · ${t.remote.detail}` : ''}</span>
            </span>
            <button className={`track-fav ${t.favorite ? 'is-on' : ''}`} aria-label={t.favorite ? 'Remove from saved' : 'Save'} data-tip={t.favorite ? 'Remove from saved' : 'Save'} onClick={() => {
              setFavs((m) => new Map(m).set(t.id, !t.favorite));
              void toggleSaved(t);
            }}>
              <Icon name="heart" size={14} />
            </button>
            <span className="stream-dur tnum">{t.remote?.live ? <span className="stream-live">LIVE</span> : t.duration ? formatDuration(t.duration) : ''}</span>
            <IconButton icon="list-plus" size="sm" label="Add to queue" onClick={() => usePlayer.getState().enqueue([t])} />
          </div>
        );
      })}
    </div>
  );
}

export function DiscoverView() {
  const [text, setText] = useState('');
  const q = useDebounced(text.trim(), 400);
  const [genre, setGenre] = useState('');
  const state = useStream(() => (q ? invoke('music:search', { query: q }) : invoke('music:trending', genre ? { genre } : {})), [q, genre]);
  return (
    <div className="surface-scroll">
      <div className="media-pad">
        <Header title="Discover" subtitle="Full tracks from independent artists on Audius, free to stream.">
          <TextField icon="search" placeholder="Search songs and artists" value={text} onChange={(e) => setText(e.target.value)} style={{ maxWidth: 420 }} />
          {!q && <Chips value={genre} onChange={setGenre} items={[{ id: '', label: 'Trending' }, ...STREAM_GENRES.map((g) => ({ id: g, label: g }))]} />}
        </Header>
        <StreamList state={state} emptyIcon="search" emptyTitle={q ? `Nothing found for “${q}”` : 'Nothing trending right now'} emptyBody={q ? 'Try another song or artist name.' : undefined} />
      </div>
    </div>
  );
}

function localCountry(): string | null {
  const region = new Intl.Locale(navigator.language).maximize().region;
  return region && /^[A-Z]{2}$/.test(region) ? region : null;
}

export function RadioView() {
  const [text, setText] = useState('');
  const q = useDebounced(text.trim(), 400);
  const country = localCountry();
  const [filter, setFilter] = useState('top');
  const state = useStream(() => {
    if (q) return invoke('radio:search', { query: q });
    if (filter === 'local' && country) return invoke('radio:search', { countryCode: country });
    if (filter !== 'top') return invoke('radio:search', { tag: filter });
    return invoke('radio:top');
  }, [q, filter]);
  const countryName = country ? new Intl.DisplayNames([navigator.language], { type: 'region' }).of(country) : null;
  return (
    <div className="surface-scroll">
      <div className="media-pad">
        <Header title="Radio" subtitle="Live stations from around the world, from the Radio Browser directory.">
          <TextField icon="search" placeholder="Search stations" value={text} onChange={(e) => setText(e.target.value)} style={{ maxWidth: 420 }} />
          {!q && (
            <Chips value={filter} onChange={setFilter} items={[
              { id: 'top', label: 'Popular' },
              ...(country ? [{ id: 'local', label: countryName ?? country }] : []),
              ...RADIO_TAGS.map((t) => ({ id: t, label: t === 'hiphop' ? 'Hip-hop' : t === 'lofi' ? 'Lo-fi' : t[0].toUpperCase() + t.slice(1) })),
            ]} />
          )}
        </Header>
        <StreamList state={state} emptyIcon="radio" emptyTitle={q ? `No stations match “${q}”` : 'No stations found'} />
      </div>
    </div>
  );
}

export function SavedView() {
  const [n, setN] = useState(0);
  useEffect(() => window.jesta.on('music:savedChanged', () => setN((x) => x + 1)), []);
  const state = useStream(() => invoke('music:saved'), [n]);
  return (
    <div className="surface-scroll">
      <div className="media-pad">
        <Header title="Saved" subtitle="Songs and stations you’ve saved with the heart." />
        <StreamList state={state} emptyIcon="heart" emptyTitle="Nothing saved yet" emptyBody="Use the heart on any song in Discover or any station in Radio to keep it here." />
      </div>
    </div>
  );
}

interface Service { id: string; name: string; url: string; host: string; desc: string; icon: string }
const SERVICES: Service[] = [
  { id: 'ytm', name: 'YouTube Music', url: 'https://music.youtube.com/', host: 'music.youtube.com', desc: 'Songs, albums and playlists. Sign in to use your library.', icon: 'circle-play' },
  { id: 'sc', name: 'SoundCloud', url: 'https://soundcloud.com/discover', host: 'soundcloud.com', desc: 'Tracks, mixes and new artists.', icon: 'cloud' },
  { id: 'bc', name: 'Bandcamp', url: 'https://bandcamp.com/discover', host: 'bandcamp.com', desc: 'Albums straight from artists and labels.', icon: 'disc-3' },
  { id: 'mc', name: 'Mixcloud', url: 'https://www.mixcloud.com/', host: 'www.mixcloud.com', desc: 'DJ mixes, radio shows and podcasts.', icon: 'radio' },
  { id: 'am', name: 'Audiomack', url: 'https://audiomack.com/', host: 'audiomack.com', desc: 'Hip-hop, afrobeats and trending releases.', icon: 'music' },
  { id: 'au', name: 'Audius on the web', url: 'https://audius.co/trending', host: 'audius.co', desc: 'Playlists, profiles and comments on Audius.', icon: 'globe' },
];

export function ServicesView() {
  const open = useCallback(async (s: Service) => {
    const app = useApp.getState();
    const existing = app.tabs.tabs.find((t) => {
      try {
        return new URL(t.url).host === s.host;
      } catch {
        return false;
      }
    });
    if (existing) await invoke('tabs:activate', { tabId: existing.id });
    else await invoke('tabs:create', { url: s.url });
    app.setSurface('browser');
  }, []);
  return (
    <div className="surface-scroll">
      <div className="media-pad">
        <Header title="Services" subtitle="Music sites that open as tabs inside JESTA. Your sign-ins stay in JESTA, and audio keeps playing while you browse." />
        <div className="service-grid">
          {SERVICES.map((s) => (
            <button key={s.id} className="service-card" onClick={() => void open(s)}>
              <span className="service-icon"><Icon name={s.icon} size={20} /></span>
              <span className="service-name">{s.name}</span>
              <span className="service-desc">{s.desc}</span>
              <span className="service-open">Open <Icon name="arrow-right" size={13} /></span>
            </button>
          ))}
        </div>
        <p className="service-note">
          <Icon name="info" size={14} /> Spotify, Apple Music and Tidal play only in browsers with Widevine DRM, which JESTA’s engine doesn’t include, so they aren’t listed.
        </p>
      </div>
    </div>
  );
}
