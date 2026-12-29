import { useEffect, useState } from 'react';
import { useApp } from '../stores/app';
import { invoke, isPrivateWindow } from '../lib/api';
import { useLive } from '../lib/hooks';
import { openPin } from '../lib/pins';
import { createWorkspaceInteractive } from '../lib/actions';
import { Icon, WORKSPACE_ICONS } from '../components/Icon';
import { Button, Dialog, EmptyState, IconButton, Select, Switch, TextField, useContextMenu } from '../components/ui';
import { AddPinDialog } from './Home';
import { PinGlyph } from '../shell/Sidebar';
import { WORKSPACE_COLORS, relativeTime } from '@shared/defaults';
import type { HomeConfig, Workspace } from '@shared/types';
import './workspaces.css';

export default function Workspaces() {
  const workspaces = useApp((s) => s.workspaces);
  const activeId = useApp((s) => s.tabs.workspaceId);
  const [editing, setEditing] = useState<Workspace | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);

  const drop = (targetId: string) => {
    if (!dragId || dragId === targetId) return;
    const ids = workspaces.map((w) => w.id).filter((x) => x !== dragId);
    ids.splice(ids.indexOf(targetId), 0, dragId);
    invoke('workspaces:reorder', { ids });
  };

  return (
    <div className="surface-scroll">
      <div className="surface-page">
        <div className="surface-header">
          <div>
            <h1 className="surface-title">Workspaces</h1>
            <p className="surface-subtitle">Each workspace keeps its own tabs, tab groups and pinned items. Switching restores them exactly.</p>
          </div>
          <div className="surface-actions">
            <Button variant="primary" icon="plus" onClick={createWorkspaceInteractive} disabled={isPrivateWindow}>
              New workspace
            </Button>
          </div>
        </div>
        {isPrivateWindow && <div className="ws-note"><Icon name="venetian-mask" size={14} /> This is a private window. Its tabs are not saved and it doesn’t use workspaces.</div>}
        {!workspaces.length ? (
          <EmptyState icon="layers" title="No workspaces" />
        ) : (
          <div className="ws-grid">
            {workspaces.map((w) => (
              <WorkspaceCard
                key={w.id}
                w={w}
                active={w.id === activeId}
                onEdit={() => setEditing(w)}
                dragging={dragId === w.id}
                over={overId === w.id && dragId !== w.id}
                dragProps={{
                  draggable: true,
                  onDragStart: (e: React.DragEvent) => {
                    setDragId(w.id);
                    e.dataTransfer.effectAllowed = 'move';
                  },
                  onDragEnd: () => {
                    setDragId(null);
                    setOverId(null);
                  },
                  onDragOver: (e: React.DragEvent) => {
                    e.preventDefault();
                    setOverId(w.id);
                  },
                  onDrop: (e: React.DragEvent) => {
                    e.preventDefault();
                    drop(w.id);
                    setDragId(null);
                    setOverId(null);
                  },
                }}
              />
            ))}
            <button className="ws-card ws-card-new" onClick={createWorkspaceInteractive} disabled={isPrivateWindow}>
              <Icon name="plus" size={20} />
              <span>New workspace</span>
            </button>
          </div>
        )}
      </div>
      {editing && <EditWorkspace w={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function WorkspaceCard({ w, active, onEdit, dragging, over, dragProps }: { w: Workspace; active: boolean; onEdit: () => void; dragging: boolean; over: boolean; dragProps: React.HTMLAttributes<HTMLDivElement> & { draggable: boolean } }) {
  const { data: pins = [] } = useLive(() => invoke('pins:list', { scope: w.id }), ['pins:changed'], [w.id]);
  const count = useApp((s) => s.workspaces.length);
  const activate = async () => {
    if (!active) await invoke('workspaces:activate', { workspaceId: w.id });
    useApp.getState().setSurface('browser');
  };
  const del = async () => {
    const ok = await useApp.getState().confirm({ title: `Delete “${w.name}”?`, body: `Its ${w.tabCount} tab${w.tabCount === 1 ? '' : 's'}, tab groups and pins will be removed. This can’t be undone.`, confirmLabel: 'Delete workspace', danger: true });
    if (ok) invoke('workspaces:delete', { workspaceId: w.id }).catch((e) => useApp.getState().toast({ kind: 'error', title: 'Couldn’t delete workspace', body: (e as Error).message }));
  };
  const menu = useContextMenu(() => [
    { id: 'open', label: active ? 'Go to workspace' : 'Switch to workspace', icon: 'arrow-right', onSelect: activate },
    { id: 'edit', label: 'Edit…', icon: 'pencil', onSelect: onEdit },
    { id: 'dup', label: 'Duplicate', icon: 'copy', onSelect: () => invoke('workspaces:duplicate', { workspaceId: w.id }).then((n) => useApp.getState().toast({ kind: 'success', title: `Created “${n.name}”` })) },
    { id: 's', label: '', separator: true },
    { id: 'del', label: 'Delete', icon: 'trash-2', danger: true, disabled: count <= 1 || active, onSelect: del },
  ]);
  return (
    <div className={`ws-card ${active ? 'is-active' : ''} ${dragging ? 'is-dragging' : ''} ${over ? 'is-over' : ''}`} style={{ ['--ws' as string]: w.color }} onContextMenu={menu.onContextMenu} {...dragProps}>
      <div className="ws-card-top">
        <span className="ws-card-icon"><Icon name={w.icon} size={18} /></span>
        <div className="ws-card-title">
          <strong className="ellipsis">{w.name}</strong>
          <span className="tnum">
            {w.tabCount} tab{w.tabCount === 1 ? '' : 's'} · {active ? 'Active now' : `Used ${relativeTime(w.lastActiveAt)}`}
          </span>
        </div>
        <IconButton icon="ellipsis" label="Workspace options" size="sm" onClick={(e) => menu.open(e.currentTarget.getBoundingClientRect().left, e.currentTarget.getBoundingClientRect().bottom + 4)} />
      </div>
      <div className="ws-card-pins">
        {pins.length ? (
          pins.slice(0, 8).map((p) => (
            <button key={p.id} className="ws-pin" data-tip={p.title} onClick={() => openPin(p)}>
              <PinGlyph pin={p} size={16} />
            </button>
          ))
        ) : (
          <span className="ws-card-empty">No pinned items</span>
        )}
        {pins.length > 8 && <span className="ws-card-more tnum">+{pins.length - 8}</span>}
      </div>
      <div className="ws-card-foot">
        <Button size="sm" variant={active ? 'secondary' : 'primary'} onClick={activate}>{active ? 'Open' : 'Switch'}</Button>
        <Button size="sm" variant="ghost" icon="pencil" onClick={onEdit}>Edit</Button>
        <span className="ws-grip" aria-hidden><Icon name="grip-vertical" size={14} /></span>
      </div>
      {menu.element}
    </div>
  );
}

const KIND_ICON: Record<string, string> = { app: 'app-window', game: 'gamepad-2', file: 'file', folder: 'folder', media: 'music' };

/** What this workspace opens by itself: apps, games, files, folders and one piece of music. */
function AutostartEditor({ workspaceId }: { workspaceId: string }) {
  const { data: pins = [] } = useLive(() => invoke('pins:list', { scope: workspaceId }), ['pins:changed'], [workspaceId]);
  const { data: saved = [] } = useLive(() => invoke('music:saved'), ['media:changed']);
  const { data: playlists = [] } = useLive(() => invoke('media:playlists'), ['media:changed']);
  const [adding, setAdding] = useState(false);
  const items = pins.filter((p) => p.kind !== 'web' && p.kind !== 'workspace' && p.kind !== 'media');
  const music = pins.find((p) => p.kind === 'media' && p.autostart);
  const musicOptions = [
    { value: '', label: 'Nothing' },
    ...playlists.map((p) => ({ value: `playlist:${p.id}`, label: `Playlist: ${p.name}` })),
    ...saved.filter((t) => t.remote).map((t) => ({ value: `saved:${t.remote!.provider}:${t.remote!.sourceId}`, label: `${t.remote!.live ? 'Radio' : 'Track'}: ${t.title}` })),
  ];
  const setMusic = async (target: string) => {
    for (const p of pins.filter((x) => x.kind === 'media' && x.autostart)) await invoke('pins:setAutostart', { pinId: p.id, on: false });
    if (!target) return;
    const label = musicOptions.find((o) => o.value === target)?.label.replace(/^[A-Za-z]+: /, '') ?? 'Music';
    const pin = await invoke('pins:add', { scope: workspaceId, kind: 'media', target, title: label, icon: null });
    await invoke('pins:setAutostart', { pinId: pin.id, on: true });
  };
  return (
    <div>
      <span className="field-label">Opens by itself</span>
      <p className="field-hint">The first time you switch to this workspace each session, JESTA opens these for you. Its tabs always come back.</p>
      <div className="ws-auto">
        {items.map((p) => (
          <div key={p.id} className="ws-opt">
            <span className="ws-auto-name"><Icon name={KIND_ICON[p.kind] ?? 'pin'} size={14} /> <span className="ellipsis">{p.title}</span></span>
            <Switch checked={p.autostart} onChange={(on) => invoke('pins:setAutostart', { pinId: p.id, on })} label={`Open ${p.title} automatically`} />
          </div>
        ))}
        <div className="ws-opt">
          <span className="ws-auto-name"><Icon name="music" size={14} /> Play</span>
          <Select value={music?.target ?? ''} options={musicOptions.some((o) => o.value === music?.target) || !music ? musicOptions : [...musicOptions, { value: music.target, label: music.title }]} onChange={(v) => void setMusic(v)} width={220} />
        </div>
      </div>
      <Button size="sm" icon="plus" variant="subtle" onClick={() => setAdding(true)}>Add app, game or file</Button>
      {adding && <AddPinDialog scope={workspaceId} onClose={() => setAdding(false)} />}
    </div>
  );
}

function EditWorkspace({ w, onClose }: { w: Workspace; onClose: () => void }) {
  const [name, setName] = useState(w.name);
  const [color, setColor] = useState(w.color);
  const [icon, setIcon] = useState(w.icon);
  const [home, setHome] = useState<HomeConfig | null>(w.home);
  useEffect(() => {
    setName(w.name);
    setColor(w.color);
    setIcon(w.icon);
    setHome(w.home);
  }, [w]);
  const save = async () => {
    await invoke('workspaces:update', { workspaceId: w.id, name: name.trim() || w.name, color, icon, home });
    onClose();
  };
  return (
    <Dialog open onClose={onClose} title="Edit workspace" width={480} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save} disabled={!name.trim()}>Save</Button></>}>
      <div className="form-stack">
        <div>
          <label className="field-label" htmlFor="ws-name">Name</label>
          <TextField id="ws-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus onKeyDown={(e) => e.key === 'Enter' && name.trim() && save()} />
        </div>
        <div>
          <span className="field-label">Colour</span>
          <div className="ws-swatches">
            {WORKSPACE_COLORS.map((c) => (
              <button key={c} className={`ws-swatch ${color === c ? 'is-on' : ''}`} style={{ background: c }} aria-label={`Colour ${c}`} onClick={() => setColor(c)} />
            ))}
          </div>
        </div>
        <div>
          <span className="field-label">Symbol</span>
          <div className="ws-icons">
            {WORKSPACE_ICONS.map((i) => (
              <button key={i} className={`ws-icon-opt ${icon === i ? 'is-on' : ''}`} style={{ ['--ws' as string]: color }} aria-label={i} onClick={() => setIcon(i)}>
                <Icon name={i} size={16} />
              </button>
            ))}
          </div>
        </div>
        <AutostartEditor workspaceId={w.id} />
        <div>
          <div className="ws-home-head">
            <span className="field-label" style={{ margin: 0 }}>Custom Home for this workspace</span>
            <Switch checked={!!home} onChange={(v) => setHome(v ? { showPinned: true, showContinue: true, showGames: false } : null)} label="Custom Home" />
          </div>
          <p className="field-hint">When off, this workspace uses your global Home layout.</p>
          {home && (
            <div className="ws-home-opts">
              <div className="ws-opt"><span>Pinned</span><Switch checked={home.showPinned} onChange={(v) => setHome({ ...home, showPinned: v })} label="Pinned" /></div>
              <div className="ws-opt"><span>Continue</span><Switch checked={home.showContinue} onChange={(v) => setHome({ ...home, showContinue: v })} label="Continue" /></div>
              <div className="ws-opt"><span>Recent games</span><Switch checked={home.showGames} onChange={(v) => setHome({ ...home, showGames: v })} label="Recent games" /></div>
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}
