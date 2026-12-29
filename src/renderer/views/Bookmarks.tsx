import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../stores/app';
import { invoke } from '../lib/api';
import { useLive } from '../lib/hooks';
import { Icon } from '../components/Icon';
import { Button, Dialog, EmptyState, Favicon, IconButton, Menu, Select, TextField, useContextMenu } from '../components/ui';
import { displayUrl } from '@shared/omnibox';
import type { Bookmark } from '@shared/types';
import './lists.css';

const ROOT = '__root__';

export default function Bookmarks() {
  const { data: all = [], loading } = useLive(() => invoke('bookmarks:list'), ['bookmarks:changed']);
  const [folder, setFolder] = useState<string>(ROOT);
  const [text, setText] = useState('');
  const [editing, setEditing] = useState<Bookmark | 'new-bookmark' | 'new-folder' | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [moreMenu, setMoreMenu] = useState<HTMLElement | null>(null);

  const byParent = useMemo(() => {
    const m = new Map<string, Bookmark[]>();
    for (const b of all) {
      const k = b.parentId ?? ROOT;
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(b);
    }
    for (const l of m.values()) l.sort((a, b) => a.position - b.position);
    return m;
  }, [all]);
  const byId = useMemo(() => new Map(all.map((b) => [b.id, b])), [all]);
  const folderObj = folder === ROOT ? null : byId.get(folder) ?? null;
  useEffect(() => {
    if (folder !== ROOT && !folderObj && !loading) setFolder(ROOT);
  }, [folder, folderObj, loading]);

  const q = text.trim().toLowerCase();
  const items = q ? all.filter((b) => b.kind === 'bookmark' && (b.title.toLowerCase().includes(q) || (b.url ?? '').toLowerCase().includes(q))) : byParent.get(folder) ?? [];

  const crumbs: Bookmark[] = [];
  for (let f = folderObj; f; f = f.parentId ? byId.get(f.parentId) ?? null : null) crumbs.unshift(f);

  const moveTo = async (id: string, parentId: string | null, index: number) => {
    try {
      await invoke('bookmarks:move', { bookmarkId: id, parentId, index });
    } catch (e) {
      useApp.getState().toast({ kind: 'error', title: 'Couldn’t move bookmark', body: (e as Error).message });
    }
  };

  const doImport = async () => {
    try {
      await invoke('bookmarks:import');
    } catch (e) {
      useApp.getState().toast({ kind: 'error', title: 'Import failed', body: (e as Error).message });
    }
  };
  const doExport = () => invoke('bookmarks:export').catch((e) => useApp.getState().toast({ kind: 'error', title: 'Export failed', body: (e as Error).message }));

  return (
    <div className="bm">
      <nav className="bm-tree" aria-label="Bookmark folders">
        <FolderNode id={ROOT} name="All bookmarks" depth={0} byParent={byParent} current={folder} onSelect={(id) => { setFolder(id); setText(''); }} drag={drag} over={over} setOver={setOver} onDropInto={(target) => drag && moveTo(drag, target === ROOT ? null : target, (byParent.get(target) ?? []).length)} />
      </nav>
      <div className="surface-scroll">
        <div className="surface-page list-page">
          <div className="surface-header">
            <div>
              <div className="bm-crumbs">
                <button onClick={() => setFolder(ROOT)}>Bookmarks</button>
                {crumbs.map((c) => (
                  <span key={c.id}><Icon name="chevron-right" size={12} /><button onClick={() => setFolder(c.id)}>{c.title}</button></span>
                ))}
              </div>
              <h1 className="surface-title">{q ? 'Search results' : folderObj?.title ?? 'All bookmarks'}</h1>
            </div>
            <div className="surface-actions">
              <TextField icon="search" placeholder="Search bookmarks" value={text} onChange={(e) => setText(e.target.value)} style={{ width: 220 }} />
              <Button icon="folder-plus" onClick={() => setEditing('new-folder')}>New folder</Button>
              <Button variant="primary" icon="plus" onClick={() => setEditing('new-bookmark')}>Add bookmark</Button>
              <IconButton icon="ellipsis" label="Import and export" onClick={(e) => setMoreMenu(e.currentTarget)} />
            </div>
          </div>
          {!loading && !items.length ? (
            q ? <EmptyState icon="search" title="No matching bookmarks" /> : (
              <EmptyState icon="bookmark" title={folderObj ? 'This folder is empty' : 'No bookmarks yet'} body={folderObj ? 'Drag bookmarks here, or add one.' : 'Press Ctrl+D on any page to bookmark it, or import bookmarks from another browser.'}>
                {!folderObj && <Button icon="folder-down" onClick={doImport}>Import bookmarks (HTML)</Button>}
              </EmptyState>
            )
          ) : (
            <div className="list-section">
              {items.map((b, i) => (
                <BookmarkRow
                  key={b.id}
                  b={b}
                  path={q && b.parentId ? byId.get(b.parentId)?.title : undefined}
                  childCount={b.kind === 'folder' ? (byParent.get(b.id) ?? []).length : 0}
                  onOpenFolder={() => { setFolder(b.id); setText(''); }}
                  onEdit={() => setEditing(b)}
                  draggable={!q}
                  dragging={drag === b.id}
                  over={over === b.id}
                  onDragStart={() => setDrag(b.id)}
                  onDragEnd={() => { setDrag(null); setOver(null); }}
                  onDragOver={() => setOver(b.id)}
                  onDrop={() => {
                    if (!drag || drag === b.id) return;
                    if (b.kind === 'folder') moveTo(drag, b.id, (byParent.get(b.id) ?? []).length);
                    else moveTo(drag, b.parentId, i);
                  }}
                />
              ))}
            </div>
          )}
        </div>
      </div>
      <Menu anchor={moreMenu} open={!!moreMenu} onClose={() => setMoreMenu(null)} placement="bottom-end" items={[
        { id: 'imp', label: 'Import from HTML file…', icon: 'folder-down', onSelect: doImport },
        { id: 'exp', label: 'Export to HTML file…', icon: 'download', onSelect: doExport },
      ]} />
      {editing && <EditBookmark target={editing} parentId={folder === ROOT ? null : folder} folders={all.filter((b) => b.kind === 'folder')} onClose={() => setEditing(null)} />}
    </div>
  );
}

