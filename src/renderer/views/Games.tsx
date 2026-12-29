import { memo, useEffect, useMemo, useState } from 'react';
import { useApp } from '../stores/app';
import { invoke } from '../lib/api';
import { useLive } from '../lib/hooks';
import { itemMenu } from '../lib/library';
import { Icon } from '../components/Icon';
import { Button, Dialog, EmptyState, IconButton, Menu, Segmented, Select, Skeleton, TextField, Thumb, useContextMenu } from '../components/ui';
import { formatBytes, relativeTime } from '@shared/defaults';
import type { GameState, LibraryItem } from '@shared/types';
import type { Responses } from '@shared/ipc';
import { create } from 'zustand';
import './games.css';

type Filter = 'all' | 'installed' | 'favorites' | 'steam' | 'epic' | 'xbox' | 'manual';
type Sort = 'name' | 'recent' | 'playtime' | 'size';

const art = (it: LibraryItem, kind: 'cover' | 'hero' | 'logo' | 'header') => `jesta-media://game/${it.id}/${kind}${it.meta.customCover && kind === 'cover' ? `?v=${encodeURIComponent(String(it.meta.customCover)).slice(-24)}` : ''}`;
type PlayData = Responses['games:playtime'];
/** Play time across launchers: JESTA's own sessions plus Steam's records, shared by every card. */
const usePlay = create<{ data: PlayData | null; load: () => void }>((set) => ({
  data: null,
  load: () => void invoke('games:playtime').then((data) => set({ data })).catch(() => undefined),
}));
const pt = (it: LibraryItem) => usePlay.getState().data?.items[it.id];
const lastPlayed = (it: LibraryItem) => Math.max(Number(it.meta.lastPlayed ?? 0), it.lastUsed || 0, pt(it)?.lastPlayed ?? 0);
const playtime = (it: LibraryItem) => pt(it)?.totalMinutes ?? Number(it.meta.playtimeMinutes ?? 0);
const SOURCE_LABEL: Record<string, string> = { steam: 'Steam', epic: 'Epic Games', gog: 'GOG', xbox: 'Xbox', manual: 'Added manually' };
const sourceLabel = (it: LibraryItem) => SOURCE_LABEL[it.source] ?? 'Game';

/** Live "Starting…" / "Playing" state for games launched from JESTA. */
function useGameActivity(): Record<number, GameState> {
  const [st, setSt] = useState<Record<number, GameState>>({});
  useEffect(() => {
    invoke('games:activity').then(setSt).catch(() => undefined);
    return window.jesta.on('games:activity', setSt);
  }, []);
  return st;
}

function PlayButton({ g, state, size = 'md', label = true }: { g: LibraryItem; state?: GameState; size?: 'sm' | 'md' | 'lg'; label?: boolean }) {
  if (state === 'running')
    return <Button size={size} variant="secondary" icon="gamepad-2" disabled className="play-running">{label ? 'Playing' : null}</Button>;
  if (state === 'launching')
    return <Button size={size} variant="primary" loading disabled>{label ? 'Starting…' : null}</Button>;
  return <Button size={size} variant="primary" icon="play" onClick={() => invoke('library:open', { itemId: g.id })}>{label ? 'Play' : null}</Button>;
}

