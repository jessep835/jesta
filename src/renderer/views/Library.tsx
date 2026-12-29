import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../stores/app';
import { invoke } from '../lib/api';
import { useDebounced, useLive } from '../lib/hooks';
import { itemIcon, itemKindLabel, itemMenu, itemMeta, itemThumb, usePagedLibrary } from '../lib/library';
import { Icon } from '../components/Icon';
import { Button, EmptyState, IconButton, Menu, ProgressBar, Segmented, Select, Skeleton, TextField, Thumb, useContextMenu, type MenuItem } from '../components/ui';
import { VirtualGrid } from '../components/Virtual';
import { formatBytes, relativeTime } from '@shared/defaults';
import type { FileCategory, IndexProgress, ItemKind, LibraryItem, LibraryQuery } from '@shared/types';
import './library.css';

interface Category { id: string; label: string; icon: string; kinds?: ItemKind[]; categories?: FileCategory[]; favorites?: boolean; count?: (s: Stats) => number }
type Stats = NonNullable<Awaited<ReturnType<typeof loadStats>>>;
const loadStats = () => invoke('library:stats');

const CATEGORIES: Category[] = [
  { id: 'all', label: 'Everything', icon: 'library' },
  { id: 'apps', label: 'Applications', icon: 'app-window', kinds: ['app', 'shortcut'], count: (s) => s.apps },
  { id: 'games', label: 'Games', icon: 'gamepad-2', kinds: ['game'], count: (s) => s.games },
  { id: 'folders', label: 'Folders', icon: 'folder', kinds: ['folder'], count: (s) => s.folders },
  { id: 'documents', label: 'Documents', icon: 'file-text', kinds: ['file'], categories: ['document', 'spreadsheet', 'presentation'], count: (s) => (s.byCategory.document ?? 0) + (s.byCategory.spreadsheet ?? 0) + (s.byCategory.presentation ?? 0) },
  { id: 'pdf', label: 'PDFs', icon: 'book-open', kinds: ['file'], categories: ['pdf'], count: (s) => s.byCategory.pdf ?? 0 },
  { id: 'images', label: 'Images', icon: 'image', kinds: ['file'], categories: ['image'], count: (s) => s.byCategory.image ?? 0 },
  { id: 'videos', label: 'Videos', icon: 'film', kinds: ['file'], categories: ['video'], count: (s) => s.byCategory.video ?? 0 },
  { id: 'audio', label: 'Audio', icon: 'headphones', kinds: ['file'], categories: ['audio'], count: (s) => s.byCategory.audio ?? 0 },
  { id: 'code', label: 'Code', icon: 'code', kinds: ['file'], categories: ['code'], count: (s) => s.byCategory.code ?? 0 },
  { id: 'archives', label: 'Archives', icon: 'archive', kinds: ['file'], categories: ['archive'], count: (s) => s.byCategory.archive ?? 0 },
  { id: 'web', label: 'Web shortcuts', icon: 'globe', kinds: ['web'] },
  { id: 'favorites', label: 'Favourites', icon: 'heart', favorites: true },
];

const SORTS = [
  { value: 'name', label: 'Name' },
  { value: 'recent', label: 'Recently opened' },
  { value: 'frequent', label: 'Most used' },
  { value: 'modified', label: 'Date modified' },
  { value: 'size', label: 'Size' },
  { value: 'added', label: 'Date added' },
] as const;

