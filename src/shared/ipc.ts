// The complete, typed IPC contract between the renderer and the main process.
// `requests` maps each invoke channel to its runtime-validated request schema;
// `Responses` gives each channel's resolved type. The preload layer exposes
// exactly these channels and nothing else.

import { id, rowId, v, type Infer } from './validate';
import type {
  AppInfo, Album, Artist, Bookmark, Collection, Download, ExtensionInfo, HistoryEntry, IndexProgress, IndexRoot,
  LibraryItem, LibraryPage, LibraryStats, Pin, PlaybackState, Playlist, SearchResponse, Settings, SitePermission,
  Track, Workspace, WindowTabsState, FindResult, PermissionPrompt, ToastMessage, Surface, UpdateStatus, GameState, SearchResult,
  Movie, MoviePlayback, MovieProgress,
} from './types';

const url = () => v.string({ max: 32768 });
const text = (max = 512) => v.string({ max });
const movieId = () => v.string({ max: 20, pattern: /^Q\d+$/ });
const path = () => v.string({ min: 1, max: 4096 });
const rect = v.object({ x: v.number(), y: v.number(), width: v.number({ min: 0 }), height: v.number({ min: 0 }) });
const itemKinds = v.enum(['app', 'game', 'file', 'folder', 'shortcut', 'web'] as const);
const categories = v.enum(['document', 'pdf', 'image', 'video', 'audio', 'archive', 'code', 'spreadsheet', 'presentation', 'executable', 'other'] as const);
const pinKind = v.enum(['web', 'app', 'game', 'file', 'folder', 'media', 'workspace'] as const);