export default function Games() {
  const layout = useApp((s) => s.settings['games.layout']);
  const steamEnabled = useApp((s) => s.settings['games.steamEnabled']);
  const setSetting = useApp((s) => s.setSetting);
  const { data: games, loading } = useLive(() => invoke('games:list'), ['library:changed']);
  const { data: steam } = useLive(() => invoke('games:steamStatus'), ['library:changed']);
  const { data: collections = [], reload: reloadCollections } = useLive(() => invoke('collections:list', { scope: 'games' }), ['library:changed']);
  const [filter, setFilter] = useState<Filter>('all');
  const activity = useGameActivity();
  const play = usePlay((s) => s.data);
  const anyRunning = Object.values(activity).includes('running');
  useEffect(() => {
    usePlay.getState().load();
    const off = window.jesta.on('games:playtime', () => usePlay.getState().load());
    // While something is running, keep its minutes ticking.
    const t = anyRunning ? setInterval(() => usePlay.getState().load(), 60_000) : null;
    return () => {
      off();
      if (t) clearInterval(t);
    };
  }, [anyRunning, activity]);
  const nowPlaying = (games ?? []).filter((g) => play?.items[g.id]?.runningSince);
  const [sort, setSort] = useState<Sort>('recent');
  const [text, setText] = useState('');
  const [collectionId, setCollectionId] = useState<number | null>(null);
  const [collectionIds, setCollectionIds] = useState<Set<number> | null>(null);
  const [details, setDetails] = useState<LibraryItem | null>(null);
  const [adding, setAdding] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (!collectionId) return setCollectionIds(null);
    invoke('library:query', { kinds: ['game'], collectionId, limit: 500 }).then((p) => setCollectionIds(new Set(p.items.map((i) => i.id))));
  }, [collectionId, games]);

  const list = useMemo(() => {
    let l = games ?? [];
    if (filter === 'installed') l = l.filter((g) => g.meta.installed !== false);
    if (filter === 'favorites') l = l.filter((g) => g.favorite);
    if (filter === 'steam') l = l.filter((g) => g.source === 'steam');
    if (filter === 'epic') l = l.filter((g) => g.source === 'epic');
    if (filter === 'xbox') l = l.filter((g) => g.source === 'xbox');
    if (filter === 'manual') l = l.filter((g) => g.source !== 'steam' && g.source !== 'epic' && g.source !== 'xbox');
    if (collectionIds) l = l.filter((g) => collectionIds.has(g.id));
    const q = text.trim().toLowerCase();
    if (q) l = l.filter((g) => g.name.toLowerCase().includes(q));
    const sorted = [...l];
    if (sort === 'name') sorted.sort((a, b) => a.name.localeCompare(b.name));
    if (sort === 'recent') sorted.sort((a, b) => lastPlayed(b) - lastPlayed(a) || a.name.localeCompare(b.name));
    if (sort === 'playtime') sorted.sort((a, b) => playtime(b) - playtime(a) || a.name.localeCompare(b.name));
    if (sort === 'size') sorted.sort((a, b) => (b.size || 0) - (a.size || 0));
    return sorted;
  }, [games, filter, sort, text, collectionIds]);

  const recent = useMemo(() => (games ?? []).filter((g) => lastPlayed(g) > 0).sort((a, b) => lastPlayed(b) - lastPlayed(a))[0], [games]);
  const showHero = !!recent && filter === 'all' && !text && !collectionId;

  const refresh = async () => {
    setRefreshing(true);
    try {
      const n = await invoke('games:refresh');
      useApp.getState().toast({ kind: 'success', title: 'Games refreshed', body: `${n} game${n === 1 ? '' : 's'} found` });
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="surface-scroll">
      <div className="surface-page games-page">
        <div className="surface-header">
          <div>
            <h1 className="surface-title">Games</h1>
            <p className="surface-subtitle">
              {games ? `${games.length} game${games.length === 1 ? '' : 's'}` : 'Loading…'}
              {steam && (steam.installed && steamEnabled ? ` · Steam: ${steam.gameCount} installed across ${steam.libraries.length} librar${steam.libraries.length === 1 ? 'y' : 'ies'}` : !steamEnabled ? ' · Steam discovery is off' : ' · Steam not detected')}
              {(() => { const n = (games ?? []).filter((g) => g.source === 'epic').length; return n ? ` · Epic: ${n} installed` : ''; })()}
              {(() => { const n = (games ?? []).filter((g) => g.source === 'gog').length; return n ? ` · GOG: ${n} installed` : ''; })()}
              {(() => { const n = (games ?? []).filter((g) => g.source === 'xbox').length; return n ? ` · Xbox: ${n} installed` : ''; })()}
              {play && play.weekMinutes > 0 && ` · ${formatPlaytime(play.weekMinutes)} played this week`}
            </p>
            {nowPlaying.length > 0 && (
              <p className="games-now tnum">
                <Icon name="gamepad-2" size={14} /> Now playing {nowPlaying.map((g) => `${g.name} · ${formatPlaytime(Math.max(1, Math.round((Date.now() - play!.items[g.id].runningSince!) / 60_000)))}`).join(', ')}
              </p>
            )}
          </div>
          <div className="surface-actions">
            <Button icon="refresh-cw" loading={refreshing} onClick={refresh} tip="Rescan Steam libraries">
              Refresh
            </Button>
            <Button variant="primary" icon="plus" onClick={() => setAdding(true)}>
              Add game
            </Button>
          </div>
        </div>

        {steam?.error && <div className="games-note"><Icon name="triangle-alert" size={14} /> Steam scan problem: {steam.error}</div>}

        {showHero && <Hero game={recent} onDetails={() => setDetails(recent)} activity={activity} />}

        <div className="games-controls">
          <Segmented value={filter} onChange={setFilter} options={[{ value: 'all', label: 'All' }, { value: 'installed', label: 'Installed' }, { value: 'favorites', label: 'Favourites' }, { value: 'steam', label: 'Steam' }, ...((games ?? []).some((g) => g.source === 'epic') ? [{ value: 'epic' as const, label: 'Epic' }] : []), ...((games ?? []).some((g) => g.source === 'xbox') ? [{ value: 'xbox' as const, label: 'Xbox' }] : []), { value: 'manual', label: 'Other' }]} />
          <Select
            value={collectionId ? String(collectionId) : 'none'}
            width={170}
            onChange={async (v) => {
              if (v === 'new') {
                const name = await useApp.getState().prompt({ title: 'New game collection', confirmLabel: 'Create' });
                if (name?.trim()) {
                  const c = await invoke('collections:create', { name: name.trim(), scope: 'games' });
                  reloadCollections();
                  setCollectionId(c.id);
                }
                return;
              }
              setCollectionId(v === 'none' ? null : Number(v));
            }}
            options={[{ value: 'none', label: 'All collections' }, ...collections.map((c) => ({ value: String(c.id), label: `${c.name} (${c.count})` })), { value: 'new', label: 'New collection…' }]}
          />
          <div style={{ flex: 1 }} />
          <TextField icon="search" placeholder="Filter games" value={text} onChange={(e) => setText(e.target.value)} style={{ width: 200 }} />
          <Select value={sort} onChange={setSort} width={150} options={[{ value: 'recent', label: 'Last played' }, { value: 'name', label: 'Name' }, { value: 'playtime', label: 'Play time' }, { value: 'size', label: 'Size on disk' }]} />
          <Segmented value={layout} onChange={(v) => setSetting('games.layout', v)} options={[{ value: 'grid', icon: 'layout-grid', tip: 'Grid' }, { value: 'list', icon: 'list', tip: 'List' }]} />
        </div>

        {loading && !games ? (
          <div className="games-grid">{Array.from({ length: 8 }, (_, i) => <div key={i} className="game-card"><Skeleton h="100%" r={10} /></div>)}</div>
        ) : !list.length ? (
          games?.length ? (
            <EmptyState icon="search" title="No games match" body="Try another filter or search." />
          ) : (
            <EmptyState icon="gamepad-2" title="No games found" body={steam?.installed ? 'Steam is installed, but no installed games were found in its libraries.' : 'JESTA finds installed Steam, Epic Games and GOG games automatically. Add any other game by choosing its program file.'}>
              <Button variant="primary" icon="plus" onClick={() => setAdding(true)}>Add a game</Button>
              <Button icon="refresh-cw" onClick={refresh}>Scan again</Button>
            </EmptyState>
          )
        ) : layout === 'grid' ? (
          <div className="games-grid">
            {list.map((g) => <GameCard key={g.id} g={g} onDetails={() => setDetails(g)} collectionId={collectionId ?? undefined} collections={collections} state={activity[g.id]} />)}
          </div>
        ) : (
          <div className="games-list">
            <div className="games-list-head"><span>Name</span><span>Last played</span><span>Play time</span><span>Size</span><span /></div>
            {list.map((g) => <GameRow key={g.id} g={g} onDetails={() => setDetails(g)} collectionId={collectionId ?? undefined} state={activity[g.id]} />)}
          </div>
        )}
      </div>
      {details && <GameDetails game={details} onClose={() => setDetails(null)} collections={collections} state={activity[details.id]} />}
      <AddGameDialog open={adding} onClose={() => setAdding(false)} />
    </div>
  );
}