export default function Library() {
  const layout = useApp((s) => s.settings['library.layout']);
  const setSetting = useApp((s) => s.setSetting);
  const [cat, setCat] = useState('all');
  const [collectionId, setCollectionId] = useState<number | null>(null);
  const [text, setText] = useState('');
  const [sort, setSort] = useState<LibraryQuery['sort']>('name');
  const [selected, setSelected] = useState<LibraryItem | null>(null);
  const q = useDebounced(text, 120);
  const { data: stats } = useLive(loadStats, ['library:changed', 'media:changed']);
  const { data: roots = [] } = useLive(() => invoke('library:roots'), ['library:changed', 'library:progress']);
  const { data: collections = [], reload: reloadCollections } = useLive(() => invoke('collections:list', { scope: 'library' }), ['library:changed']);
  const progress = useIndexProgress();

  const category = CATEGORIES.find((c) => c.id === cat) ?? CATEGORIES[0];
  const query: LibraryQuery = useMemo(
    () => ({ kinds: category.kinds, categories: category.categories, favoritesOnly: category.favorites, text: q || undefined, sort: q && sort === 'name' ? undefined : sort, collectionId: collectionId ?? undefined }),
    [category, q, sort, collectionId],
  );
  const lib = usePagedLibrary(query);
  const fileRoots = roots.filter((r) => r.kind === 'files');

  const [addMenu, setAddMenu] = useState<HTMLElement | null>(null);
  const addItems: MenuItem[] = [
    { id: 'folder', label: 'Index a folder…', icon: 'folder-plus', onSelect: async () => {
      const p = await invoke('dialog:pickFolder', { title: 'Choose a folder for JESTA to index' });
      if (p) await invoke('library:addRoot', { path: p, kind: 'files' });
    } },
    { id: 's', label: '', separator: true },
    { id: 'app', label: 'Add application…', icon: 'app-window', onSelect: async () => {
      const p = await invoke('dialog:pickFile', { title: 'Choose an application', filters: [{ name: 'Applications', extensions: ['exe', 'lnk', 'bat', 'cmd'] }] });
      if (p) await invoke('library:addCustom', { kind: 'app', path: p });
    } },
    { id: 'file', label: 'Add file…', icon: 'file', onSelect: async () => {
      const p = await invoke('dialog:pickFile', { title: 'Choose a file' });
      if (p) await invoke('library:addCustom', { kind: 'file', path: p });
    } },
    { id: 'pfolder', label: 'Add single folder shortcut…', icon: 'folder', onSelect: async () => {
      const p = await invoke('dialog:pickFolder', { title: 'Choose a folder' });
      if (p) await invoke('library:addCustom', { kind: 'folder', path: p });
    } },
    { id: 'web', label: 'Add web shortcut…', icon: 'globe', onSelect: async () => {
      const url = await useApp.getState().prompt({ title: 'Add web shortcut', label: 'https://…', confirmLabel: 'Add' });
      if (url?.trim()) await invoke('library:addCustom', { kind: 'web', path: /^https?:/i.test(url.trim()) ? url.trim() : `https://${url.trim()}` }).catch((e) => useApp.getState().toast({ kind: 'error', title: 'Couldn’t add shortcut', body: e.message }));
    } },
  ];

  const isList = layout === 'list';
  const header = (
    <div className="lib-header">
      <div className="surface-header" style={{ marginBottom: 16 }}>
        <div>
          <h1 className="surface-title">{collectionId ? collections.find((c) => c.id === collectionId)?.name : category.label}</h1>
          <p className="surface-subtitle tnum">
            {lib.loading && !lib.total ? 'Loading…' : `${lib.total.toLocaleString()} item${lib.total === 1 ? '' : 's'}`}
            {stats && cat === 'all' && !collectionId && ` · ${stats.apps} apps · ${stats.games} games · ${stats.files.toLocaleString()} files`}
          </p>
        </div>
        <div className="surface-actions">
          <Button variant="primary" icon="plus" iconRight="chevron-down" onClick={(e) => setAddMenu(e.currentTarget)}>
            Add
          </Button>
        </div>
      </div>
      <div className="lib-controls">
        <TextField icon="search" placeholder={`Search ${collectionId ? 'collection' : category.label.toLowerCase()}`} value={text} onChange={(e) => setText(e.target.value)} className="lib-search" />
        <Select value={sort ?? 'name'} onChange={(v) => setSort(v)} options={SORTS as unknown as { value: NonNullable<LibraryQuery['sort']>; label: string }[]} width={170} />
        <Segmented value={layout} onChange={(v) => setSetting('library.layout', v)} options={[{ value: 'grid', icon: 'layout-grid', tip: 'Grid' }, { value: 'list', icon: 'list', tip: 'List' }]} />
      </div>
      {progress.phase !== 'idle' && <ScanBanner progress={progress} />}
      {isList && lib.total > 0 && (
        <div className="lib-list-head">
          <span>Name</span>
          <span>Kind</span>
          <span>Size</span>
          <span>Modified</span>
        </div>
      )}
    </div>
  );

  return (
    <div className="lib">
      <nav className="lib-rail" aria-label="Library categories">
        {CATEGORIES.map((c) => {
          const n = stats && c.count ? c.count(stats) : undefined;
          return (
            <button key={c.id} className={`lib-rail-item ${cat === c.id && !collectionId ? 'is-active' : ''}`} onClick={() => {
              setCat(c.id);
              setCollectionId(null);
              setSelected(null);
            }}>
              <Icon name={c.icon} size={15} />
              <span className="ellipsis">{c.label}</span>
              {n !== undefined && n > 0 && <span className="lib-rail-count tnum">{n.toLocaleString()}</span>}
            </button>
          );
        })}
        <div className="lib-rail-section">
          <span>Collections</span>
          <IconButton icon="plus" label="New collection" size="xs" onClick={async () => {
            const name = await useApp.getState().prompt({ title: 'New collection', confirmLabel: 'Create' });
            if (name?.trim()) {
              const c = await invoke('collections:create', { name: name.trim(), scope: 'library' });
              reloadCollections();
              setCollectionId(c.id);
            }
          }} />
        </div>
        {collections.map((c) => (
          <CollectionItem key={c.id} c={c} active={collectionId === c.id} onSelect={() => setCollectionId(c.id)} onDeleted={() => {
            if (collectionId === c.id) setCollectionId(null);
            reloadCollections();
          }} />
        ))}
        {!collections.length && <p className="lib-rail-note">Group anything — apps, files, folders — into collections.</p>}
        <div className="lib-rail-section">
          <span>Indexed folders</span>
          <IconButton icon="settings-2" label="Manage indexed folders" size="xs" onClick={() => useApp.getState().openSettings('library')} />
        </div>
        {fileRoots.map((r) => (
          <div key={r.id} className="lib-root" data-tip={r.path}>
            <Icon name={r.exists ? 'folder' : 'triangle-alert'} size={13} />
            <span className="ellipsis">{r.path.split(/[\\/]/).pop()}</span>
            <span className="lib-rail-count tnum">{r.itemCount.toLocaleString()}</span>
          </div>
        ))}
        {!fileRoots.length && <p className="lib-rail-note">No folders indexed yet.</p>}
      </nav>

      <div className="lib-main">
        {lib.total === 0 && !lib.loading ? (
          <div className="surface-scroll">
            <div className="lib-pad">{header}</div>
            <LibraryEmpty category={category} hasRoots={fileRoots.length > 0} searching={!!q} collection={!!collectionId} />
          </div>
        ) : (
          <VirtualGrid
            key={`${layout}-${JSON.stringify(query)}`}
            className="lib-scroll"
            count={lib.total}
            rowHeight={isList ? 40 : 196}
            minColumnWidth={isList ? 0 : 150}
            gap={isList ? 0 : 14}
            padding={32}
            header={header}
            onRange={lib.onRange}
            renderItem={(i, style) => {
              const it = lib.get(i);
              return (
                <div key={i} style={style}>
                  {it ? isList ? <ItemRow it={it} selected={selected?.id === it.id} onSelect={setSelected} collectionId={collectionId ?? undefined} /> : <ItemCard it={it} selected={selected?.id === it.id} onSelect={setSelected} collectionId={collectionId ?? undefined} /> : isList ? <div className="lib-row"><Skeleton w="40%" /></div> : <div className="lib-card"><div className="lib-card-thumb"><Skeleton h="100%" r={10} /></div><Skeleton w="70%" /></div>}
                </div>
              );
            }}
          />
        )}
      </div>
      {selected && <DetailsPanel item={selected} onClose={() => setSelected(null)} collections={collections} />}
      <Menu anchor={addMenu} open={!!addMenu} onClose={() => setAddMenu(null)} items={addItems} placement="bottom-end" width={240} />
    </div>
  );
}

