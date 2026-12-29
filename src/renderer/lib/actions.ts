// Single dispatcher for every named action, used by keyboard shortcuts (UI and web pages),
// the command palette, menus and buttons — so behaviour is identical everywhere.

import { invoke } from './api';
import { useApp, NEW_TAB_URL, isWebUrl } from '../stores/app';
import { usePlayer } from '../stores/player';
import { WORKSPACE_COLORS } from '@shared/defaults';
import type { Surface } from '@shared/types';

const nav = (s: Surface) => () => useApp.getState().setSurface(s);

async function openReader() {
  const app = useApp.getState();
  const tab = app.activeTab();
  if (!tab || !isWebUrl(tab.url)) return;
  if (app.reader[tab.id]) {
    const { [tab.id]: _, ...rest } = app.reader;
    useApp.setState({ reader: rest });
    return;
  }
  const doc = await invoke('tabs:reader', { tabId: tab.id });
  if (!doc) {
    app.toast({ kind: 'info', title: 'Reader view unavailable', body: 'JESTA couldn’t find an article on this page.' });
    return;
  }
  useApp.setState({ reader: { ...useApp.getState().reader, [tab.id]: doc }, surface: 'browser' });
}

export async function createWorkspaceInteractive() {
  const app = useApp.getState();
  const name = await app.prompt({ title: 'New workspace', label: 'Name', initial: '', confirmLabel: 'Create' });
  if (!name?.trim()) return;
  const color = WORKSPACE_COLORS[app.workspaces.length % WORKSPACE_COLORS.length];
  await invoke('workspaces:create', { name: name.trim(), color, icon: 'layers', activate: true });
  app.setSurface('browser');
}