function Hero({ game, onDetails, activity }: { game: LibraryItem; onDetails: () => void; activity: Record<number, GameState> }) {
  const [heroOk, setHeroOk] = useState(true);
  useEffect(() => setHeroOk(true), [game.id]);
  return (
    <section className="games-hero">
      {heroOk && <img className="games-hero-art" src={art(game, 'hero')} alt="" onError={() => setHeroOk(false)} draggable={false} />}
      <div className="games-hero-shade" />
      <div className="games-hero-body">
        <span className="games-hero-label">Jump back in</span>
        <h2 className="games-hero-title">{game.name}</h2>
        <p className="games-hero-meta tnum">
          Last played {relativeTime(lastPlayed(game))}
          {playtime(game) > 0 && ` · ${formatPlaytime(playtime(game))} played`}
        </p>
        <div className="games-hero-actions">
          <PlayButton g={game} state={activity[game.id]} size="lg" />
          <Button size="lg" variant="ghost" icon="info" onClick={onDetails}>Details</Button>
        </div>
      </div>
    </section>
  );
}

export function formatPlaytime(min: number): string {
  if (min < 60) return `${min} min`;
  const h = min / 60;
  return h < 10 ? `${h.toFixed(1)} h` : `${Math.round(h).toLocaleString()} h`;
}

