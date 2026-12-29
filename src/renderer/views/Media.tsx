import { memo, useEffect, useMemo, useState } from 'react';
import { useApp } from '../stores/app';
import { usePlayer } from '../stores/player';
import { invoke } from '../lib/api';
import { useDebounced, useLive } from '../lib/hooks';
import { Icon } from '../components/Icon';
import { Button, EmptyState, IconButton, Menu, TextField, Thumb, useContextMenu, type MenuItem } from '../components/ui';
import { VirtualGrid } from '../components/Virtual';
import { formatDuration } from '@shared/defaults';
import type { Album, Artist, IndexProgress, Playlist, Track } from '@shared/types';
import { ScanBanner } from './Library';
import { DiscoverView, RadioView, SavedView, ServicesView } from './MediaStreams';
import './media.css';

type View = { kind: 'discover' } | { kind: 'radio' } | { kind: 'saved' } | { kind: 'services' } | { kind: 'songs' } | { kind: 'albums' } | { kind: 'artists' } | { kind: 'favorites' } | { kind: 'recent' } | { kind: 'queue' } | { kind: 'album'; album: Album } | { kind: 'artist'; artist: string } | { kind: 'playlist'; playlist: Playlist };

const artUrl = (key: string | null) => (key ? `jesta-media://art/${key}` : null);
const trackArt = (t: Track) => t.remote?.artUrl ?? artUrl(t.artKey);
const longDuration = (sec: number) => {
  const m = Math.round(sec / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

export default function Media() {
  const [chosen, setView] = useState<View | null>(null);
  const { data: playlists = [] } = useLive(() => invoke('media:playlists'), ['media:changed']);
  const { data: roots } = useLive(() => invoke('library:roots'), ['library:changed', 'library:progress', 'media:changed']);
  const mediaRoots = (roots ?? []).filter((r) => r.kind === 'media');
  // Start on your own music when you have some, otherwise on Discover.
  const view: View = chosen ?? (roots && !mediaRoots.length ? { kind: 'discover' } : { kind: 'songs' });
  const progress = useProgress();
  const [newMenu, setNewMenu] = useState<HTMLElement | null>(null);

  const nav = (label: string, icon: string, v: View) => (
    <button key={label} className={`media-nav-item ${view.kind === v.kind ? 'is-active' : ''}`} onClick={() => setView(v)}>
      <Icon name={icon} size={15} />
      <span className="ellipsis">{label}</span>
    </button>
  );

  return (
    <div className="media">
      <nav className="media-nav" aria-label="Music">
        <div className="media-nav-group">
          {nav('Discover', 'compass', { kind: 'discover' })}
          {nav('Radio', 'radio', { kind: 'radio' })}
          {nav('Saved', 'heart', { kind: 'saved' })}
          {nav('Services', 'globe', { kind: 'services' })}
        </div>
        <div className="media-nav-section">
          <span>Your music</span>
        </div>
        <div className="media-nav-group">
          {nav('Songs', 'music', { kind: 'songs' })}
          {nav('Albums', 'disc-3', { kind: 'albums' })}
          {nav('Artists', 'users', { kind: 'artists' })}
          {nav('Favourites', 'heart', { kind: 'favorites' })}
          {nav('Recently played', 'clock', { kind: 'recent' })}
          {nav('Play queue', 'list-music', { kind: 'queue' })}
        </div>
        <div className="media-nav-section">
          <span>Playlists</span>
          <IconButton icon="plus" size="xs" label="New playlist" onClick={async () => {
            const name = await useApp.getState().prompt({ title: 'New playlist', confirmLabel: 'Create' });
            if (name?.trim()) {
              const p = await invoke('media:createPlaylist', { name: name.trim() });
              setView({ kind: 'playlist', playlist: p });
            }
          }} />
        </div>
        {playlists.map((p) => (
          <button key={p.id} className={`media-nav-item ${view.kind === 'playlist' && view.playlist.id === p.id ? 'is-active' : ''}`} onClick={() => setView({ kind: 'playlist', playlist: p })}>
            <Icon name="list-music" size={15} />
            <span className="ellipsis">{p.name}</span>
            <span className="media-nav-count tnum">{p.trackCount}</span>
          </button>
        ))}
        {!playlists.length && <p className="media-nav-note">No playlists yet.</p>}
        <div className="media-nav-section">
          <span>Music folders</span>
          <IconButton icon="plus" size="xs" label="Add music folder" onClick={(e) => setNewMenu(e.currentTarget)} />
        </div>
        {mediaRoots.map((r) => (
          <div key={r.id} className="media-root" data-tip={r.path}>
            <Icon name={r.exists ? 'folder' : 'triangle-alert'} size={13} />
            <span className="ellipsis">{r.path.split(/[\\/]/).pop() || r.path}</span>
            <span className="media-nav-count tnum">{r.itemCount}</span>
          </div>
        ))}
        {!mediaRoots.length && <p className="media-nav-note">Add a folder to build your music library.</p>}
        <Menu anchor={newMenu} open={!!newMenu} onClose={() => setNewMenu(null)} items={[
          { id: 'add', label: 'Add music folder…', icon: 'folder-plus', onSelect: addMusicFolder },
          { id: 'manage', label: 'Manage in Settings', icon: 'settings-2', onSelect: () => useApp.getState().openSettings('media') },
        ]} />
      </nav>
      <div className="media-main">
        {progress.phase !== 'idle' && <div className="media-banner"><ScanBanner progress={progress} /></div>}
        {view.kind === 'discover' ? (
          <DiscoverView />
        ) : view.kind === 'radio' ? (
          <RadioView />
        ) : view.kind === 'saved' ? (
          <SavedView />
        ) : view.kind === 'services' ? (
          <ServicesView />
        ) : view.kind === 'queue' ? (
          <QueueView />
        ) : !mediaRoots.length ? (
          <EmptyState icon="music" title="Your own music files" body="If you have songs on this PC, choose the folders they're in. JESTA reads their tags and artwork, and nothing leaves your computer. No files? Discover and Radio stream music for free.">
            <Button variant="primary" icon="folder-plus" onClick={addMusicFolder}>Add music folder</Button>
            <Button icon="compass" onClick={() => setView({ kind: 'discover' })}>Go to Discover</Button>
          </EmptyState>
        ) : view.kind === 'albums' ? (
          <AlbumGrid onOpen={(a) => setView({ kind: 'album', album: a })} />
        ) : view.kind === 'artists' ? (
          <ArtistList onOpen={(a) => setView({ kind: 'artist', artist: a })} />
        ) : (
          <TrackView key={JSON.stringify(view)} view={view} playlists={playlists} onBack={view.kind === 'album' ? () => setView({ kind: 'albums' }) : view.kind === 'artist' ? () => setView({ kind: 'artists' }) : undefined} onPlaylistGone={() => setView({ kind: 'songs' })} />
        )}
        <NowPlayingBar onQueue={() => setView({ kind: 'queue' })} />
      </div>
    </div>
  );
}

function NowPlayingBar({ onQueue }: { onQueue: () => void }) {
  const p = usePlayer();
  const [scrub, setScrub] = useState<number | null>(null);
  if (!p.current) return null;
  const t = p.current;
  const dur = p.duration || t.duration || 0;
  const pos = scrub ?? p.position;
  return (
    <div className="np-bar">
      <div className="np-track">
        <span className="np-art"><Thumb src={trackArt(t)} alt="" fallbackIcon={t.remote?.live ? 'radio' : 'music'} /></span>
        <div className="np-text">
          <strong className="ellipsis">{t.title}</strong>
          <span className="ellipsis">{t.artist || 'Unknown artist'}{t.album ? ` · ${t.album}` : ''}</span>
        </div>
        <button className={`track-fav ${t.favorite ? 'is-on' : ''}`} aria-label={t.favorite ? 'Remove from favourites' : 'Add to favourites'} onClick={() => (t.remote ? invoke('music:setSaved', { trackId: t.id, saved: !t.favorite }) : invoke('media:setFavorite', { trackId: t.id, favorite: !t.favorite })).then(() => usePlayer.setState({ current: { ...t, favorite: !t.favorite } }))}>
          <Icon name="heart" size={14} />
        </button>
      </div>
      <div className="np-center">
        <div className="np-buttons">
          <IconButton icon="shuffle" label={p.shuffle ? 'Shuffle on' : 'Shuffle off'} active={p.shuffle} size="sm" onClick={p.toggleShuffle} />
          <IconButton icon="skip-back" label="Previous" onClick={p.previous} />
          <button className="np-play" onClick={p.toggle} aria-label={p.playing ? 'Pause' : 'Play'}>
            <Icon name={p.playing ? 'pause' : 'play'} size={18} />
          </button>
          <IconButton icon="skip-forward" label="Next" onClick={() => p.next(true)} />
          <IconButton icon={p.repeat === 'one' ? 'repeat-1' : 'repeat'} label={p.repeat === 'off' ? 'Repeat off' : p.repeat === 'all' ? 'Repeat all' : 'Repeat one'} active={p.repeat !== 'off'} size="sm" onClick={p.cycleRepeat} />
        </div>
        {t.remote?.live ? (
          <div className="np-seek np-live"><span className="stream-live">LIVE</span><span className="ellipsis">{t.remote.detail || 'Internet radio'}</span></div>
        ) : (
        <div className="np-seek">
          <span className="tnum">{formatDuration(pos)}</span>
          <input
            type="range"
            className="range"
            min={0}
            max={Math.max(1, dur)}
            step={0.25}
            value={Math.min(pos, dur || pos)}
            aria-label="Seek"
            onChange={(e) => setScrub(Number(e.target.value))}
            onPointerUp={() => {
              if (scrub !== null) p.seek(scrub);
              setScrub(null);
            }}
            onKeyUp={() => {
              if (scrub !== null) p.seek(scrub);
              setScrub(null);
            }}
            style={{ ['--fill' as string]: `${dur ? (pos / dur) * 100 : 0}%` }}
          />
          <span className="tnum">{formatDuration(dur)}</span>
        </div>
        )}
        {p.error && <span className="np-error ellipsis">{p.error}</span>}
      </div>
      <div className="np-right">
        <IconButton icon="list-music" label="Play queue" onClick={onQueue} />
        <IconButton icon={p.muted || p.volume === 0 ? 'volume-x' : p.volume < 0.5 ? 'volume-1' : 'volume-2'} label={p.muted ? 'Unmute' : 'Mute'} onClick={p.toggleMute} />
        <input type="range" className="range np-volume" min={0} max={1} step={0.01} value={p.muted ? 0 : p.volume} aria-label="Volume" onChange={(e) => p.setVolume(Number(e.target.value))} style={{ ['--fill' as string]: `${(p.muted ? 0 : p.volume) * 100}%` }} />
      </div>
    </div>
  );
}

async function addMusicFolder() {
  const p = await invoke('dialog:pickFolder', { title: 'Choose a music folder' });
  if (p) await invoke('library:addRoot', { path: p, kind: 'media' }).catch((e) => useApp.getState().toast({ kind: 'error', title: 'Couldn’t add folder', body: (e as Error).message }));
}

function useProgress(): IndexProgress {
  const [p, setP] = useState<IndexProgress>({ rootId: null, phase: 'idle', scanned: 0, added: 0, currentPath: '' });
  useEffect(() => {
    invoke('library:progress').then(setP).catch(() => undefined);
    return window.jesta.on('library:progress', setP);
  }, []);
  return p;
}

function TrackView({ view, playlists, onBack, onPlaylistGone }: { view: View; playlists: Playlist[]; onBack?: () => void; onPlaylistGone: () => void }) {
  const [text, setText] = useState('');
  const q = useDebounced(text, 120);
  const req = useMemo(() => {
    switch (view.kind) {
      case 'favorites': return { favoritesOnly: true };
      case 'recent': return { recent: true };
      case 'album': return { album: view.album.key };
      case 'artist': return { artist: view.artist };
      case 'playlist': return { playlistId: view.playlist.id };
      default: return {};
    }
  }, [view]);
  const { data: all, loading } = useLive(() => invoke('media:tracks', { ...req, text: q || undefined }), ['media:changed'], [req, q]);
  const tracks = all ?? [];
  const totalDur = tracks.reduce((s, t) => s + (t.duration || 0), 0);
  const playlist = view.kind === 'playlist' ? playlists.find((p) => p.id === view.playlist.id) ?? view.playlist : null;

  const title = view.kind === 'album' ? view.album.name : view.kind === 'artist' ? view.artist : view.kind === 'playlist' ? playlist!.name : view.kind === 'favorites' ? 'Favourites' : view.kind === 'recent' ? 'Recently played' : 'Songs';
  const art = view.kind === 'album' ? artUrl(view.album.artKey) : null;
  const play = (shuffle = false) => tracks.length && usePlayer.getState().playTracks(tracks, 0, { shuffle });

  const header = (
    <div className="media-head">
      {onBack && (
        <button className="media-back" onClick={onBack}>
          <Icon name="chevron-left" size={14} /> {view.kind === 'album' ? 'Albums' : 'Artists'}
        </button>
      )}
      <div className="media-head-row">
        {view.kind === 'album' && <div className="media-head-art"><Thumb src={art} alt={title} fallbackIcon="disc-3" /></div>}
        <div className="media-head-text">
          {view.kind === 'album' && <span className="media-head-kind">Album</span>}
          {view.kind === 'playlist' && <span className="media-head-kind">Playlist</span>}
          <h1 className="surface-title">{title}</h1>
          <p className="surface-subtitle tnum">
            {view.kind === 'album' && `${view.album.artist}${view.album.year ? ` · ${view.album.year}` : ''} · `}
            {loading && !all ? 'Loading…' : `${tracks.length.toLocaleString()} song${tracks.length === 1 ? '' : 's'} · ${longDuration(totalDur)}`}
          </p>
          <div className="media-head-actions">
            <Button variant="primary" icon="play" disabled={!tracks.length} onClick={() => play(false)}>Play</Button>
            <Button icon="shuffle" disabled={!tracks.length} onClick={() => play(true)}>Shuffle</Button>
            {playlist && (
              <>
                <IconButton icon="pencil" label="Rename playlist" onClick={async () => {
                  const n = await useApp.getState().prompt({ title: 'Rename playlist', initial: playlist.name, confirmLabel: 'Save' });
                  if (n?.trim()) invoke('media:renamePlaylist', { playlistId: playlist.id, name: n.trim() });
                }} />
                <IconButton icon="trash-2" label="Delete playlist" onClick={async () => {
                  if (await useApp.getState().confirm({ title: `Delete “${playlist.name}”?`, body: 'The songs stay in your library.', confirmLabel: 'Delete', danger: true })) {
                    await invoke('media:deletePlaylist', { playlistId: playlist.id });
                    onPlaylistGone();
                  }
                }} />
              </>
            )}
            <div style={{ flex: 1 }} />
            <TextField icon="search" placeholder="Filter" value={text} onChange={(e) => setText(e.target.value)} style={{ width: 220 }} />
          </div>
        </div>
      </div>
      {tracks.length > 0 && (
        <div className="track-head">
          <span className="tnum">#</span>
          <span>Title</span>
          <span>Album</span>
          <span />
          <span className="tnum"><Icon name="clock" size={13} /></span>
        </div>
      )}
    </div>
  );

  if (!loading && !tracks.length)
    return (
      <div className="surface-scroll">
        <div className="media-pad">{header}</div>
        <EmptyState icon={view.kind === 'favorites' ? 'heart' : view.kind === 'playlist' ? 'list-music' : view.kind === 'recent' ? 'clock' : 'music'} title={q ? 'No matching songs' : view.kind === 'favorites' ? 'No favourites yet' : view.kind === 'playlist' ? 'This playlist is empty' : view.kind === 'recent' ? 'Nothing played yet' : 'No songs indexed yet'} body={view.kind === 'favorites' ? 'Use the heart on any song to keep it here.' : view.kind === 'playlist' ? 'Right-click a song and choose Add to playlist.' : undefined} />
      </div>
    );

  return (
    <VirtualGrid
      className="media-scroll"
      count={tracks.length}
      rowHeight={44}
      minColumnWidth={0}
      gap={0}
      padding={32}
      header={header}
      renderItem={(i, style) => (
        <div key={tracks[i].id} style={style}>
          <TrackRow t={tracks[i]} index={i} list={tracks} showNo={view.kind === 'album'} playlists={playlists} playlistId={playlist?.id} />
        </div>
      )}
    />
  );
}

const TrackRow = memo(function TrackRow({ t, index, list, showNo, playlists, playlistId }: { t: Track; index: number; list: Track[]; showNo: boolean; playlists: Playlist[]; playlistId?: number }) {
  const currentId = usePlayer((s) => s.current?.id);
  const playing = usePlayer((s) => s.playing);
  const isCur = currentId === t.id;
  const menu = useContextMenu((): MenuItem[] => [
    { id: 'play', label: 'Play', icon: 'play', onSelect: () => usePlayer.getState().playTracks(list, index) },
    { id: 'next', label: 'Play next', icon: 'skip-forward', onSelect: () => usePlayer.getState().enqueue([t], true) },
    { id: 'queue', label: 'Add to queue', icon: 'list-plus', onSelect: () => usePlayer.getState().enqueue([t]) },
    { id: 's1', label: '', separator: true },
    { id: 'fav', label: t.favorite ? 'Remove from favourites' : 'Add to favourites', icon: 'heart', onSelect: () => invoke('media:setFavorite', { trackId: t.id, favorite: !t.favorite }) },
    ...playlists.filter((p) => p.id !== playlistId).map((p) => ({ id: `pl${p.id}`, label: `Add to ${p.name}`, icon: 'list-music', onSelect: () => invoke('media:addToPlaylist', { playlistId: p.id, trackIds: [t.id] }).then(() => useApp.getState().toast({ kind: 'success', title: `Added to ${p.name}` })) })),
    { id: 'newpl', label: 'New playlist with this song…', icon: 'plus', onSelect: async () => {
      const name = await useApp.getState().prompt({ title: 'New playlist', confirmLabel: 'Create' });
      if (name?.trim()) invoke('media:createPlaylist', { name: name.trim(), trackIds: [t.id] });
    } },
    ...(playlistId ? [{ id: 'rmpl', label: 'Remove from this playlist', icon: 'minus', onSelect: () => invoke('media:removeFromPlaylist', { playlistId, trackId: t.id }) }] : []),
    { id: 's2', label: '', separator: true },
    { id: 'reveal', label: 'Show in folder', icon: 'folder-open', onSelect: () => invoke('media:reveal', { trackId: t.id }) },
  ]);
  return (
    <div className={`track-row ${isCur ? 'is-current' : ''}`} onDoubleClick={() => usePlayer.getState().playTracks(list, index)} onContextMenu={menu.onContextMenu}>
      <span className="track-no tnum">
        <span className="track-no-num">{isCur && playing ? <Icon name="volume-2" size={14} /> : showNo ? t.trackNo || index + 1 : index + 1}</span>
        <button className="track-no-play" aria-label={`Play ${t.title}`} onClick={() => (isCur ? usePlayer.getState().toggle() : usePlayer.getState().playTracks(list, index))}>
          <Icon name={isCur && playing ? 'pause' : 'play'} size={14} />
        </button>
      </span>
      <span className="track-title">
        {!showNo && <span className="track-art"><Thumb src={artUrl(t.artKey)} alt="" fallbackIcon="music" /></span>}
        <span className="track-title-text">
          <span className="ellipsis track-name">{t.title}</span>
          <span className="ellipsis track-artist">{t.artist || 'Unknown artist'}</span>
        </span>
      </span>
      <span className="ellipsis track-album">{t.album || '—'}</span>
      <span>
        <button className={`track-fav ${t.favorite ? 'is-on' : ''}`} aria-label={t.favorite ? 'Remove from favourites' : 'Add to favourites'} onClick={() => invoke('media:setFavorite', { trackId: t.id, favorite: !t.favorite })}>
          <Icon name="heart" size={14} />
        </button>
      </span>
      <span className="track-dur tnum">{t.duration ? formatDuration(t.duration) : '—'}</span>
      {menu.element}
    </div>
  );
});

function AlbumGrid({ onOpen }: { onOpen: (a: Album) => void }) {
  const { data: albums, loading } = useLive(() => invoke('media:albums', {}), ['media:changed']);
  const [text, setText] = useState('');
  const list = useMemo(() => {
    const q = text.trim().toLowerCase();
    return (albums ?? []).filter((a) => !q || a.name.toLowerCase().includes(q) || a.artist.toLowerCase().includes(q));
  }, [albums, text]);
  const header = (
    <div className="media-head">
      <div className="surface-header" style={{ marginBottom: 18 }}>
        <div>
          <h1 className="surface-title">Albums</h1>
          <p className="surface-subtitle tnum">{loading && !albums ? 'Loading…' : `${list.length.toLocaleString()} album${list.length === 1 ? '' : 's'}`}</p>
        </div>
        <TextField icon="search" placeholder="Filter albums" value={text} onChange={(e) => setText(e.target.value)} style={{ width: 220 }} />
      </div>
    </div>
  );
  if (!loading && !list.length) return <div className="surface-scroll"><div className="media-pad">{header}</div><EmptyState icon="disc-3" title={text ? 'No matching albums' : 'No albums yet'} /></div>;
  return (
    <VirtualGrid
      className="media-scroll"
      count={list.length}
      rowHeight={232}
      minColumnWidth={168}
      gap={18}
      padding={32}
      header={header}
      renderItem={(i, style) => {
        const a = list[i];
        return (
          <div key={a.key} style={style}>
            <AlbumCard a={a} onOpen={() => onOpen(a)} />
          </div>
        );
      }}
    />
  );
}

function AlbumCard({ a, onOpen }: { a: Album; onOpen: () => void }) {
  const playAlbum = async () => {
    const tracks = await invoke('media:tracks', { album: a.key });
    usePlayer.getState().playTracks(tracks, 0);
  };
  return (
    <div className="album-card">
      <button className="album-art" onClick={onOpen} aria-label={`${a.name} by ${a.artist}`}>
        <Thumb src={artUrl(a.artKey)} alt={a.name} fallbackIcon="disc-3" />
      </button>
      <button className="album-play" onClick={playAlbum} aria-label={`Play ${a.name}`}>
        <Icon name="play" size={16} />
      </button>
      <button className="album-name ellipsis" onClick={onOpen}>{a.name || 'Unknown album'}</button>
      <span className="album-artist ellipsis tnum">{a.artist || 'Unknown artist'}{a.year ? ` · ${a.year}` : ''}</span>
    </div>
  );
}

function ArtistList({ onOpen }: { onOpen: (a: string) => void }) {
  const { data: artists, loading } = useLive(() => invoke('media:artists'), ['media:changed']);
  const [text, setText] = useState('');
  const list = useMemo(() => (artists ?? []).filter((a: Artist) => !text.trim() || a.name.toLowerCase().includes(text.trim().toLowerCase())), [artists, text]);
  const header = (
    <div className="media-head">
      <div className="surface-header" style={{ marginBottom: 18 }}>
        <div>
          <h1 className="surface-title">Artists</h1>
          <p className="surface-subtitle tnum">{loading && !artists ? 'Loading…' : `${list.length.toLocaleString()} artist${list.length === 1 ? '' : 's'}`}</p>
        </div>
        <TextField icon="search" placeholder="Filter artists" value={text} onChange={(e) => setText(e.target.value)} style={{ width: 220 }} />
      </div>
    </div>
  );
  if (!loading && !list.length) return <div className="surface-scroll"><div className="media-pad">{header}</div><EmptyState icon="users" title={text ? 'No matching artists' : 'No artists yet'} /></div>;
  return (
    <VirtualGrid
      className="media-scroll"
      count={list.length}
      rowHeight={200}
      minColumnWidth={150}
      gap={18}
      padding={32}
      header={header}
      renderItem={(i, style) => {
        const a = list[i];
        return (
          <div key={a.name} style={style}>
            <button className="artist-card" onClick={() => onOpen(a.name)}>
              <span className="artist-art"><Thumb src={artUrl(a.artKey)} alt={a.name} letter /></span>
              <span className="album-name ellipsis">{a.name || 'Unknown artist'}</span>
              <span className="album-artist tnum">{a.albumCount} album{a.albumCount === 1 ? '' : 's'} · {a.trackCount} song{a.trackCount === 1 ? '' : 's'}</span>
            </button>
          </div>
        );
      }}
    />
  );
}

function QueueView() {
  const queue = usePlayer((s) => s.queue);
  const order = usePlayer((s) => s.order);
  const pos = usePlayer((s) => s.pos);
  const current = usePlayer((s) => s.current);
  const playing = usePlayer((s) => s.playing);
  const known = usePlayer((s) => s.tracks);
  const [fetched, setTracks] = useState<Map<number, Track>>(new Map());
  const tracks = useMemo(() => new Map([...known, ...fetched]), [known, fetched]);
  useEffect(() => {
    const missing = queue.filter((id) => id > 0 && !tracks.has(id));
    if (!missing.length) return;
    invoke('media:tracks', { ids: missing.slice(0, 20000) }).then((ts) => setTracks((m) => {
      const n = new Map(m);
      ts.forEach((t) => n.set(t.id, t));
      return n;
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queue]);
  const upcoming = order.slice(pos + 1).map((qi) => ({ qi, t: tracks.get(queue[qi]) }));
  return (
    <div className="surface-scroll">
      <div className="media-pad media-head">
        <div className="surface-header">
          <div>
            <h1 className="surface-title">Play queue</h1>
            <p className="surface-subtitle tnum">{queue.length ? `${queue.length} song${queue.length === 1 ? '' : 's'}` : 'Nothing queued'}</p>
          </div>
          {queue.length > 0 && <Button icon="trash-2" variant="ghost" onClick={() => usePlayer.getState().clearQueue()}>Clear queue</Button>}
        </div>
        {!current ? (
          <EmptyState icon="list-music" title="The queue is empty" body="Play a song, album or playlist and it will show up here." />
        ) : (
          <>
            <h3 className="queue-label">Now playing</h3>
            <div className="queue-now">
              <span className="queue-now-art"><Thumb src={trackArt(current)} alt="" fallbackIcon="music" /></span>
              <div className="queue-now-text">
                <strong className="ellipsis">{current.title}</strong>
                <span className="ellipsis">{[current.artist, current.album].filter(Boolean).join(' · ')}</span>
              </div>
              <IconButton icon={playing ? 'pause' : 'play'} label={playing ? 'Pause' : 'Play'} onClick={() => usePlayer.getState().toggle()} />
            </div>
            <h3 className="queue-label">Up next</h3>
            {!upcoming.length && <p className="media-nav-note">Nothing else queued.</p>}
            {upcoming.map(({ qi, t }, i) => (
              <div className="queue-row" key={`${qi}-${i}`} onDoubleClick={() => usePlayer.getState().jumpTo(qi)}>
                <span className="track-no tnum">{i + 1}</span>
                <span className="track-title-text">
                  <span className="ellipsis track-name">{t?.title ?? '…'}</span>
                  <span className="ellipsis track-artist">{t?.artist ?? ''}</span>
                </span>
                <span className="track-dur tnum">{t?.duration ? formatDuration(t.duration) : ''}</span>
                <IconButton icon="play" size="sm" label="Play now" onClick={() => usePlayer.getState().jumpTo(qi)} />
                <IconButton icon="x" size="sm" label="Remove from queue" onClick={() => usePlayer.getState().removeFromQueue(qi)} />
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
