// Domain types shared by the main process, preload and renderer.
// Everything here must be plain serialisable data (structured-clone safe).

export type ThemeMode = 'dark' | 'light' | 'system';
export type SidebarMode = 'compact' | 'expanded';
export type Surface =
  | 'browser'
  | 'home'
  | 'library'
  | 'games'
  | 'movies'
  | 'media'
  | 'workspaces'
  | 'downloads'
  | 'history'
  | 'bookmarks'
  | 'settings';

export interface SearchEngine {
  id: string;
  name: string;
  /** Template containing `%s` where the encoded query goes. */
  url: string;
  keyword?: string;
}

export interface Settings {
  'appearance.theme': ThemeMode;
  'appearance.accent': string;
  'appearance.sidebar': SidebarMode;
  'appearance.density': 'comfortable' | 'compact';
  'appearance.reduceMotion': boolean;
  'sidebar.items': Surface[];
  'sidebar.offered': string[];
  'movies.continueWatching': boolean;
  'browser.homepage': string;
  'browser.startup': 'restore' | 'home' | 'homepage';
  'browser.searchEngine': string;
  'browser.customEngines': SearchEngine[];
  'browser.blockPopups': boolean;
  'browser.doNotTrack': boolean;
  'browser.confirmCloseMultiple': boolean;
  'browser.searchSuggestions': boolean;
  'browser.httpsOnly': boolean;
  'browser.defaultZoom': number;
  'browser.autoplay': 'allow' | 'block';
  'browser.spellcheck': boolean;
  'search.web.safe': 'strict' | 'moderate' | 'off';
  'search.web.region': string;
  'search.web.newTab': boolean;
  'search.web.favicons': boolean;
  'search.web.fullUrls': boolean;
  'search.web.infinite': boolean;
  'search.web.instantAnswers': boolean;
  'search.web.autoloadImages': boolean;
  'search.web.matchTheme': boolean;
  'search.web.localMatches': boolean;
  'downloads.notifyStart': boolean;
  'search.includeFiles': boolean;
  'search.includeHistory': boolean;
  'search.rememberQueries': boolean;
  'search.globalShortcut': string;
  'library.layout': 'grid' | 'list';
  'library.showHidden': boolean;
  'library.excludePatterns': string[];
  'games.layout': 'grid' | 'list';
  'games.steamEnabled': boolean;
  'games.epicEnabled': boolean;
  'games.gogEnabled': boolean;
  'games.xboxEnabled': boolean;
  'media.volume': number;
  'media.resume': boolean;
  'downloads.directory': string;
  'downloads.askWhere': boolean;
  'privacy.clearOnExit': boolean;
  'privacy.saveHistory': boolean;
  'privacy.blockAds': boolean;
  'games.trackPlaytime': boolean;
  'search.rememberPages': boolean;
  'search.smart': boolean;
  'browser.protectedContent': boolean;
  'passwords.offerSave': boolean;
  'passwords.autofill': boolean;
  'privacy.adblockAllowlist': string[];
  'performance.discardAfterMinutes': number;
  'performance.indexerThrottle': boolean;
  'home.sections': { pinned: boolean; continue: boolean; workspaces: boolean; games: boolean };
  'home.greeting': boolean;
  'shortcuts.overrides': Record<string, string>;
  'firstRun.completed': boolean;
  'window.trayEnabled': boolean;
  'updates.auto': boolean;
}

export type SettingKey = keyof Settings;

export interface Rect { x: number; y: number; width: number; height: number }

// ── Browser ────────────────────────────────────────────────────────────────
export type SecurityState = 'secure' | 'insecure' | 'internal' | 'local' | 'unknown';

export interface TabState {
  id: string;
  workspaceId: string;
  url: string;
  title: string;
  favicon: string | null;
  pinned: boolean;
  groupId: string | null;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  audible: boolean;
  muted: boolean;
  zoom: number;
  security: SecurityState;
  /** True when the tab has no live WebContents (restored lazily). */
  discarded: boolean;
  /** Ads and trackers blocked on the current page. */
  blocked: number;
  private: boolean;
  /** httpFallback: the plain-HTTP address, when HTTPS-only mode upgraded this page and it failed. */
  error: { code: number; description: string; url: string; httpFallback?: string } | null;
  crashed: boolean;
}

export interface TabGroup {
  id: string;
  workspaceId: string;
  name: string;
  color: string;
  collapsed: boolean;
}

export interface WindowTabsState {
  windowId: number;
  private: boolean;
  workspaceId: string;
  activeTabId: string | null;
  tabs: TabState[];
  groups: TabGroup[];
  closedCount: number;
}