const GameCard = memo(function GameCard({ g, onDetails, collectionId, collections, state }: { g: LibraryItem; onDetails: () => void; collectionId?: number; collections: { id: number; name: string }[]; state?: GameState }) {
  const menu = useContextMenu(() => [
    ...itemMenu(g, { onDetails, collectionId }),
    ...(collections.length ? [{ id: 'sep-c', label: '', separator: true }, ...collections.map((c) => ({ id: `c${c.id}`, label: `Add to ${c.name}`, icon: 'tag', onSelect: () => invoke('collections:addItem', { collectionId: c.id, itemId: g.id }) }))] : []),
  ]);
  return (
    <div className="game-card" onContextMenu={menu.onContextMenu}>
      <button className={`game-card-art ${g.meta.artStyle === 'logo' && !g.meta.customCover ? 'is-logo' : ''}`} onClick={onDetails} onDoubleClick={() => invoke('library:open', { itemId: g.id })} aria-label={`${g.name} details`}>
        {g.meta.artStyle === 'logo' && !g.meta.customCover && <img className="game-card-glow" src={art(g, 'cover')} alt="" aria-hidden draggable={false} />}
        <Thumb src={art(g, 'cover')} alt={g.name} letter fallbackIcon="gamepad-2" fit={g.meta.artStyle === 'logo' && !g.meta.customCover ? 'contain' : 'cover'} />
        <span className="game-card-fallback-name">{g.name}</span>
        {g.favorite && <Icon name="heart" size={13} className="game-card-fav" />}
      </button>
      {state ? (
        <span className={`game-card-state is-${state}`}>{state === 'running' ? 'Playing' : 'Starting…'}</span>
      ) : (
        <button className="game-card-play" onClick={() => invoke('library:open', { itemId: g.id })} aria-label={`Play ${g.name}`} data-tip={`Play ${g.name}`}>
          <Icon name="play" size={16} />
        </button>
      )}
      <div className="game-card-name ellipsis" title={g.name}>{g.name}</div>
      <div className="game-card-meta ellipsis tnum">{state === 'running' ? `Playing now${usePlay.getState().data?.items[g.id]?.runningSince ? ` · ${formatPlaytime(Math.max(1, Math.round((Date.now() - usePlay.getState().data!.items[g.id].runningSince!) / 60_000)))}` : ''}` : lastPlayed(g) ? relativeTime(lastPlayed(g)) : g.source === 'manual' ? 'Added manually' : `${sourceLabel(g)} · not played yet`}</div>
      {menu.element}
    </div>
  );
});

function GameRow({ g, onDetails, collectionId, state }: { g: LibraryItem; onDetails: () => void; collectionId?: number; state?: GameState }) {
  const menu = useContextMenu(() => itemMenu(g, { onDetails, collectionId }));
  return (
    <div className="games-row" onContextMenu={menu.onContextMenu} onDoubleClick={() => invoke('library:open', { itemId: g.id })}>
      <button className="games-row-name" onClick={onDetails}>
        <span className="games-row-art"><Thumb src={art(g, 'header')} alt={g.name} letter /></span>
        <span className="ellipsis">{g.name}</span>
        {g.source !== 'manual' && <span className="badge">{sourceLabel(g)}</span>}
      </button>
      <span className="tnum">{lastPlayed(g) ? relativeTime(lastPlayed(g)) : '—'}</span>
      <span className="tnum">{playtime(g) ? formatPlaytime(playtime(g)) : '—'}</span>
      <span className="tnum">{g.size ? formatBytes(g.size) : '—'}</span>
      <span><PlayButton g={g} state={state} size="sm" /></span>
      {menu.element}
    </div>
  );
}