function CollectionItem({ c, active, onSelect, onDeleted }: { c: { id: number; name: string; count: number }; active: boolean; onSelect: () => void; onDeleted: () => void }) {
  const menu = useContextMenu(() => [
    { id: 'rename', label: 'Rename…', icon: 'pencil', onSelect: async () => {
      const n = await useApp.getState().prompt({ title: 'Rename collection', initial: c.name, confirmLabel: 'Save' });
      if (n?.trim()) invoke('collections:rename', { collectionId: c.id, name: n.trim() }).then(onDeleted);
    } },
    { id: 'delete', label: 'Delete collection', icon: 'trash-2', danger: true, onSelect: async () => {
      if (await useApp.getState().confirm({ title: `Delete “${c.name}”?`, body: 'Items stay in your library; only the collection is removed.', confirmLabel: 'Delete', danger: true })) invoke('collections:delete', { collectionId: c.id }).then(onDeleted);
    } },
  ]);
  return (
    <>
      <button className={`lib-rail-item ${active ? 'is-active' : ''}`} onClick={onSelect} onContextMenu={menu.onContextMenu}>
        <Icon name="tag" size={15} />
        <span className="ellipsis">{c.name}</span>
        <span className="lib-rail-count tnum">{c.count}</span>
      </button>
      {menu.element}
    </>
  );
}