export interface FindResult { tabId: string; matches: number; active: number }

export interface PermissionPrompt {
  requestId: string;
  tabId: string | null;
  origin: string;
  permission: string;
}

export interface SitePermission { origin: string; permission: string; value: 'allow' | 'deny' }

// ── Workspaces & pins ─────────────────────────────────────────────────────
export interface HomeConfig {
  showPinned: boolean;
  showContinue: boolean;
  showGames: boolean;
}

export interface Workspace {
  id: string;
  name: string;
  color: string;
  icon: string;
  position: number;
  createdAt: number;
  lastActiveAt: number;
  tabCount: number;
  home: HomeConfig | null;
}

export type PinKind = 'web' | 'app' | 'game' | 'file' | 'folder' | 'media' | 'workspace';

export interface Pin {
  id: string;
  /** 'home' for the global Home screen, or a workspace id. */
  scope: string;
  kind: PinKind;
  /** URL for web pins, library item id for app/game/file/folder, track/playlist ref for media, workspace id. */
  target: string;
  title: string;
  icon: string | null;
  position: number;
  /** Opened automatically when switching to the workspace (apps, games, files, folders, music). */
  autostart: boolean;
}

// ── Bookmarks / history / downloads ───────────────────────────────────────
export interface Bookmark {
  id: string;
  parentId: string | null;
  kind: 'folder' | 'bookmark';
  title: string;
  url: string | null;
  favicon: string | null;
  position: number;
  favorite: boolean;
  createdAt: number;
}

export interface HistoryEntry {
  id: number;
  url: string;
  title: string;
  favicon: string | null;
  visitedAt: number;
}

export type DownloadState = 'progressing' | 'paused' | 'completed' | 'cancelled' | 'interrupted';

export interface Download {
  id: string;
  url: string;
  filename: string;
  path: string;
  mime: string;
  totalBytes: number;
  receivedBytes: number;
  state: DownloadState;
  startedAt: number;
  endedAt: number | null;
  speed: number;
  exists: boolean;
}

// ── Library ───────────────────────────────────────────────────────────────
export type ItemKind = 'app' | 'game' | 'file' | 'folder' | 'shortcut' | 'web';
export type FileCategory = 'document' | 'pdf' | 'image' | 'video' | 'audio' | 'archive' | 'code' | 'spreadsheet' | 'presentation' | 'executable' | 'other';

export interface GameMeta {
  appId?: string;
  library?: string;
  installDir?: string;
  sizeOnDisk?: number;
  lastPlayed?: number;
  lastUpdated?: number;
  installed?: boolean;
  args?: string;
  /** Path (local) or https URL to artwork; resolved by the main process. */
  coverPath?: string | null;
  heroPath?: string | null;
  customCover?: string | null;
}

export interface LibraryItem {
  id: number;
  kind: ItemKind;
  source: 'startmenu' | 'uwp' | 'steam' | 'epic' | 'gog' | 'xbox' | 'manual' | 'index';
  name: string;
  path: string;
  ext: string;
  category: FileCategory | null;
  size: number;
  mtime: number;
  favorite: boolean;
  hidden: boolean;
  launchCount: number;
  lastUsed: number;
  addedAt: number;
  meta: Record<string, unknown> & GameMeta;
}

export interface LibraryQuery {
  kinds?: ItemKind[];
  categories?: FileCategory[];
  text?: string;
  sort?: 'name' | 'recent' | 'modified' | 'size' | 'frequent' | 'added';
  collectionId?: number;
  favoritesOnly?: boolean;
  offset?: number;
  limit?: number;
}

export interface LibraryPage { items: LibraryItem[]; total: number }

export interface Collection { id: number; name: string; scope: 'library' | 'games'; count: number }

export interface IndexRoot {
  id: number;
  path: string;
  kind: 'files' | 'media';
  enabled: boolean;
  lastScanAt: number | null;
  itemCount: number;
  exists: boolean;
}

export interface IndexProgress {
  rootId: number | null;
  phase: 'idle' | 'scanning' | 'paused' | 'metadata';
  scanned: number;
  added: number;
  currentPath: string;
}

export interface LibraryStats {
  apps: number;
  games: number;
  files: number;
  folders: number;
  tracks: number;
  byCategory: Partial<Record<FileCategory, number>>;
}

// ── Media ─────────────────────────────────────────────────────────────────
export interface Track {
  id: number;
  path: string;
  title: string;
  artist: string;
  album: string;
  albumArtist: string;
  genre: string;
  trackNo: number;
  discNo: number;
  duration: number;
  year: number;
  artKey: string | null;
  favorite: boolean;
  playCount: number;
  lastPlayed: number;
  /** Set for streamed music (not in the local library). Such tracks have negative ids. */
  remote?: RemoteSource;
}

