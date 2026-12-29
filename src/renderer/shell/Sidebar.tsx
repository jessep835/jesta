import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../stores/app';
import { usePlayer } from '../stores/player';
import { invoke, on, isPrivateWindow } from '../lib/api';
import { runAction, createWorkspaceInteractive } from '../lib/actions';
import { Icon } from '../components/Icon';
import { BrandMark } from '../components/Brand';
import { IconButton, Popover, Thumb, Favicon, useContextMenu } from '../components/ui';
import { shortcutFor } from '@shared/shortcuts';
import type { Pin, Surface, Download } from '@shared/types';
import { openPin } from '../lib/pins';

const NAV: Record<Surface, { label: string; icon: string; action: string }> = {
  home: { label: 'Home', icon: 'house', action: 'nav.home' },
  browser: { label: 'Browser', icon: 'globe', action: '' },
  library: { label: 'Library', icon: 'library', action: 'nav.library' },
  games: { label: 'Games', icon: 'gamepad-2', action: 'nav.games' },
  movies: { label: 'Movies', icon: 'clapperboard', action: 'nav.movies' },
  media: { label: 'Media', icon: 'music', action: 'nav.media' },
  workspaces: { label: 'Workspaces', icon: 'layers', action: 'nav.workspaces' },
  downloads: { label: 'Downloads', icon: 'download', action: 'nav.downloads' },
  history: { label: 'History', icon: 'history', action: 'nav.history' },
  bookmarks: { label: 'Bookmarks', icon: 'bookmark', action: 'nav.bookmarks' },
  settings: { label: 'Settings', icon: 'settings', action: 'nav.settings' },
};

export function Sidebar() {
  const surface = useApp((s) => s.surface);
  const items = useApp((s) => s.settings['appearance.sidebar'] === 'compact');
  const navItems = useApp((s) => s.settings['sidebar.items']);
  const overrides = useApp((s) => s.settings['shortcuts.overrides']);
  const setSurface = useApp((s) => s.setSurface);
  const compact = items;
  const downloads = useActiveDownloads();

  return (
    <aside className="sidebar" aria-label="Navigation">
      <div className="sidebar-head drag">
        <div className="brand">
          <BrandMark />
          <span className="brand-word">JESTA</span>
        </div>
      </div>
      {!isPrivateWindow && <WorkspaceSwitcher compact={compact} />}
      {isPrivateWindow && (
        <div className="ws-switch" style={{ ['--ws-color' as string]: 'var(--accent)' }}>
          <span className="ws-glyph">
            <Icon name="venetian-mask" size={15} />
          </span>
          <span className="ws-switch-text">
            <span className="ws-switch-name">Private</span>
            <span className="ws-switch-meta">Nothing is saved</span>
          </span>
        </div>
      )}
      <nav className="sb-nav">
        {navItems.map((id) => {
          const n = NAV[id];
          if (!n) return null;
          const sc = n.action ? shortcutFor(n.action, overrides) : undefined;
          const active = surface === id;
          return (
            <button
              key={id}
              className={`sb-item ${active ? 'is-active' : ''}`}
              onClick={() => setSurface(id)}
              data-tip={compact ? (sc ? `${n.label}\u2003${sc}` : n.label) : undefined}
              data-tip-placement="right"
              aria-current={active ? 'page' : undefined}
            >
              <Icon name={n.icon} size={17} className="sb-icon" />
              <span className="sb-label ellipsis">{n.label}</span>
              {id === 'downloads' && downloads > 0 && (
                <span className="sb-badge">
                  <span className="sb-badge-dot" />
                  <span className="sb-badge-text tnum">{downloads}</span>
                </span>
              )}
            </button>
          );
        })}
      </nav>
      {!isPrivateWindow && <WorkspacePins compact={compact} />}
      <div className="sb-spacer" />
      <div className="sb-foot">
        <MiniPlayer compact={compact} />
        <div className="sb-foot-row">
          <button className={`sb-item ${surface === 'settings' ? 'is-active' : ''}`} onClick={() => setSurface('settings')} data-tip={compact ? 'Settings' : undefined} data-tip-placement="right">
            <Icon name="settings" size={17} className="sb-icon" />
            <span className="sb-label">Settings</span>
          </button>
          <IconButton icon={compact ? 'panel-left' : 'panel-left-close'} label={compact ? 'Expand sidebar' : 'Collapse sidebar'} shortcut="Ctrl+B" tipPlacement="right" onClick={() => runAction('sidebar.toggle')} />
        </div>
      </div>
    </aside>
  );
}