function useIndexProgress(): IndexProgress {
  const [p, setP] = useState<IndexProgress>({ rootId: null, phase: 'idle', scanned: 0, added: 0, currentPath: '' });
  useEffect(() => {
    invoke('library:progress').then(setP).catch(() => undefined);
    return window.jesta.on('library:progress', setP);
  }, []);
  return p;
}

export function ScanBanner({ progress }: { progress: IndexProgress }) {
  const paused = progress.phase === 'paused';
  return (
    <div className="scan-banner">
      <div className="scan-banner-row">
        <Icon name={paused ? 'pause' : 'folder-search'} size={15} />
        <span className="scan-banner-text">
          <strong>{paused ? 'Indexing paused' : progress.phase === 'metadata' ? 'Reading music metadata' : 'Indexing'}</strong>
          <span className="tnum"> · {progress.scanned.toLocaleString()} scanned · {progress.added.toLocaleString()} new</span>
          {progress.currentPath && <span className="scan-banner-path ellipsis"> {progress.currentPath}</span>}
        </span>
        <Button size="sm" variant="ghost" icon={paused ? 'play' : 'pause'} onClick={() => invoke('library:pauseScan', { paused: !paused })}>
          {paused ? 'Resume' : 'Pause'}
        </Button>
      </div>
      <ProgressBar indeterminate={!paused} value={paused ? 0.5 : undefined} />
    </div>
  );
}

function LibraryEmpty({ category, hasRoots, searching, collection }: { category: Category; hasRoots: boolean; searching: boolean; collection: boolean }) {
  if (searching) return <EmptyState icon="search" title="No matches" body="Try a different search, or check that the folder is indexed." />;
  if (collection) return <EmptyState icon="tag" title="This collection is empty" body="Right-click anything in your library and choose Details → Add to collection." />;
  if (category.id === 'games') return <EmptyState icon="gamepad-2" title="No games yet" body="Steam games are detected automatically. You can also add other games from the Games section."><Button variant="primary" onClick={() => useApp.getState().setSurface('games')}>Open Games</Button></EmptyState>;
  if (category.id === 'apps') return <EmptyState icon="app-window" title="No applications found" body="JESTA reads your Start Menu to find installed applications."><Button variant="primary" icon="refresh-cw" onClick={() => invoke('apps:refresh')}>Scan for applications</Button></EmptyState>;
  if (!hasRoots && category.kinds?.includes('file'))
    return (
      <EmptyState icon="folder-plus" title="Choose folders to index" body="JESTA only indexes folders you pick. Add Documents, Pictures, or a project folder to make their contents searchable.">
        <Button variant="primary" icon="folder-plus" onClick={async () => {
          const p = await invoke('dialog:pickFolder', { title: 'Choose a folder for JESTA to index' });
          if (p) await invoke('library:addRoot', { path: p, kind: 'files' });
        }}>Add a folder</Button>
      </EmptyState>
    );
  return <EmptyState icon={category.icon} title={`No ${category.label.toLowerCase()} yet`} body="Items appear here as JESTA indexes your folders." />;
}