const ACTIONS: Record<string, () => void | Promise<unknown>> = {
  'palette.open': () => {
    const s = useApp.getState();
    if (s.paletteOpen) s.closePalette();
    else s.openPalette();
  },
  'palette.openAlt': () => ACTIONS['palette.open'](),
  'tab.new': async () => {
    await invoke('tabs:create', {});
    useApp.setState({ surface: 'browser', addressFocusToken: Date.now() });
  },
  'tab.close': () => {
    const t = useApp.getState().activeTab();
    if (t) return invoke('tabs:close', { tabId: t.id });
  },
  'tab.reopen': () => invoke('tabs:reopenClosed').then(() => useApp.getState().setSurface('browser')),
  'tab.next': () => invoke('tabs:cycle', { delta: 1 }).then(() => useApp.getState().setSurface('browser')),
  'tab.prev': () => invoke('tabs:cycle', { delta: -1 }).then(() => useApp.getState().setSurface('browser')),
  'tab.nextAlt': () => ACTIONS['tab.next'](),
  'tab.prevAlt': () => ACTIONS['tab.prev'](),
  'tab.duplicate': () => {
    const t = useApp.getState().activeTab();
    if (t) return invoke('tabs:duplicate', { tabId: t.id });
  },
  'tab.pin': () => {
    const t = useApp.getState().activeTab();
    if (t) return invoke('tabs:pin', { tabId: t.id, pinned: !t.pinned });
  },
  'address.focus': () => useApp.setState({ surface: 'browser', addressFocusToken: Date.now() }),
  'address.focusAlt': () => ACTIONS['address.focus'](),
  'page.reload': () => invoke('tabs:command', { command: 'reload' }),
  'page.reloadF5': () => invoke('tabs:command', { command: 'reload' }),
  'page.hardReload': () => invoke('tabs:command', { command: 'hardReload' }),
  'page.back': () => invoke('tabs:command', { command: 'back' }),
  'page.forward': () => invoke('tabs:command', { command: 'forward' }),
  'page.stop': () => invoke('tabs:command', { command: 'stop' }),
  'page.find': () => {
    const t = useApp.getState().activeTab();
    if (t && isWebUrl(t.url)) useApp.setState({ surface: 'browser', findOpen: true, addressFocusToken: useApp.getState().addressFocusToken });
    window.dispatchEvent(new CustomEvent('jesta:focus-find'));
  },
  'page.zoomIn': () => invoke('tabs:command', { command: 'zoomIn' }),
  'page.zoomOut': () => invoke('tabs:command', { command: 'zoomOut' }),
  'page.zoomReset': () => invoke('tabs:command', { command: 'zoomReset' }),
  'page.fullscreen': () => invoke('tabs:command', { command: 'fullscreen' }),
  'page.print': () => invoke('tabs:command', { command: 'print' }),
  'page.devtools': () => invoke('tabs:command', { command: 'devtools' }),
  'page.reader': openReader,
  'bookmark.toggle': () => invoke('bookmarks:toggleCurrent', {}),
  'window.new': () => invoke('window:new', { private: false }),
  'window.private': () => invoke('window:new', { private: true }),
  'nav.home': nav('home'),
  'nav.library': nav('library'),
  'nav.games': nav('games'),
  'nav.movies': nav('movies'),
  'nav.media': nav('media'),
  'nav.downloads': nav('downloads'),
  'nav.history': nav('history'),
  'nav.bookmarks': nav('bookmarks'),
  'nav.settings': nav('settings'),
  'nav.workspaces': nav('workspaces'),
  'sidebar.toggle': () => {
    const s = useApp.getState();
    if (s.sidebarHidden) useApp.setState({ sidebarHidden: false });
    else s.setSetting('appearance.sidebar', s.settings['appearance.sidebar'] === 'compact' ? 'expanded' : 'compact');
  },
  'sidebar.hide': () => useApp.setState((s) => ({ sidebarHidden: !s.sidebarHidden })),
  'media.toggle': () => usePlayer.getState().toggle(),
  'media.next': () => usePlayer.getState().next(true),
  'media.prev': () => usePlayer.getState().previous(),
  'workspace.new': createWorkspaceInteractive,
  'theme.toggle': () => {
    const s = useApp.getState();
    const dark = document.documentElement.dataset.theme !== 'light';
    return s.setSetting('appearance.theme', dark ? 'light' : 'dark');
  },
  'library.rescan': () => invoke('library:rescan', {}).then(() => useApp.getState().toast({ kind: 'info', title: 'Rescanning library folders' })),
  'games.refresh': () => invoke('games:refresh').then((n) => useApp.getState().toast({ kind: 'success', title: `Found ${n} game${n === 1 ? '' : 's'}` })),
  'apps.refresh': () => invoke('apps:refresh').then((n) => useApp.getState().toast({ kind: 'success', title: `Found ${n} application${n === 1 ? '' : 's'}` })),
  'history.clear': async () => {
    const ok = await useApp.getState().confirm({ title: 'Clear all browsing history?', body: 'This removes every visited page from JESTA’s history. Bookmarks and downloads are kept.', confirmLabel: 'Clear history', danger: true });
    if (ok) await invoke('history:clear', {});
  },
  'downloads.folder': () => invoke('downloads:openFolder').catch((e) => useApp.getState().toast({ kind: 'error', title: 'Couldn’t open the downloads folder', body: (e as Error).message })),
};

for (let i = 1; i <= 9; i++) {
  ACTIONS[`tab.select${i}`] = () => invoke('tabs:selectIndex', { index: i - 1 }).then(() => useApp.getState().setSurface('browser'));
  ACTIONS[`workspace.select${i}`] = () => {
    const ws = useApp.getState().workspaces[i - 1];
    if (ws) return invoke('workspaces:activate', { workspaceId: ws.id });
  };
}

export function runAction(id: string): void {
  const fn = ACTIONS[id];
  if (!fn) return;
  Promise.resolve(fn()).catch((e) => useApp.getState().toast({ kind: 'error', title: 'Action failed', body: String(e?.message ?? e) }));
}

export function hasAction(id: string): boolean {
  return id in ACTIONS;
}

export { NEW_TAB_URL };