export const requests = {
  // app & window
  'app:info': v.void(),
  'app:ready': v.void(),
  'updates:status': v.void(),
  'updates:check': v.void(),
  'updates:install': v.void(),
  'window:new': v.object({ private: v.boolean() }),
  'window:setThemeColors': v.object({ background: text(32), symbol: text(32) }),
  'window:close': v.void(),
  'shell:openExternalSafe': v.object({ url: url() }),
  'dialog:pickFolder': v.object({ title: v.optional(text()) }),
  'dialog:pickFile': v.object({ title: v.optional(text()), filters: v.optional(v.array(v.object({ name: text(), extensions: v.array(text(16), { max: 32 }) }), { max: 8 })) }),
  'clipboard:write': v.object({ text: v.string({ max: 65536 }) }),

  // settings
  'settings:getAll': v.void(),
  'settings:set': v.object({ key: text(64), value: v.json() }),
  'settings:reset': v.object({ key: v.optional(text(64)) }),

  // tabs
  'tabs:state': v.void(),
  'tabs:create': v.object({ url: v.optional(url()), background: v.optional(v.boolean()), index: v.optional(v.number({ int: true, min: 0 })), groupId: v.optional(v.nullable(id())) }),
  'tabs:close': v.object({ tabId: id() }),
  'tabs:closeOthers': v.object({ tabId: id() }),
  'tabs:closeToRight': v.object({ tabId: id() }),
  'tabs:activate': v.object({ tabId: id() }),
  'tabs:navigate': v.object({ tabId: v.optional(id()), input: url(), newTab: v.optional(v.boolean()) }),
  'tabs:command': v.object({ tabId: v.optional(id()), command: v.enum(['back', 'forward', 'reload', 'hardReload', 'stop', 'zoomIn', 'zoomOut', 'zoomReset', 'toggleMute', 'print', 'devtools', 'viewSource', 'fullscreen', 'savePage'] as const) }),
  'tabs:move': v.object({ tabId: id(), index: v.number({ int: true, min: 0 }) }),
  'tabs:pin': v.object({ tabId: id(), pinned: v.boolean() }),
  'tabs:duplicate': v.object({ tabId: id() }),
  'tabs:reopenClosed': v.void(),
  'tabs:cycle': v.object({ delta: v.number({ int: true, min: -1, max: 1 }) }),
  'tabs:selectIndex': v.object({ index: v.number({ int: true, min: 0, max: 8 }) }),
  'tabs:setBounds': v.object({ bounds: rect }),
  'tabs:setVisible': v.object({ visible: v.boolean() }),
  'tabs:captureActive': v.void(),
  'tabs:find': v.object({ text: text(512), forward: v.optional(v.boolean()), findNext: v.optional(v.boolean()) }),
  'tabs:stopFind': v.void(),
  'tabs:reader': v.object({ tabId: v.optional(id()) }),
  'tabs:moveToGroup': v.object({ tabId: id(), groupId: v.nullable(id()) }),
  'tabs:moveToWorkspace': v.object({ tabId: id(), workspaceId: id() }),
  'tabs:siteInfo': v.object({ tabId: v.optional(id()) }),

  // tab groups
  'groups:create': v.object({ tabIds: v.array(id(), { max: 200 }), name: v.optional(text(64)), color: v.optional(text(32)) }),
  'groups:update': v.object({ groupId: id(), name: v.optional(text(64)), color: v.optional(text(32)), collapsed: v.optional(v.boolean()) }),
  'groups:ungroup': v.object({ groupId: id() }),
  'groups:close': v.object({ groupId: id() }),

  // workspaces
  'workspaces:list': v.void(),
  'workspaces:create': v.object({ name: text(64), color: text(32), icon: v.optional(text(32)), activate: v.optional(v.boolean()) }),
  'workspaces:update': v.object({ workspaceId: id(), name: v.optional(text(64)), color: v.optional(text(32)), icon: v.optional(text(32)), home: v.optional(v.nullable(v.object({ showPinned: v.boolean(), showContinue: v.boolean(), showGames: v.boolean() }))) }),
  'workspaces:duplicate': v.object({ workspaceId: id() }),
  'workspaces:delete': v.object({ workspaceId: id() }),
  'workspaces:activate': v.object({ workspaceId: id() }),
  'workspaces:reorder': v.object({ ids: v.array(id(), { max: 200 }) }),

  // pins
  'pins:list': v.object({ scope: text(64) }),
  'pins:setAutostart': v.object({ pinId: v.string({ min: 1, max: 64 }), on: v.boolean() }),
  'pins:add': v.object({ scope: text(64), kind: pinKind, target: v.string({ max: 32768 }), title: text(256), icon: v.optional(v.nullable(v.string({ max: 200000 }))) }),
  'pins:remove': v.object({ pinId: id() }),
  'pins:reorder': v.object({ scope: text(64), ids: v.array(id(), { max: 500 }) }),
  'pins:rename': v.object({ pinId: id(), title: text(256) }),

  // bookmarks
  'bookmarks:list': v.void(),
  'bookmarks:add': v.object({ url: v.optional(url()), title: text(512), parentId: v.optional(v.nullable(id())), kind: v.optional(v.enum(['folder', 'bookmark'] as const)), favicon: v.optional(v.nullable(v.string({ max: 200000 }))) }),
  'bookmarks:update': v.object({ bookmarkId: id(), title: v.optional(text(512)), url: v.optional(url()), favorite: v.optional(v.boolean()) }),
  'bookmarks:move': v.object({ bookmarkId: id(), parentId: v.nullable(id()), index: v.number({ int: true, min: 0 }) }),
  'bookmarks:remove': v.object({ bookmarkId: id() }),
  'bookmarks:toggleCurrent': v.object({ tabId: v.optional(id()) }),
  'bookmarks:import': v.void(),
  'import:sources': v.void(),
  'passwords:status': v.void(),
  'passwords:list': v.void(),
  'passwords:reveal': v.object({ id: v.string({ min: 1, max: 64 }) }),
  'passwords:update': v.object({ id: v.string({ min: 1, max: 64 }), username: v.optional(v.string({ max: 300 })), password: v.optional(v.string({ min: 1, max: 1000 })) }),
  'passwords:remove': v.object({ id: v.string({ min: 1, max: 64 }) }),
  'passwords:respond': v.object({ tabId: v.string({ min: 1, max: 64 }), action: v.enum(['save', 'never', 'dismiss'] as const) }),
  'passwords:importCsv': v.void(),
  'passwords:never': v.void(),
  'passwords:allowSaving': v.object({ origin: v.string({ min: 1, max: 300 }) }),
  'import:run': v.object({ sourceId: v.string({ min: 1, max: 300 }), bookmarks: v.boolean(), history: v.boolean() }),
  'bookmarks:export': v.void(),

  // history
  'history:query': v.object({ text: v.optional(text()), before: v.optional(v.number()), limit: v.optional(v.number({ int: true, min: 1, max: 1000 })) }),
  'history:remove': v.object({ ids: v.array(v.number({ int: true }), { max: 5000 }) }),
  'history:clear': v.object({ sinceMs: v.optional(v.number({ min: 0 })) }),

  // downloads
  'downloads:list': v.void(),
  'downloads:action': v.object({ downloadId: id(), action: v.enum(['open', 'show', 'cancel', 'pause', 'resume', 'retry', 'remove'] as const) }),
  'downloads:clear': v.void(),
  'downloads:openFolder': v.void(),

  // search
  'search:query': v.object({ text: text(512), scope: v.optional(v.enum(['all', 'apps', 'games', 'files', 'web', 'media'] as const)), limit: v.optional(v.number({ int: true, min: 1, max: 100 })) }),
  'search:execute': v.object({ resultId: text(256), action: v.json(4), query: text(512), modifier: v.optional(v.enum(['none', 'newTab', 'reveal', 'copyPath'] as const)) }),
  'search:recent': v.void(),
  'search:suggest': v.object({ text: text(512) }),
  'search:webSuggest': v.object({ text: text(512) }),
  'adblock:setAllowed': v.object({ site: v.string({ min: 1, max: 253 }), allowed: v.boolean() }),
  'adblock:status': v.void(),
  'drm:status': v.void(),
  'games:playtime': v.void(),
  'movies:catalog': v.void(),
  'movies:state': v.void(),
  'movies:playback': v.object({ movieId: movieId() }),
  'movies:subtitle': v.object({ movieId: movieId(), source: v.string({ max: 120, pattern: /^[A-Za-z0-9._-]+$/ }), name: v.string({ max: 300 }) }),
  'movies:setProgress': v.object({ movieId: movieId(), part: v.number({ min: 0, max: 50, int: true }), position: v.number({ min: 0, max: 86_400 }), total: v.number({ min: 0, max: 86_400 }), elapsed: v.number({ min: 0, max: 86_400 }) }),
  'movies:setListed': v.object({ movieId: movieId(), listed: v.boolean() }),
  'movies:forget': v.object({ movieId: v.optional(movieId()) }),
  'search:pages': v.object({ text: text(512) }),
  'smart:status': v.void(),
  'smart:forget': v.void(),
  'adblock:refresh': v.void(),
  'tabs:allowHttp': v.object({ tabId: v.string({ max: 64 }) }),

  // library
  'library:query': v.object({ kinds: v.optional(v.array(itemKinds, { max: 6 })), categories: v.optional(v.array(categories, { max: 12 })), text: v.optional(text()), sort: v.optional(v.enum(['name', 'recent', 'modified', 'size', 'frequent', 'added'] as const)), collectionId: v.optional(rowId()), favoritesOnly: v.optional(v.boolean()), offset: v.optional(v.number({ int: true, min: 0 })), limit: v.optional(v.number({ int: true, min: 1, max: 500 })) }),
  'library:stats': v.void(),
  'library:get': v.object({ itemId: rowId() }),
  'library:open': v.object({ itemId: rowId() }),
  'library:reveal': v.object({ itemId: rowId() }),
  'library:setFavorite': v.object({ itemId: rowId(), favorite: v.boolean() }),
  'library:setHidden': v.object({ itemId: rowId(), hidden: v.boolean() }),
  'library:addCustom': v.object({ kind: v.enum(['app', 'file', 'folder', 'shortcut', 'web'] as const), name: v.optional(text(256)), path: v.string({ min: 1, max: 32768 }), args: v.optional(text(2048)) }),
  'library:remove': v.object({ itemId: rowId() }),
  'library:rename': v.object({ itemId: rowId(), name: text(256) }),
  'library:roots': v.void(),
  'library:addRoot': v.object({ path: path(), kind: v.enum(['files', 'media'] as const) }),
  'library:removeRoot': v.object({ rootId: rowId() }),
  'library:setRootEnabled': v.object({ rootId: rowId(), enabled: v.boolean() }),
  'library:rescan': v.object({ rootId: v.optional(rowId()) }),
  'library:pauseScan': v.object({ paused: v.boolean() }),
  'library:progress': v.void(),
  'library:icon': v.object({ itemId: rowId() }),
  'collections:list': v.object({ scope: v.enum(['library', 'games'] as const) }),
  'collections:create': v.object({ name: text(128), scope: v.enum(['library', 'games'] as const) }),
  'collections:rename': v.object({ collectionId: rowId(), name: text(128) }),
  'collections:delete': v.object({ collectionId: rowId() }),
  'collections:addItem': v.object({ collectionId: rowId(), itemId: rowId() }),
  'collections:removeItem': v.object({ collectionId: rowId(), itemId: rowId() }),

  // apps & games
  'apps:refresh': v.void(),
  'games:list': v.void(),
  'games:activity': v.void(),
  'games:refresh': v.void(),
  'games:addManual': v.object({ name: text(256), path: path(), args: v.optional(text(2048)) }),
  'games:update': v.object({ itemId: rowId(), name: v.optional(text(256)), args: v.optional(text(2048)), pickCover: v.optional(v.boolean()), clearCover: v.optional(v.boolean()) }),
  'games:steamStatus': v.void(),

  // media
  'media:tracks': v.object({ text: v.optional(text()), album: v.optional(text(1024)), artist: v.optional(text(512)), playlistId: v.optional(rowId()), favoritesOnly: v.optional(v.boolean()), recent: v.optional(v.boolean()), ids: v.optional(v.array(rowId(), { max: 20000 })) }),
  'media:albums': v.object({ artist: v.optional(text(512)) }),
  'media:artists': v.void(),
  'media:playlists': v.void(),
  'media:createPlaylist': v.object({ name: text(128), trackIds: v.optional(v.array(rowId(), { max: 20000 })) }),
  'media:renamePlaylist': v.object({ playlistId: rowId(), name: text(128) }),
  'media:deletePlaylist': v.object({ playlistId: rowId() }),
  'media:addToPlaylist': v.object({ playlistId: rowId(), trackIds: v.array(rowId(), { max: 20000 }) }),
  'media:removeFromPlaylist': v.object({ playlistId: rowId(), trackId: rowId() }),
  'media:setFavorite': v.object({ trackId: rowId(), favorite: v.boolean() }),
  'media:recordPlay': v.object({ trackId: rowId() }),
  'media:getPlayback': v.void(),
  'music:trending': v.object({ genre: v.optional(text(60)) }),
  'music:search': v.object({ query: v.string({ min: 1, max: 120 }) }),
  'radio:top': v.void(),
  'radio:search': v.object({ query: v.optional(text(120)), tag: v.optional(text(60)), countryCode: v.optional(v.string({ pattern: /^[A-Z]{2}$/ })) }),
  'radio:played': v.object({ stationId: v.string({ max: 64, pattern: /^[0-9a-f-]+$/i }) }),
  'music:saved': v.void(),
  'music:setSaved': v.object({ trackId: v.number({ int: true, max: -1 }), saved: v.boolean() }),
  'media:savePlayback': v.object({ queue: v.array(rowId(), { max: 20000 }), index: v.number({ int: true, min: -1 }), position: v.number({ min: 0 }), shuffle: v.boolean(), repeat: v.enum(['off', 'all', 'one'] as const), volume: v.number({ min: 0, max: 1 }) }),
  'media:reveal': v.object({ trackId: rowId() }),

  // permissions
  'permissions:respond': v.object({ requestId: id(), allow: v.boolean(), remember: v.boolean() }),
  'permissions:list': v.void(),
  'permissions:clear': v.object({ origin: text(2048), permission: v.optional(text(64)) }),

  // privacy
  'privacy:clearData': v.object({ cache: v.boolean(), cookies: v.boolean(), history: v.boolean(), downloads: v.boolean() }),

  // extensions
  'extensions:list': v.void(),
  'extensions:load': v.void(),
  'extensions:remove': v.object({ extensionId: text(128) }),

  // context menus rendered natively
  'menu:tab': v.object({ tabId: id() }),
  'menu:browser': v.object({ x: v.number(), y: v.number() }),
} as const;