const ItemCard = memo(function ItemCard({ it, selected, onSelect, collectionId }: { it: LibraryItem; selected: boolean; onSelect: (it: LibraryItem) => void; collectionId?: number }) {
  const menu = useContextMenu(() => itemMenu(it, { onDetails: () => onSelect(it), collectionId }));
  const thumb = itemThumb(it);
  const isApp = it.kind === 'app' || it.kind === 'shortcut' || (it.kind === 'file' && !['image', 'video', 'pdf', 'presentation', 'document'].includes(it.category ?? ''));
  return (
    <button className={`lib-card ${selected ? 'is-selected' : ''}`} onClick={() => onSelect(it)} onDoubleClick={() => invoke('library:open', { itemId: it.id })} onContextMenu={menu.onContextMenu} onKeyDown={(e) => e.key === 'Enter' && invoke('library:open', { itemId: it.id })}>
      <span className={`lib-card-thumb is-${it.kind} ${isApp ? 'is-iconic' : ''}`}>
        {it.kind === 'folder' ? <Icon name="folder" size={40} strokeWidth={1.25} /> : <Thumb src={thumb} alt={it.name} fallbackIcon={itemIcon(it)} letter={it.kind === 'game'} fit={isApp ? 'contain' : 'cover'} />}
        {it.kind === 'file' && it.ext && <span className="lib-ext">{it.ext}</span>}
        {it.favorite && <Icon name="heart" size={12} className="lib-fav" />}
      </span>
      <span className="lib-card-name ellipsis">{it.name}</span>
      <span className="lib-card-meta ellipsis tnum">{itemMeta(it)}</span>
      {menu.element}
    </button>
  );
});

const ItemRow = memo(function ItemRow({ it, selected, onSelect, collectionId }: { it: LibraryItem; selected: boolean; onSelect: (it: LibraryItem) => void; collectionId?: number }) {
  const menu = useContextMenu(() => itemMenu(it, { onDetails: () => onSelect(it), collectionId }));
  const isApp = it.kind === 'app' || it.kind === 'shortcut';
  return (
    <button className={`lib-row ${selected ? 'is-selected' : ''}`} onClick={() => onSelect(it)} onDoubleClick={() => invoke('library:open', { itemId: it.id })} onContextMenu={menu.onContextMenu}>
      <span className="lib-row-name">
        <span className="lib-row-icon">{it.kind === 'folder' ? <Icon name="folder" size={16} className="lib-folder-icon" /> : <Thumb src={it.kind === 'file' && it.category !== 'image' ? `jesta-media://icon/${it.id}` : itemThumb(it)} alt={it.name} fallbackIcon={itemIcon(it)} letter={it.kind === 'game'} fit={isApp || it.kind === 'file' ? 'contain' : 'cover'} />}</span>
        <span className="ellipsis">{it.name}</span>
        {it.favorite && <Icon name="heart" size={11} className="lib-fav-inline" />}
      </span>
      <span className="lib-row-cell ellipsis">{itemKindLabel(it)}</span>
      <span className="lib-row-cell tnum">{it.kind === 'file' ? formatBytes(it.size) : '—'}</span>
      <span className="lib-row-cell tnum">{it.mtime ? new Date(it.mtime).toLocaleDateString() : '—'}</span>
      {menu.element}
    </button>
  );
});