function FolderNode({ id, name, depth, byParent, current, onSelect, drag, over, setOver, onDropInto }: {
  id: string; name: string; depth: number; byParent: Map<string, Bookmark[]>; current: string; onSelect: (id: string) => void; drag: string | null; over: string | null; setOver: (id: string | null) => void; onDropInto: (id: string) => void;
}) {
  const [open, setOpen] = useState(depth < 1);
  const children = (byParent.get(id) ?? []).filter((b) => b.kind === 'folder');
  return (
    <>
      <div
        className={`bm-node ${current === id ? 'is-active' : ''} ${over === `tree:${id}` && drag ? 'is-over' : ''}`}
        style={{ paddingLeft: 8 + depth * 14 }}
        onDragOver={(e) => { if (drag) { e.preventDefault(); setOver(`tree:${id}`); } }}
        onDragLeave={() => setOver(null)}
        onDrop={(e) => { e.preventDefault(); onDropInto(id); setOver(null); }}
      >
        <button className="bm-node-caret" onClick={() => setOpen(!open)} style={{ visibility: children.length ? 'visible' : 'hidden' }} aria-label={open ? 'Collapse' : 'Expand'}>
          <Icon name={open ? 'chevron-down' : 'chevron-right'} size={12} />
        </button>
        <button className="bm-node-label" onClick={() => onSelect(id)}>
          <Icon name={id === '__root__' ? 'bookmark' : current === id ? 'folder-open' : 'folder'} size={14} />
          <span className="ellipsis">{name}</span>
        </button>
      </div>
      {open && children.map((c) => <FolderNode key={c.id} id={c.id} name={c.title} depth={depth + 1} byParent={byParent} current={current} onSelect={onSelect} drag={drag} over={over} setOver={setOver} onDropInto={onDropInto} />)}
    </>
  );
}