export type Channel = keyof typeof requests;
export type Req<C extends Channel> = Infer<(typeof requests)[C]>;

export interface SiteInfo { origin: string; security: string; certificate: string | null; permissions: SitePermission[]; cookies: number; zoom: number; blocked: number; adblockOn: boolean; adblockAllowed: boolean; site: string }
export interface PasswordOffer { tabId: string; origin: string; username: string; update: boolean }
export interface SavedLoginInfo { id: string; origin: string; username: string; createdAt: number; updatedAt: number; lastUsed: number | null }
export interface ImportSourceInfo { id: string; browserName: string; profileName: string; bookmarks: boolean; history: boolean }
export interface AdblockStatus { enabled: boolean; ready: boolean; totalBlocked: number; listsUpdated: number | null }
export interface ReaderDoc { title: string; byline: string; siteName: string; html: string; url: string }
export interface SteamStatus { installed: boolean; path: string | null; libraries: string[]; gameCount: number; error: string | null }
export interface SearchSuggestion { text: string; kind: 'history' | 'bookmark' | 'query' }

export interface Responses {
  'app:info': AppInfo;
  'app:ready': void;
  'updates:status': UpdateStatus;
  'updates:check': UpdateStatus;
  'updates:install': void;
  'window:new': void;
  'window:setThemeColors': void;
  'window:close': void;
  'shell:openExternalSafe': boolean;
  'dialog:pickFolder': string | null;
  'dialog:pickFile': string | null;
  'clipboard:write': void;
  'settings:getAll': Settings;
  'settings:set': Settings;
  'settings:reset': Settings;
  'tabs:state': WindowTabsState;
  'tabs:create': string;
  'tabs:close': void;
  'tabs:closeOthers': void;
  'tabs:closeToRight': void;
  'tabs:activate': void;
  'tabs:navigate': void;
  'tabs:command': void;
  'tabs:move': void;
  'tabs:pin': void;
  'tabs:duplicate': void;
  'tabs:reopenClosed': boolean;
  'tabs:cycle': void;
  'tabs:selectIndex': void;
  'tabs:setBounds': void;
  'tabs:setVisible': void;
  'tabs:captureActive': string | null;
  'tabs:find': void;
  'tabs:stopFind': void;
  'tabs:reader': ReaderDoc | null;
  'tabs:moveToGroup': void;
  'tabs:moveToWorkspace': void;
  'tabs:siteInfo': SiteInfo | null;
  'adblock:setAllowed': void;
  'adblock:status': AdblockStatus;
  'search:pages': SearchResult[];
  'smart:status': { state: 'off' | 'downloading' | 'ready' | 'error'; progress: number; error: string | null; pages: number; embedded: number; modelBytes: number };
  'smart:forget': void;
  'movies:catalog': { films: Movie[]; generated: string; cutoffYear: number };
  'movies:state': { progress: Record<string, MovieProgress>; list: string[] };
  'movies:playback': MoviePlayback;
  'movies:subtitle': string;
  'movies:setProgress': void;
  'movies:setListed': void;
  'movies:forget': void;
  'games:playtime': { items: Record<number, { totalMinutes: number; weekMinutes: number; lastPlayed: number | null; sessions: number; runningSince: number | null }>; weekMinutes: number };
  'drm:status': { supported: boolean; state: 'off' | 'installing' | 'ready' | 'error'; version: string | null; error: string | null };
  'adblock:refresh': AdblockStatus;
  'groups:create': string;
  'groups:update': void;
  'groups:ungroup': void;
  'groups:close': void;
  'workspaces:list': Workspace[];
  'workspaces:create': Workspace;
  'workspaces:update': void;
  'workspaces:duplicate': Workspace;
  'workspaces:delete': void;
  'workspaces:activate': void;
  'workspaces:reorder': void;
  'pins:list': Pin[];
  'pins:add': Pin;
  'pins:setAutostart': void;
  'pins:remove': void;
  'pins:reorder': void;
  'pins:rename': void;
  'bookmarks:list': Bookmark[];
  'bookmarks:add': Bookmark;
  'bookmarks:update': void;
  'bookmarks:move': void;
  'bookmarks:remove': void;
  'bookmarks:toggleCurrent': boolean;
  'bookmarks:import': number;
  'import:sources': ImportSourceInfo[];
  'passwords:status': { available: boolean; count: number };
  'passwords:list': SavedLoginInfo[];
  'passwords:reveal': string;
  'passwords:update': void;
  'passwords:remove': void;
  'passwords:respond': void;
  'passwords:importCsv': { added: number; updated: number; skipped: number } | null;
  'passwords:never': string[];
  'passwords:allowSaving': void;
  'import:run': { bookmarks: number; history: number };
  'bookmarks:export': string | null;
  'history:query': HistoryEntry[];
  'history:remove': void;
  'history:clear': void;
  'downloads:list': Download[];
  'downloads:action': void;
  'downloads:clear': void;
  'downloads:openFolder': void;
  'search:query': SearchResponse;
  'search:execute': void;
  'search:recent': string[];
  'search:suggest': SearchSuggestion[];
  'search:webSuggest': string[];
  'tabs:allowHttp': void;
  'library:query': LibraryPage;
  'library:stats': LibraryStats;
  'library:get': LibraryItem | null;
  'library:open': boolean;
  'library:reveal': void;
  'library:setFavorite': void;
  'library:setHidden': void;
  'library:addCustom': LibraryItem;
  'library:remove': void;
  'library:rename': void;
  'library:roots': IndexRoot[];
  'library:addRoot': IndexRoot;
  'library:removeRoot': void;
  'library:setRootEnabled': void;
  'library:rescan': void;
  'library:pauseScan': void;
  'library:progress': IndexProgress;
  'library:icon': string | null;
  'collections:list': Collection[];
  'collections:create': Collection;
  'collections:rename': void;
  'collections:delete': void;
  'collections:addItem': void;
  'collections:removeItem': void;
  'apps:refresh': number;
  'games:list': LibraryItem[];
  'games:activity': Record<number, GameState>;
  'games:refresh': number;
  'games:addManual': LibraryItem;
  'games:update': void;
  'games:steamStatus': SteamStatus;
  'media:tracks': Track[];
  'media:albums': Album[];
  'media:artists': Artist[];
  'media:playlists': Playlist[];
  'media:createPlaylist': Playlist;
  'media:renamePlaylist': void;
  'media:deletePlaylist': void;
  'media:addToPlaylist': void;
  'media:removeFromPlaylist': void;
  'media:setFavorite': void;
  'media:recordPlay': void;
  'media:getPlayback': PlaybackState | null;
  'music:trending': Track[];
  'music:search': Track[];
  'radio:top': Track[];
  'radio:search': Track[];
  'radio:played': void;
  'music:saved': Track[];
  'music:setSaved': void;
  'media:savePlayback': void;
  'media:reveal': void;
  'permissions:respond': void;
  'permissions:list': SitePermission[];
  'permissions:clear': void;
  'privacy:clearData': void;
  'extensions:list': ExtensionInfo[];
  'extensions:load': ExtensionInfo | null;
  'extensions:remove': void;
  'menu:tab': void;
  'menu:browser': void;
}