function useActiveDownloads(): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    const count = (list: Download[]) => setN(list.filter((d) => d.state === 'progressing' || d.state === 'paused').length);
    invoke('downloads:list').then(count).catch(() => undefined);
    return on('downloads:changed', count);
  }, []);
  return n;
}

const WorkspaceSwitcher = memo(function WorkspaceSwitcher({ compact }: { compact: boolean }) {
  const workspaces = useApp((s) => s.workspaces);
  const current = useApp((s) => s.tabs.workspaceId);
  const tabCount = useApp((s) => s.tabs.tabs.length);
  const ws = workspaces.find((w) => w.id === current);
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const [hi, setHi] = useState(0);

  useEffect(() => {
    if (!open) return;
    setHi(Math.max(0, workspaces.findIndex((w) => w.id === current)));
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown') setHi((h) => Math.min(workspaces.length - 1, h + 1));
      else if (e.key === 'ArrowUp') setHi((h) => Math.max(0, h - 1));
      else if (e.key === 'Enter') {
        const w = workspaces[hi];
        if (w) invoke('workspaces:activate', { workspaceId: w.id });
        setOpen(false);
      } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, workspaces, current, hi]);

  if (!ws) return <div className="ws-switch" />;
  return (
    <>
      <button
        ref={btn}
        className="ws-switch"
        style={{ ['--ws-color' as string]: ws.color }}
        onClick={() => setOpen((o) => !o)}
        data-tip={compact ? `${ws.name} — switch workspace` : undefined}
        data-tip-placement="right"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <span className="ws-glyph">
          <Icon name={ws.icon || 'layers'} size={15} />
        </span>
        <span className="ws-switch-text">
          <span className="ws-switch-name ellipsis">{ws.name}</span>
          <span className="ws-switch-meta tnum">
            {tabCount} tab{tabCount === 1 ? '' : 's'}
          </span>
        </span>
        {!compact && <Icon name="chevron-down" size={14} className="sb-icon" />}
      </button>
      <Popover anchor={btn.current} open={open} onClose={() => setOpen(false)} placement={compact ? 'right-start' : 'bottom-start'} width={264} className="ws-menu">
        <div className="ws-menu-label">Workspaces</div>
        {workspaces.map((w, i) => (
          <button
            key={w.id}
            className={`ws-menu-item ${i === hi ? 'is-hi' : ''}`}
            style={{ ['--ws-color' as string]: w.color }}
            onPointerEnter={() => setHi(i)}
            onClick={() => {
              invoke('workspaces:activate', { workspaceId: w.id });
              setOpen(false);
            }}
          >
            <span className="ws-glyph">
              <Icon name={w.icon || 'layers'} size={14} />
            </span>
            <span className="ws-menu-item-text">
              <span className="ellipsis">{w.name}</span>
              <span className="ws-menu-item-meta tnum">
                {w.id === current ? 'Current' : `${w.tabCount} tab${w.tabCount === 1 ? '' : 's'}`}
              </span>
            </span>
            {w.id === current ? <Icon name="check" size={14} className="sb-icon" /> : i < 9 ? <span className="ws-menu-kbd">Ctrl+Alt+{i + 1}</span> : null}
          </button>
        ))}
        <div className="menu-sep" />
        <button
          className="menu-item"
          onClick={() => {
            setOpen(false);
            createWorkspaceInteractive();
          }}
        >
          <span className="menu-icon">
            <Icon name="plus" size={15} />
          </span>
          <span className="menu-label">New workspace</span>
        </button>
        <button
          className="menu-item"
          onClick={() => {
            setOpen(false);
            useApp.getState().setSurface('workspaces');
          }}
        >
          <span className="menu-icon">
            <Icon name="settings-2" size={15} />
          </span>
          <span className="menu-label">Manage workspaces</span>
        </button>
      </Popover>
    </>
  );
});