function GameDetails({ game, onClose, collections, state }: { game: LibraryItem; onClose: () => void; collections: { id: number; name: string }[]; state?: GameState }) {
  const [g, setG] = useState(game);
  const [args, setArgs] = useState(String(game.meta.args ?? ''));
  const [collMenu, setCollMenu] = useState<HTMLElement | null>(null);
  const [heroOk, setHeroOk] = useState(true);
  const [logoOk, setLogoOk] = useState(true);
  const reload = () => invoke('library:get', { itemId: game.id }).then((x) => x && setG(x));
  useEffect(() => {
    const off = window.jesta.on('library:changed', () => reload());
    return off;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.id]);
  const steam = g.source === 'steam';
  const rows: [string, string][] = [
    ['Source', steam ? `Steam · App ${g.meta.appId}` : sourceLabel(g)],
    ['Last played', lastPlayed(g) ? new Date(lastPlayed(g)).toLocaleString() : 'Never'],
    ['Play time', playtime(g) ? `${formatPlaytime(playtime(g))}${steam && Number(g.meta.playtimeMinutes ?? 0) >= (pt(g)?.totalMinutes ?? 0) ? ' (from Steam)' : ''}` : '—'],
    ...(pt(g)?.weekMinutes ? [['This week', formatPlaytime(pt(g)!.weekMinutes)] as [string, string]] : []),
    ...(pt(g)?.sessions ? [['Sessions seen by JESTA', String(pt(g)!.sessions)] as [string, string]] : []),
    ...(g.size ? [['Size on disk', formatBytes(g.size)] as [string, string]] : []),
    ...(g.meta.lastUpdated ? [['Updated', new Date(Number(g.meta.lastUpdated)).toLocaleDateString()] as [string, string]] : []),
    ['Location', String(g.meta.installDir || g.path)],
    ...(g.launchCount ? [['Launched from JESTA', `${g.launchCount}×`] as [string, string]] : []),
  ];
  return (
    <Dialog open onClose={onClose} title={g.name} width={720}>
      <div className="gd">
        <div className="gd-hero">
          {heroOk ? <img src={art(g, 'hero')} alt="" onError={() => setHeroOk(false)} draggable={false} /> : <div className="gd-hero-blank" />}
          {logoOk && heroOk && <img className="gd-logo" src={art(g, 'logo')} alt="" onError={() => setLogoOk(false)} draggable={false} />}
        </div>
        <div className="gd-body">
          <div className="gd-cover"><Thumb src={art(g, 'cover')} alt={g.name} letter fallbackIcon="gamepad-2" /></div>
          <div className="gd-main">
            <div className="gd-actions">
              <PlayButton g={g} state={state} size="lg" />
              <IconButton icon="heart" label={g.favorite ? 'Remove from favourites' : 'Add to favourites'} active={g.favorite} onClick={() => invoke('library:setFavorite', { itemId: g.id, favorite: !g.favorite })} />
              <IconButton icon="tag" label="Add to collection" onClick={(e) => setCollMenu(e.currentTarget)} />
              <IconButton icon="folder-open" label="Show install folder" onClick={() => invoke('library:reveal', { itemId: g.id })} />
              <IconButton icon="pin" label="Pin to Home" onClick={() => invoke('pins:add', { scope: 'home', kind: 'game', target: String(g.id), title: g.name, icon: null }).then(() => useApp.getState().toast({ kind: 'success', title: 'Pinned to Home' }))} />
              {steam && <IconButton icon="external-link" label="Open in Steam" onClick={() => invoke('shell:openExternalSafe', { url: `steam://nav/games/details/${g.meta.appId}` })} />}
            </div>
            <dl className="gd-meta">
              {rows.map(([k, v]) => (
                <div key={k}><dt>{k}</dt><dd className="tnum">{v}</dd></div>
              ))}
            </dl>
            {!steam && (
              <div className="gd-field">
                <label className="field-label" htmlFor="gd-args">Launch arguments</label>
                <div className="gd-row">
                  <TextField id="gd-args" value={args} onChange={(e) => setArgs(e.target.value)} placeholder="e.g. -windowed -novid" style={{ flex: 1 }} />
                  <Button disabled={args === String(g.meta.args ?? '')} onClick={() => invoke('games:update', { itemId: g.id, args }).then(() => useApp.getState().toast({ kind: 'success', title: 'Launch arguments saved' }))}>Save</Button>
                </div>
              </div>
            )}
            <div className="gd-row gd-art-row">
              <Button size="sm" icon="image" onClick={() => invoke('games:update', { itemId: g.id, pickCover: true })}>Custom cover…</Button>
              {g.meta.customCover && <Button size="sm" variant="ghost" onClick={() => invoke('games:update', { itemId: g.id, clearCover: true })}>Use default artwork</Button>}
              <Button size="sm" variant="ghost" icon="pencil" onClick={async () => {
                const name = await useApp.getState().prompt({ title: 'Rename game', initial: g.name, confirmLabel: 'Rename' });
                if (name?.trim()) invoke('games:update', { itemId: g.id, name: name.trim() });
              }}>Rename</Button>
            </div>
            {steam && <p className="gd-note">Artwork and details come from your local Steam installation{g.meta.coverPath ? '' : ' and Steam’s public image CDN'}. JESTA starts the game directly; Steam runs in the background because its games need it to sign in.</p>}
            {g.source === 'xbox' && (
              <p className="gd-note">
                Found in your Xbox app and Microsoft Store installs. JESTA starts it through Windows.
                {/^Microsoft\.4297127D64EC6$/i.test(String(g.meta.packageName ?? '')) && ' Java Edition opens Microsoft’s Minecraft Launcher first, because only it can sign you in to play.'}
              </p>
            )}
            {g.source === 'epic' && <p className="gd-note">Found in your Epic Games installs. JESTA starts the game directly; the Epic launcher runs in the background because Epic games need it to sign in.</p>}
          </div>
        </div>
      </div>
      <Menu anchor={collMenu} open={!!collMenu} onClose={() => setCollMenu(null)} items={collections.length ? collections.map((c) => ({ id: String(c.id), label: c.name, icon: 'tag', onSelect: () => invoke('collections:addItem', { collectionId: c.id, itemId: g.id }).then(() => useApp.getState().toast({ kind: 'success', title: `Added to ${c.name}` })) })) : [{ id: 'none', label: 'Create a collection from the Games toolbar', disabled: true }]} />
    </Dialog>
  );
}

function AddGameDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [path, setPath] = useState('');
  const [name, setName] = useState('');
  const [args, setArgs] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setPath('');
      setName('');
      setArgs('');
    }
  }, [open]);
  const pick = async () => {
    const p = await invoke('dialog:pickFile', { title: 'Choose the game executable', filters: [{ name: 'Games', extensions: ['exe', 'lnk', 'url', 'bat', 'cmd'] }] });
    if (p) {
      setPath(p);
      if (!name) setName(p.split(/[\\/]/).pop()!.replace(/\.(exe|lnk|url|bat|cmd)$/i, ''));
    }
  };
  const submit = async () => {
    setBusy(true);
    try {
      await invoke('games:addManual', { name: name.trim(), path, args: args.trim() || undefined });
      useApp.getState().toast({ kind: 'success', title: `Added ${name.trim()}` });
      onClose();
    } catch (e) {
      useApp.getState().toast({ kind: 'error', title: 'Couldn’t add game', body: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Add a game"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!path || !name.trim()} loading={busy} onClick={submit}>Add game</Button>
        </>
      }
    >
      <div className="form-stack">
        <div>
          <label className="field-label">Executable</label>
          <div className="gd-row">
            <TextField readOnly value={path} placeholder="No file chosen" style={{ flex: 1 }} />
            <Button icon="folder-open" onClick={pick}>Browse…</Button>
          </div>
        </div>
        <div>
          <label className="field-label" htmlFor="ag-name">Name</label>
          <TextField id="ag-name" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className="field-label" htmlFor="ag-args">Launch arguments (optional)</label>
          <TextField id="ag-args" value={args} onChange={(e) => setArgs(e.target.value)} placeholder="Passed directly to the executable" />
        </div>
        <p className="field-hint">You can set custom cover art from the game’s details after adding it.</p>
      </div>
    </Dialog>
  );
}

