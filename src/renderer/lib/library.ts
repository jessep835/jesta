import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke, on } from './api';
import { useApp } from '../stores/app';
import type { LibraryItem, LibraryQuery } from '@shared/types';
import type { MenuItem } from '../components/ui';
import { formatBytes } from '@shared/defaults';

const PAGE = 200;

/** Paged, cached library query for virtualised views. Pages load on demand as the visible range changes. */
export function usePagedLibrary(query: LibraryQuery) {
  const key = JSON.stringify(query);
  const [total, setTotal] = useState(0);
  const [version, setVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const pages = useRef(new Map<number, LibraryItem[]>());
  const inflight = useRef(new Set<number>());
  const gen = useRef(0);

  const loadPage = useCallback(
    (p: number) => {
      if (pages.current.has(p) || inflight.current.has(p)) return;
      inflight.current.add(p);
      const g = gen.current;
      invoke('library:query', { ...JSON.parse(key), offset: p * PAGE, limit: PAGE })
        .then((res) => {
          if (g !== gen.current) return;
          pages.current.set(p, res.items);
          setTotal(res.total);
          setVersion((v) => v + 1);
        })
        .finally(() => {
          inflight.current.delete(p);
          if (g === gen.current) setLoading(false);
        });
    },
    [key],
  );

  const reset = useCallback(() => {
    gen.current++;
    pages.current.clear();
    inflight.current.clear();
    setLoading(true);
    loadPage(0);
  }, [loadPage]);

  useEffect(() => {
    reset();
    let t: number | null = null;
    const off = on('library:changed', () => {
      if (t) clearTimeout(t);
      t = window.setTimeout(() => {
        // refresh loaded pages in place (keeps scroll position)
        const loaded = [...pages.current.keys()];
        gen.current++;
        pages.current.clear();
        loaded.forEach(loadPage);
        if (!loaded.length) loadPage(0);
      }, 400);
    });
    return () => {
      off();
      if (t) clearTimeout(t);
    };
  }, [reset, loadPage]);

  const get = useCallback((i: number): LibraryItem | undefined => pages.current.get(Math.floor(i / PAGE))?.[i % PAGE], [version]); // eslint-disable-line react-hooks/exhaustive-deps
  const onRange = useCallback(
    (start: number, end: number) => {
      for (let p = Math.floor(start / PAGE); p <= Math.floor(Math.max(start, end - 1) / PAGE); p++) loadPage(p);
    },
    [loadPage],
  );
  return { total, get, onRange, loading, version, reload: reset };
}

export function itemThumb(it: LibraryItem): string | null {
  if (it.kind === 'app' || it.kind === 'shortcut') return `jesta-media://icon/${it.id}`;
  if (it.kind === 'game') return `jesta-media://game/${it.id}/cover`;
  if (it.kind === 'file' && ['image', 'video', 'pdf', 'presentation', 'document'].includes(it.category ?? '')) return `jesta-media://thumb/${it.id}`;
  if (it.kind === 'file') return `jesta-media://icon/${it.id}`;
  return null;
}

export const CATEGORY_ICON: Record<string, string> = {
  document: 'file-text', pdf: 'file-text', image: 'file-image', video: 'file-video', audio: 'file-audio', archive: 'file-archive', code: 'file-code',
  spreadsheet: 'file-spreadsheet', presentation: 'presentation', executable: 'app-window', other: 'file',
};

export function itemIcon(it: LibraryItem): string {
  if (it.kind === 'folder') return 'folder';
  if (it.kind === 'app') return 'app-window';
  if (it.kind === 'game') return 'gamepad-2';
  if (it.kind === 'web') return 'globe';
  return CATEGORY_ICON[it.category ?? 'other'] ?? 'file';
}

export function itemKindLabel(it: LibraryItem): string {
  if (it.kind === 'app') return it.source === 'uwp' ? 'Store app' : 'Application';
  if (it.kind === 'game') return it.source === 'steam' ? 'Steam game' : 'Game';
  if (it.kind === 'folder') return 'Folder';
  if (it.kind === 'web') return 'Web shortcut';
  if (it.kind === 'shortcut') return 'Shortcut';
  return it.ext ? `${it.ext.toUpperCase()} file` : 'File';
}

export function itemMeta(it: LibraryItem): string {
  if (it.kind === 'file') return `${formatBytes(it.size)} · ${new Date(it.mtime).toLocaleDateString()}`;
  return itemKindLabel(it);
}

/** Context menu actions shared by library, games and search. */
export function itemMenu(it: LibraryItem, opts: { onDetails?: () => void; collectionId?: number } = {}): MenuItem[] {
  const app = useApp.getState();
  const wsId = app.tabs.workspaceId;
  const pinKind = it.kind === 'game' ? 'game' : it.kind === 'folder' ? 'folder' : it.kind === 'file' ? 'file' : 'app';
  return [
    { id: 'open', label: it.kind === 'game' ? 'Play' : 'Open', icon: it.kind === 'game' ? 'play' : 'external-link', onSelect: () => invoke('library:open', { itemId: it.id }) },
    ...(it.source !== 'uwp' && it.kind !== 'web' ? [{ id: 'reveal', label: 'Show in folder', icon: 'folder-open', onSelect: () => invoke('library:reveal', { itemId: it.id }) }] : []),
    ...(it.kind !== 'web' && it.source !== 'uwp' ? [{ id: 'copy', label: 'Copy path', icon: 'copy', onSelect: () => invoke('clipboard:write', { text: it.path }).then(() => app.toast({ kind: 'success', title: 'Path copied' })) }] : []),
    ...(opts.onDetails ? [{ id: 'details', label: 'Details', icon: 'info', onSelect: opts.onDetails }] : []),
    { id: 's1', label: '', separator: true },
    { id: 'fav', label: it.favorite ? 'Remove from favourites' : 'Add to favourites', icon: 'heart', onSelect: () => invoke('library:setFavorite', { itemId: it.id, favorite: !it.favorite }) },
    { id: 'pinhome', label: 'Pin to Home', icon: 'pin', onSelect: () => invoke('pins:add', { scope: 'home', kind: pinKind, target: String(it.id), title: it.name, icon: null }).then(() => app.toast({ kind: 'success', title: 'Pinned to Home' })) },
    ...(wsId && wsId !== 'private'
      ? [{ id: 'pinws', label: 'Pin to this workspace', icon: 'layers', onSelect: () => invoke('pins:add', { scope: wsId, kind: pinKind, target: String(it.id), title: it.name, icon: null }).then(() => app.toast({ kind: 'success', title: 'Pinned to workspace' })) }]
      : []),
    ...(opts.collectionId ? [{ id: 'uncollect', label: 'Remove from collection', icon: 'minus', onSelect: () => invoke('collections:removeItem', { collectionId: opts.collectionId!, itemId: it.id }) }] : []),
    { id: 's2', label: '', separator: true },
    { id: 'rename', label: 'Rename in JESTA…', icon: 'pencil', onSelect: async () => {
      const name = await app.prompt({ title: 'Rename', initial: it.name, confirmLabel: 'Rename' });
      if (name?.trim()) invoke('library:rename', { itemId: it.id, name: name.trim() });
    } },
    { id: 'remove', label: 'Remove from library', icon: 'trash-2', danger: true, onSelect: async () => {
      const ok = await app.confirm({ title: `Remove “${it.name}” from JESTA?`, body: 'It will no longer appear in your library or search. The original file is not deleted.', confirmLabel: 'Remove', danger: true });
      if (ok) invoke('library:remove', { itemId: it.id });
    } },
  ];
}