function DetailsPanel({ item, onClose, collections }: { item: LibraryItem; onClose: () => void; collections: { id: number; name: string }[] }) {
  const [it, setIt] = useState(item);
  useEffect(() => {
    setIt(item);
    invoke('library:get', { itemId: item.id }).then((x) => x && setIt(x));
  }, [item]);
  const [collMenu, setCollMenu] = useState<HTMLElement | null>(null);
  const ref = useRef<HTMLElement>(null);
  const thumb = itemThumb(it);
  const isApp = it.kind === 'app' || it.kind === 'shortcut';
  const rows: [string, string][] = [
    ['Kind', itemKindLabel(it)],
    ...(it.kind === 'file' ? [['Size', formatBytes(it.size)] as [string, string]] : []),
    ...(it.mtime ? [['Modified', new Date(it.mtime).toLocaleString()] as [string, string]] : []),
    ['Opened', it.lastUsed ? `${relativeTime(it.lastUsed)} · ${it.launchCount}×` : 'Never from JESTA'],
    ['Added', new Date(it.addedAt).toLocaleDateString()],
    ['Source', it.source === 'index' ? 'Indexed folder' : it.source === 'startmenu' ? 'Start Menu' : it.source === 'uwp' ? 'Microsoft Store' : it.source === 'steam' ? 'Steam' : 'Added manually'],
  ];
  return (
    <aside className="lib-details" ref={ref} aria-label="Item details">
      <div className="lib-details-head">
        <span className="lib-details-label">Details</span>
        <IconButton icon="x" label="Close details" size="sm" onClick={onClose} />
      </div>
      <div className={`lib-details-thumb ${isApp ? 'is-iconic' : ''}`}>
        {it.kind === 'folder' ? <Icon name="folder" size={56} strokeWidth={1.1} /> : <Thumb src={thumb} alt={it.name} fallbackIcon={itemIcon(it)} letter={it.kind === 'game'} fit={isApp ? 'contain' : 'cover'} />}
      </div>
      <h2 className="lib-details-name">{it.name}</h2>
      {it.source !== 'uwp' && <p className="lib-details-path">{it.path}</p>}
      <div className="lib-details-actions">
        <Button variant="primary" icon={it.kind === 'game' ? 'play' : 'external-link'} onClick={() => invoke('library:open', { itemId: it.id })}>
          {it.kind === 'game' ? 'Play' : 'Open'}
        </Button>
        {it.source !== 'uwp' && it.kind !== 'web' && <IconButton icon="folder-open" label="Show in folder" onClick={() => invoke('library:reveal', { itemId: it.id })} />}
        <IconButton icon="heart" label={it.favorite ? 'Remove from favourites' : 'Add to favourites'} active={it.favorite} onClick={() => invoke('library:setFavorite', { itemId: it.id, favorite: !it.favorite }).then(() => setIt({ ...it, favorite: !it.favorite }))} />
        <IconButton icon="tag" label="Add to collection" onClick={(e) => setCollMenu(e.currentTarget)} />
        <IconButton icon="pin" label="Pin to Home" onClick={() => invoke('pins:add', { scope: 'home', kind: it.kind === 'game' ? 'game' : it.kind === 'folder' ? 'folder' : it.kind === 'file' ? 'file' : 'app', target: String(it.id), title: it.name, icon: null }).then(() => useApp.getState().toast({ kind: 'success', title: 'Pinned to Home' }))} />
      </div>
      <dl className="lib-details-meta">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd className="tnum">{v}</dd>
          </div>
        ))}
      </dl>
      <Menu anchor={collMenu} open={!!collMenu} onClose={() => setCollMenu(null)} items={collections.length ? collections.map((c) => ({ id: String(c.id), label: c.name, icon: 'tag', onSelect: () => invoke('collections:addItem', { collectionId: c.id, itemId: it.id }).then(() => useApp.getState().toast({ kind: 'success', title: `Added to ${c.name}` })) })) : [{ id: 'none', label: 'Create a collection first', disabled: true }]} />
    </aside>
  );
}