const WorkspacePins = memo(function WorkspacePins({ compact }: { compact: boolean }) {
  const scope = useApp((s) => s.tabs.workspaceId);
  const [pins, setPins] = useState<Pin[]>([]);
  const load = useCallback(() => {
    if (scope) invoke('pins:list', { scope }).then(setPins).catch(() => setPins([]));
  }, [scope]);
  useEffect(() => {
    load();
    return on('pins:changed', (p) => {
      if (p.scope === scope || p.scope === '*') load();
    });
  }, [load, scope]);
  const [ctxPin, setCtxPin] = useState<Pin | null>(null);
  const menu = useContextMenu(() =>
    ctxPin
      ? [
          { id: 'open', label: 'Open', icon: 'external-link', onSelect: () => openPin(ctxPin) },
          { id: 'rename', label: 'Rename…', icon: 'pencil', onSelect: async () => {
            const t = await useApp.getState().prompt({ title: 'Rename pin', initial: ctxPin.title, confirmLabel: 'Save' });
            if (t?.trim()) invoke('pins:rename', { pinId: ctxPin.id, title: t.trim() });
          } },
          { id: 'sep', label: '', separator: true },
          { id: 'unpin', label: 'Unpin', icon: 'pin-off', danger: true, onSelect: () => invoke('pins:remove', { pinId: ctxPin.id }) },
        ]
      : [],
  );
  if (!pins.length) return null;
  return (
    <div className="sb-section">
      <div className="sb-section-title">Pinned</div>
      <div className="sb-pins">
        {pins.map((p) => (
          <button
            key={p.id}
            className="sb-item"
            onClick={() => openPin(p)}
            onContextMenu={(e) => {
              setCtxPin(p);
              menu.onContextMenu(e);
            }}
            data-tip={compact ? p.title : undefined}
            data-tip-placement="right"
          >
            <span className="sb-pin-icon">{p.kind === 'web' ? <Favicon src={p.icon} url={p.target} size={16} /> : <PinGlyph pin={p} />}</span>
            <span className="sb-label ellipsis">{p.title}</span>
          </button>
        ))}
      </div>
      {menu.element}
    </div>
  );
});

export function PinGlyph({ pin, size = 16 }: { pin: Pin; size?: number }) {
  if (pin.kind === 'app' || pin.kind === 'file') return <Thumb src={`jesta-media://${pin.kind === 'app' ? 'icon' : 'thumb'}/${pin.target}`} alt={pin.title} size={size} fallbackIcon={pin.kind === 'app' ? 'app-window' : 'file'} fit="contain" />;
  if (pin.kind === 'game') return <Thumb src={`jesta-media://game/${pin.target}/cover`} alt={pin.title} size={size} letter />;
  return <Icon name={pin.kind === 'folder' ? 'folder' : pin.kind === 'workspace' ? 'layers' : pin.kind === 'media' ? 'music' : 'globe'} size={size} className="sb-icon" />;
}

const MiniPlayer = memo(function MiniPlayer({ compact }: { compact: boolean }) {
  const current = usePlayer((s) => s.current);
  const playing = usePlayer((s) => s.playing);
  const position = usePlayer((s) => s.position);
  const duration = usePlayer((s) => s.duration);
  const p = usePlayer.getState();
  if (!current) return null;
  const art = current.artKey ? `jesta-media://art/${current.artKey}` : null;
  if (compact) {
    return (
      <div className="mini">
        <button className={`mini-compact-btn ${playing ? '' : 'is-paused'}`} onClick={() => p.toggle()} data-tip={`${current.title} — ${current.artist}`} data-tip-placement="right" aria-label={playing ? 'Pause' : 'Play'}>
          <span className="mini-art">
            <Thumb src={art} alt={current.album} fallbackIcon="music" />
          </span>
          <span className="mini-art-overlay">
            <Icon name={playing ? 'pause' : 'play'} size={15} />
          </span>
        </button>
      </div>
    );
  }
  return (
    <div className="mini">
      <div className="mini-row">
        <button className="mini-art" onClick={() => useApp.getState().setSurface('media')} aria-label="Open media">
          <Thumb src={art} alt={current.album} fallbackIcon="music" />
        </button>
        <button className="mini-text" onClick={() => useApp.getState().setSurface('media')}>
          <span className="mini-title ellipsis">{current.title}</span>
          <span className="mini-artist ellipsis">{current.artist}</span>
        </button>
      </div>
      <div className="mini-progress">
        <div style={{ width: `${duration ? (position / duration) * 100 : 0}%` }} />
      </div>
      <div className="mini-controls">
        <IconButton icon="skip-back" label="Previous" size="sm" onClick={() => p.previous()} />
        <IconButton icon={playing ? 'pause' : 'play'} label={playing ? 'Pause' : 'Play'} size="sm" onClick={() => p.toggle()} shortcut="Ctrl+Alt+Space" />
        <IconButton icon="skip-forward" label="Next" size="sm" onClick={() => p.next(true)} />
      </div>
    </div>
  );
});
