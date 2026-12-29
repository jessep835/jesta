import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../stores/app';
import { usePlayer } from '../stores/player';
import { invoke } from '../lib/api';
import { useLive } from '../lib/hooks';
import { executeResult } from '../lib/execute';
import { openPin } from '../lib/pins';
import { Icon } from '../components/Icon';
import { Button, Dialog, Favicon, IconButton, Kbd, Popover, Segmented, Switch, TextField, Thumb, useContextMenu } from '../components/ui';
import { CATEGORY_LABEL, groupResults, ResultRow, useSearch } from '../shell/Results';
import { PinGlyph } from '../shell/Sidebar';
import { displayUrl } from '@shared/omnibox';
import { relativeTime } from '@shared/defaults';
import type { LibraryItem, Pin, SearchResult } from '@shared/types';
import './home.css';

function greeting(): string {
  const h = new Date().getHours();
  return h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

export default function Home({ asNewTab = false }: { asNewTab?: boolean }) {
  const settings = useApp((s) => s.settings);
  const wsId = useApp((s) => s.tabs.workspaceId);
  const workspaces = useApp((s) => s.workspaces);
  const ws = workspaces.find((w) => w.id === wsId);
  const sections = { ...settings['home.sections'], ...(ws?.home ? { pinned: ws.home.showPinned, continue: ws.home.showContinue, games: ws.home.showGames } : {}) };
  const [customize, setCustomize] = useState(false);
  const customizeBtn = useRef<HTMLButtonElement>(null);

  return (
    <div className="surface-scroll home">
      <div className="home-inner">
        <header className="home-head">
          <div>
            {settings['home.greeting'] && <h1 className="home-greeting">{greeting()}</h1>}
            <p className="home-date">
              {new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}
              {ws && (
                <>
                  <span className="home-dot" />
                  <span className="home-ws" style={{ ['--ws-color' as string]: ws.color }}>
                    <Icon name={ws.icon} size={12} /> {ws.name}
                  </span>
                </>
              )}
            </p>
          </div>
          <IconButton ref={customizeBtn} icon="sliders-horizontal" label="Customise Home" onClick={() => setCustomize((c) => !c)} />
        </header>
        <HomeSearch autoFocus={!asNewTab} />
        {sections.pinned && <PinnedSection />}
        {sections.continue && <ContinueSection />}
        {sections.games && <RecentGames />}
        {sections.workspaces && workspaces.length > 1 && <WorkspaceStrip />}
      </div>
      <Popover anchor={customizeBtn.current} open={customize} onClose={() => setCustomize(false)} placement="bottom-end" width={280}>
        <CustomizePanel />
      </Popover>
    </div>
  );
}

function CustomizePanel() {
  const settings = useApp((s) => s.settings);
  const set = useApp((s) => s.setSetting);
  const sec = settings['home.sections'];
  const row = (label: string, value: boolean, onChange: (v: boolean) => void) => (
    <label className="home-custom-row">
      <span>{label}</span>
      <Switch checked={value} onChange={onChange} label={label} />
    </label>
  );
  return (
    <div className="home-custom">
      <div className="ws-menu-label">Home sections</div>
      {row('Greeting', settings['home.greeting'], (v) => set('home.greeting', v))}
      {row('Pinned destinations', sec.pinned, (v) => set('home.sections', { ...sec, pinned: v }))}
      {row('Continue where you left off', sec.continue, (v) => set('home.sections', { ...sec, continue: v }))}
      {row('Recent games', sec.games, (v) => set('home.sections', { ...sec, games: v }))}
      {row('Workspaces', sec.workspaces, (v) => set('home.sections', { ...sec, workspaces: v }))}
      <p className="home-custom-note">Workspaces can override these in Workspaces → Configure.</p>
    </div>
  );
}

// ── Primary command field ────────────────────────────────────────────────────
function HomeSearch({ autoFocus }: { autoFocus: boolean }) {
  const [query, setQuery] = useState('');
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const { results, pending } = useSearch(query, 'all', 30);
  const groups = useMemo(() => groupResults(results), [results]);
  const flat = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  useEffect(() => setSel(0), [results]);

  useEffect(() => {
    if (autoFocus) input.current?.focus();
    // Begin typing anywhere on Home to search.
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || t.isContentEditable) return;
      if (e.ctrlKey || e.altKey || e.metaKey || e.key.length !== 1 || useApp.getState().paletteOpen || useApp.getState().layers > 0) return;
      input.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [autoFocus]);

  const run = (r: SearchResult | undefined, newTab = false) => {
    if (!r) return;
    executeResult(r, query, newTab ? 'newTab' : 'none');
    setQuery('');
  };
  let idx = -1;
  return (
    <div className="home-search">
      <div className="home-search-field">
        <Icon name="search" size={19} className="home-search-icon" />
        <input
          ref={input}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search your computer and the web"
          spellCheck={false}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setSel((s) => Math.min(flat.length - 1, s + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setSel((s) => Math.max(0, s - 1));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              run(flat[sel], e.ctrlKey);
            } else if (e.key === 'Escape') setQuery('');
          }}
        />
        {pending ? <span className="spinner" style={{ width: 14, height: 14 }} /> : <span className="home-search-hint">Anywhere <Kbd keys="Ctrl+K" /></span>}
      </div>
      {query.trim() && flat.length > 0 && (
        <div className="home-results" role="listbox">
          {groups.map((g) => (
            <div key={g.category}>
              <div className="res-group-label">{CATEGORY_LABEL[g.category]}</div>
              {g.items.map((r) => {
                idx++;
                const i = idx;
                return <ResultRow key={r.id} r={r} query={query} selected={i === sel} onHover={() => setSel(i)} onSelect={(e) => run(r, e.ctrlKey)} />;
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Pinned destinations ──────────────────────────────────────────────────────
function PinnedSection() {
  const wsId = useApp((s) => s.tabs.workspaceId);
  const ws = useApp((s) => s.workspaces.find((w) => w.id === wsId));
  const { data: pins = [] } = useLive(() => invoke('pins:list', { scope: 'home' }), ['pins:changed']);
  const { data: wsPins = [] } = useLive(() => (wsId ? invoke('pins:list', { scope: wsId }) : Promise.resolve([])), ['pins:changed'], [wsId]);
  const [adding, setAdding] = useState<string | null>(null);
  return (
    <section className="home-section">
      <div className="home-section-head">
        <h2>Pinned</h2>
        <Button size="sm" variant="ghost" icon="plus" onClick={() => setAdding('home')}>
          Add
        </Button>
      </div>
      <PinGrid pins={pins} scope="home" onAdd={() => setAdding('home')} />
      {wsPins.length > 0 && ws && (
        <>
          <div className="home-section-head home-subhead">
            <h3>
              In {ws.name}
            </h3>
            <Button size="sm" variant="ghost" icon="plus" onClick={() => setAdding(ws.id)}>
              Add
            </Button>
          </div>
          <PinGrid pins={wsPins} scope={ws.id} />
        </>
      )}
      <AddPinDialog scope={adding} onClose={() => setAdding(null)} />
    </section>
  );
}

function PinGrid({ pins, scope, onAdd }: { pins: Pin[]; scope: string; onAdd?: () => void }) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [order, setOrder] = useState<Pin[]>(pins);
  useEffect(() => setOrder(pins), [pins]);
  const [ctx, setCtx] = useState<Pin | null>(null);
  const menu = useContextMenu(() =>
    ctx
      ? [
          { id: 'open', label: 'Open', icon: 'external-link', onSelect: () => openPin(ctx) },
          ...(ctx.kind === 'web' ? [{ id: 'newtab', label: 'Open in new tab', icon: 'plus', onSelect: () => invoke('tabs:create', { url: ctx.target }).then(() => useApp.getState().setSurface('browser')) }] : []),
          { id: 'rename', label: 'Rename…', icon: 'pencil', onSelect: async () => {
            const t = await useApp.getState().prompt({ title: 'Rename pin', initial: ctx.title, confirmLabel: 'Save' });
            if (t?.trim()) invoke('pins:rename', { pinId: ctx.id, title: t.trim() });
          } },
          { id: 'sep', label: '', separator: true },
          { id: 'remove', label: 'Unpin', icon: 'pin-off', danger: true, onSelect: () => invoke('pins:remove', { pinId: ctx.id }) },
        ]
      : [],
  );
  if (!order.length && onAdd) {
    return (
      <button className="home-pin-empty" onClick={onAdd}>
        <Icon name="pin" size={16} />
        <span>
          Pin websites, apps, games, folders and files here for one-click access.
        </span>
      </button>
    );
  }
  return (
    <div className="home-pins">
      {order.map((p) => (
        <button
          key={p.id}
          className={`home-pin ${dragId === p.id ? 'is-dragging' : ''}`}
          onClick={() => openPin(p)}
          onContextMenu={(e) => {
            setCtx(p);
            menu.onContextMenu(e);
          }}
          draggable
          onDragStart={() => setDragId(p.id)}
          onDragOver={(e) => {
            e.preventDefault();
            if (!dragId || dragId === p.id) return;
            const from = order.findIndex((x) => x.id === dragId);
            const to = order.findIndex((x) => x.id === p.id);
            const next = [...order];
            next.splice(to, 0, next.splice(from, 1)[0]);
            setOrder(next);
          }}
          onDragEnd={() => {
            setDragId(null);
            invoke('pins:reorder', { scope, ids: order.map((x) => x.id) });
          }}
          data-tip={p.kind === 'web' ? displayUrl(p.target) : undefined}
        >
          <span className={`home-pin-tile is-${p.kind}`}>{p.kind === 'web' ? <Favicon src={p.icon} url={p.target} size={24} /> : <PinGlyph pin={p} size={p.kind === 'game' ? 56 : 28} />}</span>
          <span className="home-pin-label ellipsis">{p.title}</span>
        </button>
      ))}
      {onAdd && (
        <button className="home-pin home-pin-add" onClick={onAdd} aria-label="Add pin">
          <span className="home-pin-tile">
            <Icon name="plus" size={18} />
          </span>
          <span className="home-pin-label">Add</span>
        </button>
      )}
      {menu.element}
    </div>
  );
}

export function AddPinDialog({ scope, onClose }: { scope: string | null; onClose: () => void }) {
  const [mode, setMode] = useState<'web' | 'library'>('web');
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [q, setQ] = useState('');
  const [items, setItems] = useState<LibraryItem[]>([]);
  useEffect(() => {
    if (!scope) return;
    setUrl('');
    setTitle('');
    setQ('');
  }, [scope]);
  useEffect(() => {
    if (mode !== 'library' || !scope) return;
    const t = setTimeout(() => invoke('library:query', { text: q || undefined, kinds: ['app', 'game', 'folder', 'file'], sort: q ? undefined : 'frequent', limit: 40 }).then((p) => setItems(p.items)), 80);
    return () => clearTimeout(t);
  }, [q, mode, scope]);
  const addWeb = async () => {
    let u = url.trim();
    if (!u) return;
    if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
    try {
      new URL(u);
    } catch {
      useApp.getState().toast({ kind: 'error', title: 'That doesn’t look like a web address' });
      return;
    }
    await invoke('pins:add', { scope: scope!, kind: 'web', target: u, title: title.trim() || displayUrl(u).split('/')[0], icon: null });
    onClose();
  };
  const addItem = async (it: LibraryItem) => {
    await invoke('pins:add', { scope: scope!, kind: it.kind === 'shortcut' || it.kind === 'web' ? 'app' : (it.kind as 'app' | 'game' | 'file' | 'folder'), target: String(it.id), title: it.name, icon: null });
    onClose();
  };
  return (
    <Dialog open={!!scope} onClose={onClose} title="Add a pin" width={480} footer={mode === 'web' ? <><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={addWeb} disabled={!url.trim()}>Pin website</Button></> : undefined}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <Segmented value={mode} onChange={setMode} options={[{ value: 'web', label: 'Website', icon: 'globe' }, { value: 'library', label: 'From your computer', icon: 'library' }]} />
        {mode === 'web' ? (
          <>
            <TextField autoFocus icon="link" placeholder="example.com" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addWeb()} />
            <TextField icon="pencil" placeholder="Name (optional)" value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addWeb()} />
          </>
        ) : (
          <>
            <TextField autoFocus icon="search" placeholder="Search apps, games, folders and files" value={q} onChange={(e) => setQ(e.target.value)} />
            <div className="pin-pick-list">
              {items.map((it) => (
                <button key={it.id} className="res-row is-compact" onClick={() => addItem(it)}>
                  <span className="res-icon" style={{ width: 24, height: 24 }}>
                    <Thumb src={it.kind === 'app' ? `jesta-media://icon/${it.id}` : it.kind === 'game' ? `jesta-media://game/${it.id}/cover` : it.category === 'image' ? `jesta-media://thumb/${it.id}` : null} alt={it.name} fallbackIcon={it.kind === 'folder' ? 'folder' : 'file'} letter={it.kind === 'game'} fit={it.kind === 'app' ? 'contain' : 'cover'} />
                  </span>
                  <span className="res-text">
                    <span className="res-title ellipsis">{it.name}</span>
                    <span className="res-sub ellipsis">{it.kind === 'app' ? 'Application' : it.kind === 'game' ? 'Game' : it.path}</span>
                  </span>
                  <Icon name="plus" size={14} />
                </button>
              ))}
              {!items.length && <p className="home-custom-note" style={{ padding: 12 }}>Nothing found. Add folders to index in Settings → Library.</p>}
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}

// ── Continue ────────────────────────────────────────────────────────────────
interface ContinueEntry { key: string; title: string; sub: string; at: number; icon: React.ReactNode; open: () => void }

function ContinueSection() {
  const { data } = useLive(
    async () => {
      const [history, items, tracks, ws] = await Promise.all([
        invoke('history:query', { limit: 60 }),
        invoke('library:query', { sort: 'recent', limit: 12, kinds: ['app', 'game', 'file', 'folder'] }),
        invoke('media:tracks', { recent: true }),
        invoke('workspaces:list'),
      ]);
      return { history, items: items.items.filter((i) => i.lastUsed > 0), tracks: tracks.slice(0, 4), ws };
    },
    ['history:changed', 'library:changed', 'media:changed', 'workspaces:changed'],
  );
  const currentWs = useApp((s) => s.tabs.workspaceId);
  const entries = useMemo((): ContinueEntry[] => {
    if (!data) return [];
    const out: ContinueEntry[] = [];
    const seen = new Set<string>();
    for (const h of data.history) {
      let host = '';
      try {
        host = new URL(h.url).host;
      } catch {
        continue;
      }
      if (seen.has(host)) continue;
      seen.add(host);
      out.push({ key: `h${h.id}`, title: h.title || displayUrl(h.url), sub: host.replace(/^www\./, ''), at: h.visitedAt, icon: <Favicon src={h.favicon} url={h.url} size={18} />, open: () => executeResult({ id: `hist:${h.url}`, category: 'history', title: h.title, subtitle: '', icon: { kind: 'lucide', name: 'globe' }, score: 0, action: { type: 'navigate', url: h.url } }, '', 'none') });
      if (out.length >= 6) break;
    }
    for (const it of data.items) {
      out.push({
        key: `i${it.id}`,
        title: it.name,
        sub: it.kind === 'app' ? 'Application' : it.kind === 'game' ? 'Game' : it.kind === 'folder' ? 'Folder' : (it.ext || 'file').toUpperCase() + ' file',
        at: it.lastUsed,
        icon: <Thumb src={it.kind === 'app' ? `jesta-media://icon/${it.id}` : it.kind === 'game' ? `jesta-media://game/${it.id}/cover` : it.category === 'image' ? `jesta-media://thumb/${it.id}` : null} alt={it.name} fallbackIcon={it.kind === 'folder' ? 'folder' : 'file-text'} letter={it.kind === 'game'} size={20} fit={it.kind === 'app' ? 'contain' : 'cover'} />,
        open: () => invoke('library:open', { itemId: it.id }),
      });
    }
    for (const t of data.tracks) {
      out.push({ key: `t${t.id}`, title: t.title, sub: t.artist, at: t.lastPlayed, icon: <Thumb src={t.artKey ? `jesta-media://art/${t.artKey}` : null} alt={t.album} fallbackIcon="music" size={20} />, open: () => usePlayer.getState().playTracks([t], 0) });
    }
    for (const w of data.ws) {
      if (w.id === currentWs || !w.lastActiveAt) continue;
      out.push({ key: `w${w.id}`, title: w.name, sub: `Workspace · ${w.tabCount} tabs`, at: w.lastActiveAt, icon: <span className="ws-glyph" style={{ ['--ws-color' as string]: w.color, width: 20, height: 20, borderRadius: 5 }}><Icon name={w.icon} size={12} /></span>, open: () => invoke('workspaces:activate', { workspaceId: w.id }) });
    }
    return out.sort((a, b) => b.at - a.at).slice(0, 10);
  }, [data, currentWs]);

  if (!data) return null;
  return (
    <section className="home-section">
      <div className="home-section-head">
        <h2>Continue</h2>
      </div>
      {entries.length === 0 ? (
        <p className="home-quiet">Websites you visit, files and apps you open, and music you play will appear here.</p>
      ) : (
        <div className="home-continue">
          {entries.map((e) => (
            <button key={e.key} className="home-continue-row" onClick={e.open}>
              <span className="home-continue-icon">{e.icon}</span>
              <span className="home-continue-text">
                <span className="ellipsis">{e.title}</span>
                <span className="home-continue-sub ellipsis">{e.sub}</span>
              </span>
              <span className="home-continue-time tnum">{relativeTime(e.at)}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

function RecentGames() {
  const { data: games = [] } = useLive(() => invoke('games:list'), ['library:changed']);
  const recent = useMemo(
    () => [...games].sort((a, b) => Math.max(b.lastUsed, Number(b.meta.lastPlayed ?? 0)) - Math.max(a.lastUsed, Number(a.meta.lastPlayed ?? 0))).slice(0, 6),
    [games],
  );
  if (!recent.length) return null;
  return (
    <section className="home-section">
      <div className="home-section-head">
        <h2>Jump back in</h2>
        <Button size="sm" variant="ghost" iconRight="chevron-right" onClick={() => useApp.getState().setSurface('games')}>
          All games
        </Button>
      </div>
      <div className="home-games">
        {recent.map((g) => (
          <button key={g.id} className="home-game" onClick={() => invoke('library:open', { itemId: g.id })}>
            <span className="home-game-art">
              <Thumb src={`jesta-media://game/${g.id}/cover`} alt={g.name} letter />
              <span className="home-game-play">
                <Icon name="play" size={16} />
              </span>
            </span>
            <span className="home-game-name ellipsis">{g.name}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

function WorkspaceStrip() {
  const workspaces = useApp((s) => s.workspaces);
  const current = useApp((s) => s.tabs.workspaceId);
  return (
    <section className="home-section">
      <div className="home-section-head">
        <h2>Workspaces</h2>
      </div>
      <div className="home-ws-row">
        {workspaces.map((w, i) => (
          <button key={w.id} className={`home-ws-card ${w.id === current ? 'is-current' : ''}`} style={{ ['--ws-color' as string]: w.color }} onClick={() => invoke('workspaces:activate', { workspaceId: w.id })}>
            <span className="ws-glyph">
              <Icon name={w.icon} size={14} />
            </span>
            <span className="home-ws-text">
              <span className="ellipsis">{w.name}</span>
              <span className="home-continue-sub tnum">{w.id === current ? 'Current' : `${w.tabCount} tabs`}</span>
            </span>
            {i < 9 && <span className="home-ws-kbd">Ctrl+Alt+{i + 1}</span>}
          </button>
        ))}
      </div>
    </section>
  );
}