function BookmarkRow({ b, path, childCount, onOpenFolder, onEdit, draggable, dragging, over, onDragStart, onDragEnd, onDragOver, onDrop }: {
  b: Bookmark; path?: string; childCount: number; onOpenFolder: () => void; onEdit: () => void; draggable: boolean; dragging: boolean; over: boolean;
  onDragStart: () => void; onDragEnd: () => void; onDragOver: () => void; onDrop: () => void;
}) {
  const open = (newTab: boolean) => {
    if (!b.url) return;
    if (newTab) invoke('tabs:create', { url: b.url, background: true });
    else invoke('tabs:navigate', { input: b.url }).then(() => useApp.getState().setSurface('browser'));
  };
  const remove = async () => {
    if (b.kind === 'folder' && childCount > 0 && !(await useApp.getState().confirm({ title: `Delete “${b.title}”?`, body: `This folder and the ${childCount} item${childCount === 1 ? '' : 's'} inside it will be deleted.`, confirmLabel: 'Delete', danger: true }))) return;
    await invoke('bookmarks:remove', { bookmarkId: b.id });
  };
  const menu = useContextMenu(() =>
    b.kind === 'folder'
      ? [
          { id: 'open', label: 'Open folder', icon: 'folder-open', onSelect: onOpenFolder },
          { id: 'rename', label: 'Rename…', icon: 'pencil', onSelect: onEdit },
          { id: 's', label: '', separator: true },
          { id: 'rm', label: 'Delete', icon: 'trash-2', danger: true, onSelect: remove },
        ]
      : [
          { id: 'open', label: 'Open', icon: 'external-link', onSelect: () => open(false) },
          { id: 'tab', label: 'Open in new tab', icon: 'square-plus', onSelect: () => open(true) },
          { id: 'copy', label: 'Copy link', icon: 'link', onSelect: () => invoke('clipboard:write', { text: b.url ?? '' }) },
          { id: 'pin', label: 'Pin to Home', icon: 'pin', onSelect: () => invoke('pins:add', { scope: 'home', kind: 'web', target: b.url ?? '', title: b.title, icon: b.favicon }).then(() => useApp.getState().toast({ kind: 'success', title: 'Pinned to Home' })) },
          { id: 'edit', label: 'Edit…', icon: 'pencil', onSelect: onEdit },
          { id: 's', label: '', separator: true },
          { id: 'rm', label: 'Delete', icon: 'trash-2', danger: true, onSelect: remove },
        ],
  );
  return (
    <div
      className={`list-row ${dragging ? 'is-dragging' : ''} ${over && !dragging ? 'is-over' : ''}`}
      draggable={draggable}
      onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; onDragStart(); }}
      onDragEnd={onDragEnd}
      onDragOver={(e) => { e.preventDefault(); onDragOver(); }}
      onDrop={(e) => { e.preventDefault(); onDrop(); }}
      onContextMenu={menu.onContextMenu}
    >
      {b.kind === 'folder' ? <Icon name="folder" size={16} className="bm-folder-icon" /> : <Favicon src={b.favicon} url={b.url ?? undefined} size={16} />}
      <button className="list-row-main list-row-link" onClick={(e) => (b.kind === 'folder' ? onOpenFolder() : open(e.ctrlKey))} onAuxClick={(e) => e.button === 1 && open(true)}>
        <span className="list-row-title ellipsis">{b.title || (b.url ? displayUrl(b.url) : 'Untitled')}</span>
        <span className="list-row-sub ellipsis">{b.kind === 'folder' ? `${childCount} item${childCount === 1 ? '' : 's'}` : `${displayUrl(b.url ?? '')}${path ? ` · in ${path}` : ''}`}</span>
      </button>
      <div className="list-row-actions">
        <IconButton icon="pencil" label={b.kind === 'folder' ? 'Rename' : 'Edit'} size="sm" onClick={onEdit} />
        <IconButton icon="trash-2" label="Delete" size="sm" onClick={remove} />
      </div>
      {menu.element}
    </div>
  );
}

function EditBookmark({ target, parentId, folders, onClose }: { target: Bookmark | 'new-bookmark' | 'new-folder'; parentId: string | null; folders: Bookmark[]; onClose: () => void }) {
  const isNew = typeof target === 'string';
  const isFolder = target === 'new-folder' || (!isNew && target.kind === 'folder');
  const [title, setTitle] = useState(isNew ? '' : target.title);
  const [url, setUrl] = useState(isNew ? '' : target.url ?? '');
  const [parent, setParent] = useState<string | null>(isNew ? parentId : target.parentId);
  const normUrl = (u: string) => (/^[a-z][a-z0-9+.-]*:/i.test(u.trim()) ? u.trim() : `https://${u.trim()}`);
  const valid = isFolder ? !!title.trim() : !!url.trim();
  const save = async () => {
    try {
      if (isNew) {
        await invoke('bookmarks:add', { kind: isFolder ? 'folder' : 'bookmark', title: title.trim() || displayUrl(normUrl(url)), url: isFolder ? undefined : normUrl(url), parentId: parent });
      } else {
        await invoke('bookmarks:update', { bookmarkId: target.id, title: title.trim(), ...(isFolder ? {} : { url: normUrl(url) }) });
        if (parent !== target.parentId) await invoke('bookmarks:move', { bookmarkId: target.id, parentId: parent, index: 1e6 });
      }
      onClose();
    } catch (e) {
      useApp.getState().toast({ kind: 'error', title: 'Couldn’t save', body: (e as Error).message });
    }
  };
  const selfId = isNew ? null : target.id;
  return (
    <Dialog open onClose={onClose} title={isNew ? (isFolder ? 'New folder' : 'Add bookmark') : isFolder ? 'Rename folder' : 'Edit bookmark'} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!valid} onClick={save}>Save</Button></>}>
      <div className="form-stack" onKeyDown={(e) => e.key === 'Enter' && valid && save()}>
        <div>
          <label className="field-label" htmlFor="bm-title">Name</label>
          <TextField id="bm-title" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
        </div>
        {!isFolder && (
          <div>
            <label className="field-label" htmlFor="bm-url">Address</label>
            <TextField id="bm-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" />
          </div>
        )}
        <div>
          <span className="field-label">Folder</span>
          <Select value={parent ?? ROOT} onChange={(v) => setParent(v === ROOT ? null : v)} options={[{ value: ROOT, label: 'Bookmarks (top level)' }, ...folders.filter((f) => f.id !== selfId).map((f) => ({ value: f.id, label: f.title }))]} />
        </div>
      </div>
    </Dialog>
  );
}