/** Events pushed from main to renderer. */
export interface Events {
  'tabs:state': WindowTabsState;
  'settings:changed': Settings;
  'workspaces:changed': Workspace[];
  'pins:changed': { scope: string };
  'bookmarks:changed': void;
  'history:changed': void;
  'downloads:changed': Download[];
  'library:changed': { kinds: string[] };
  'library:progress': IndexProgress;
  'media:changed': void;
  'find:result': FindResult;
  'permission:prompt': PermissionPrompt;
  'passwords:offer': PasswordOffer;
  'passwords:changed': void;
  'drm:changed': void;
  'smart:changed': void;
  'games:playtime': void;
  'movies:changed': void;
  'shortcut': { action: string };
  'toast': ToastMessage;
  'surface': { surface: Surface };
  'media:control': { action: 'toggle' | 'next' | 'previous' | 'stop' };
  'window:fullscreen': { fullscreen: boolean };
  'window:maximized': { maximized: boolean };
  'updates:status': UpdateStatus;
  'music:savedChanged': void;
  'games:activity': Record<number, GameState>;
}
export type EventName = keyof Events;

export const eventNames: EventName[] = [
  'tabs:state', 'settings:changed', 'workspaces:changed', 'pins:changed', 'bookmarks:changed', 'history:changed',
  'downloads:changed', 'library:changed', 'library:progress', 'media:changed', 'find:result', 'permission:prompt', 'passwords:offer', 'passwords:changed', 'drm:changed', 'smart:changed', 'games:playtime', 'movies:changed',
  'shortcut', 'toast', 'surface', 'media:control', 'window:fullscreen', 'window:maximized',
  'updates:status', 'music:savedChanged', 'games:activity',
];

export const channels = Object.keys(requests) as Channel[];

export interface JestaApi {
  invoke<C extends Channel>(channel: C, ...args: Req<C> extends void ? [] : [Req<C>]): Promise<Responses[C]>;
  on<E extends EventName>(event: E, listener: (payload: Events[E]) => void): () => void;
  platform: string;
}