export type GameState = 'launching' | 'running';

export type StreamProvider = 'audius' | 'radio';

export interface RemoteSource {
  provider: StreamProvider;
  sourceId: string;
  streamUrl: string;
  artUrl: string | null;
  /** Live radio: no duration, no seeking. */
  live: boolean;
  pageUrl: string | null;
  /** Extra line shown under the title (station country and tags, play counts). */
  detail: string;
}

export interface Album { key: string; name: string; artist: string; year: number; artKey: string | null; trackCount: number; duration: number }
export interface Artist { name: string; albumCount: number; trackCount: number; artKey: string | null }
export interface Playlist { id: number; name: string; trackCount: number; createdAt: number }

export interface PlaybackState {
  queue: number[];
  index: number;
  position: number;
  shuffle: boolean;
  repeat: 'off' | 'all' | 'one';
  volume: number;
}

// ── Search ────────────────────────────────────────────────────────────────
export type ResultCategory = 'top' | 'action' | 'app' | 'game' | 'file' | 'folder' | 'web' | 'bookmark' | 'history' | 'page' | 'media' | 'movie' | 'workspace' | 'command' | 'setting' | 'tab';

export type ResultAction =
  | { type: 'navigate'; url: string }
  | { type: 'search-web'; query: string; engineId: string }
  | { type: 'launch-item'; itemId: number }
  | { type: 'play-track'; trackId: number }
  | { type: 'play-album'; albumKey: string }
  | { type: 'activate-workspace'; workspaceId: string }
  | { type: 'activate-tab'; tabId: string }
  | { type: 'command'; commandId: string }
  | { type: 'open-setting'; section: string }
  | { type: 'copy'; text: string }
  | { type: 'play-radio'; tag: string; label: string }
  | { type: 'play-search'; query: string }
  | { type: 'open-movie'; movieId: string; play: boolean };

export interface SearchResult {
  id: string;
  category: ResultCategory;
  title: string;
  subtitle: string;
  icon: { kind: 'lucide'; name: string } | { kind: 'image'; src: string } | { kind: 'favicon'; src: string | null; url: string };
  score: number;
  action: ResultAction;
  /** Secondary actions available on this result. */
  alt?: { id: 'open-new-tab' | 'reveal' | 'copy-path' | 'open-with-default'; label: string }[];
  badge?: string;
}

export interface SearchResponse { query: string; results: SearchResult[]; tookMs: number }

export interface ShortcutDef {
  id: string;
  label: string;
  group: 'Browser' | 'Navigation' | 'JESTA' | 'Media' | 'Workspaces';
  default: string;
  /** If true the shortcut also fires while a text field is focused in JESTA UI. */
  allowInInput?: boolean;
}

export interface ExtensionInfo { id: string; name: string; version: string; path: string; enabled: boolean }

export interface AppInfo {
  version: string;
  electron: string;
  chrome: string;
  node: string;
  platform: string;
  userData: string;
  defaultDownloads: string;
  home: string;
}

/** State of the self-updater (installed builds only). */
export interface UpdateStatus {
  state: 'unsupported' | 'idle' | 'checking' | 'downloading' | 'ready' | 'up-to-date' | 'error';
  /** Version being downloaded or ready to install. */
  version?: string;
  percent?: number;
  message?: string;
  lastChecked?: number;
}

export interface ToastMessage { id: string; kind: 'info' | 'success' | 'error'; title: string; body?: string }

// ── Movies ─────────────────────────────────────────────────────────────────
export interface Movie {
  /** Wikidata id, e.g. "Q47703". */
  id: string;
  title: string;
  year: number | null;
  minutes: number | null;
  genres: string[];
  directors: string[];
  cast: string[];
  /** Short Wikidata description. */
  blurb: string;
  /** Opening of the English Wikipedia article (CC BY-SA). */
  plot: string;
  poster: string | null;
  wiki: string | null;
  imdb: string | null;
  popularity: number;
  /** Best available video height. */
  quality: number;
  /** Why it is free: marked public domain, or old enough to have entered it. */
  basis: 'pd' | 'age';
  /** Internet Archive item ids, best first. */
  sources: string[];
}
export interface MoviePlayback {
  movieId: string;
  source: string;
  page: string;
  parts: { url: string; seconds: number; height: number }[];
  subtitles: { name: string; label: string }[];
}
export interface MovieProgress { part: number; position: number; total: number; finished: boolean; updatedAt: number }
