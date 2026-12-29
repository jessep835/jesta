// JESTA main process entry point.

import { app, globalShortcut, Menu, nativeImage, session, Tray, type WebContents } from 'electron';
import { mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { Database } from './db/database';
import { SettingsStore } from './services/settings';
import { WorkspaceStore } from './services/workspaces';
import { PinStore } from './services/pins';
import { BookmarkStore } from './services/bookmarks';
import { HistoryStore } from './services/history';
import { LibraryStore } from './services/library';
import { MediaStore } from './services/media';
import { StreamingService } from './services/streaming';
import { GameActivity } from './services/game-activity';
import { isLocalHost } from '../shared/omnibox';
import { AdBlocker } from './services/adblock';
import { PageMemory } from './services/page-memory';
import { PlayStore } from './services/playtime';
import { Movies } from './movies/movies';
import { Embedder } from './ml/embedder';
import { startDrm } from './services/drm';
import { PasswordStore } from './services/passwords';
import { PasswordBridge } from './browser/password-bridge';
import { SearchService } from './services/search';
import { Indexer } from './services/indexer';
import { IpcRouter } from './ipc/router';
import { registerHandlers } from './ipc/handlers';
import { JestaWindow, rendererPaths } from './window';
import { DownloadManager } from './browser/downloads';
import { PermissionManager } from './browser/permissions';
import { handleMediaProtocol, IconService, registerMediaScheme } from './media-protocol';
import { discoverApps, discoverGames } from './discovery';
import { setupUpdater } from './updater';
import { NEW_TAB_URL } from './browser/tabs';
import type { AppContext } from './context';
import type { EventName, Events } from '../shared/ipc';

app.setName('JESTA');
app.setAppUserModelId('app.jesta.browser');
if (process.env.JESTA_USER_DATA) app.setPath('userData', process.env.JESTA_USER_DATA);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  registerMediaScheme();
  // Menu accelerators would intercept keys before JESTA's own shortcut system; menus are shown on demand instead.
  Menu.setApplicationMenu(null);
  app.whenReady().then(main).catch((e) => {
    console.error('JESTA failed to start', e);
    app.exit(1);
  });
}

const ROOT = app.getAppPath();
const RENDERER_URL = process.env.JESTA_RENDERER_URL || null;

async function main(): Promise<void> {
  const userData = app.getPath('userData');
  const paths = {
    userData,
    cache: join(userData, 'JestaCache'),
    art: join(userData, 'JestaCache', 'art'),
    icons: join(userData, 'JestaCache', 'icons'),
    thumbs: join(userData, 'JestaCache', 'thumbs'),
    covers: join(userData, 'JestaCache', 'covers'),
  };
  for (const p of Object.values(paths)) mkdirSync(p, { recursive: true });

  const db = new Database(join(userData, 'jesta.sqlite3'));
  const settings = new SettingsStore(db);
  const workspaces = new WorkspaceStore(db);
  const pins = new PinStore(db);
  const bookmarks = new BookmarkStore(db);
  const playtime = new PlayStore(db);
  const passwords = new PasswordStore(db);
  const history = new HistoryStore(db);
  const library = new LibraryStore(db);
  const media = new MediaStore(db);
  const streaming = new StreamingService(db, app.getVersion());

  const webSession = session.fromPartition('persist:jesta');
  const privateSession = session.fromPartition('jesta-private');
  for (const s of [webSession, privateSession]) {
    const ua = s.getUserAgent().replace(/\s?Electron\/\S+/, '').replace(/\s?jesta\/\S+/i, '');
    s.setUserAgent(ua);
    s.webRequest.onBeforeSendHeaders((details, cb) => {
      if (settings.get('browser.doNotTrack')) {
        details.requestHeaders['DNT'] = '1';
        details.requestHeaders['Sec-GPC'] = '1';
      }
      cb({ requestHeaders: details.requestHeaders });
    });
  }
  webSession.setSpellCheckerLanguages(['en-US']);
  webSession.setSpellCheckerEnabled(settings.get('browser.spellcheck'));

  // One request listener per session (Electron allows only one): HTTPS-only upgrades first,
  // then ad and tracker blocking for everything that isn't the page itself.
  const https = { upgraded: new Set<string>(), allowed: new Set<string>() };
  const adblock = new AdBlocker(settings, (wcId) => {
    for (const w of windows) if (w.tabs.noteBlocked(wcId)) break;
  });
  const upgrade = (d: Electron.OnBeforeRequestListenerDetails): string | null => {
    if (!settings.get('browser.httpsOnly') || d.resourceType !== 'mainFrame' || !d.url.startsWith('http:')) return null;
    try {
      const u = new URL(d.url);
      if (isLocalHost(u.hostname) || https.allowed.has(u.hostname)) return null;
      https.upgraded.add(u.hostname);
      u.protocol = 'https:';
      if (u.port === '80') u.port = '';
      return u.toString();
    } catch {
      return null;
    }
  };
  for (const s of [webSession, privateSession]) {
    s.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (d, cb) => {
      const to = upgrade(d);
      if (to) return cb({ redirectURL: to });
      cb(adblock.check(d) ?? {});
    });
    s.webRequest.onHeadersReceived({ urls: ['<all_urls>'] }, (d, cb) => {
      const headers = adblock.headers(d);
      cb(headers ? { responseHeaders: headers } : {});
    });
  }
  adblock.attachCosmetics([webSession, privateSession], join(__dirname, '..', 'preload', 'adblock.cjs'));
  void adblock.load();

  const windows = new Set<JestaWindow>();
  let quitting = false;
  let shuttingDown = false;
  const ctx: AppContext = {
    db, settings, workspaces, pins, bookmarks, passwords, history, library, media, streaming,
    games: new GameActivity(
      (states) => ctx.broadcast('games:activity', states),
      (item, start, end) => {
        if (playtime.add(item.id, start, end)) ctx.broadcast('games:playtime', undefined);
      },
    ),
    playtime,
    movies: new Movies(join(ROOT, 'dist', 'movies', 'catalog.json'), db),
    https,
    adblock,
    pageMemory: new PageMemory(db),
    embedder: null as unknown as Embedder,
    search: null as unknown as SearchService,
    indexer: null as unknown as Indexer,
    paths, webSession, privateSession,
    broadcast<E extends EventName>(event: E, payload: Events[E]) {
      for (const w of windows) w.send(event, payload);
    },
  };
  ctx.search = new SearchService({ db, library, media, bookmarks, history, workspaces, settings, openTabs: () => [...windows].flatMap((w) => w.tabs.allTabs()), movies: () => ctx.movies.list().films });
  // Worker threads cannot execute from inside an asar archive; the packaged build unpacks the worker.
  const workerPath = join(ROOT, 'dist', 'main', 'indexer-worker.cjs').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
  ctx.indexer = new Indexer(workerPath, library, media, settings, paths.art);
  const unpacked = (p: string) => p.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
  ctx.embedder = new Embedder(join(userData, 'models', 'all-MiniLM-L6-v2'), unpacked(join(ROOT, 'dist', 'ml')), unpacked(join(ROOT, 'dist', 'main', 'embed-worker.cjs')), ctx.pageMemory, () => ctx.broadcast('smart:changed', undefined));
  if (settings.get('search.smart')) void ctx.embedder.enable();
  ctx.games.watch(() => library.allOfKinds(['game']), () => settings.get('games.trackPlaytime'));
  ctx.indexer.on('progress', (p) => ctx.broadcast('library:progress', p));
  ctx.indexer.on('changed', (kinds: string[]) => {
    ctx.search.invalidate();
    ctx.broadcast('library:changed', { kinds });
  });
  ctx.indexer.on('media-changed', () => ctx.broadcast('media:changed', undefined));
  ctx.indexer.on('error', (e: Error) => console.error('[indexer]', e.message));

  const icons = new IconService(ctx);
  handleMediaProtocol(ctx, icons);

  const rendererFile = rendererPaths(ROOT).file;
  const trustedFile = 'file:///' + rendererFile.replace(/\\/g, '/');
  const router = new IpcRouter((url) => {
    if (RENDERER_URL) return url.startsWith(RENDERER_URL);
    return decodeURI(url.split(/[?#]/)[0]).toLowerCase() === trustedFile.toLowerCase();
  });

  const downloads = new DownloadManager(ctx);
  downloads.attach(webSession, true);
  downloads.attach(privateSession, false);

  const windowFor = (wc: WebContents): JestaWindow | null => {
    for (const w of windows) if (w.win.webContents === wc || w.tabs.ownsWebContents(wc)) return w;
    return null;
  };
  const permissions = new PermissionManager(ctx, (wc) => {
    const w = windowFor(wc) ?? [...windows][0];
    if (!w) return null;
    return { tabId: w.tabs.ownsWebContents(wc), send: (prompt) => w.send('permission:prompt', prompt) };
  });
  permissions.attach(webSession, true);
  permissions.attach(privateSession, false);

  // Password help inside web pages: a frame preload in the web sessions only.
  const passwordBridge = new PasswordBridge(ctx.passwords, settings, [webSession, privateSession], (wc) => router.isUi(wc), (wc) => {
    const w = windowFor(wc);
    if (!w) return null;
    return { isPrivate: w.isPrivate, tabId: w.tabs.ownsWebContents(wc), send: (offer) => w.send('passwords:offer', offer) };
  });
  passwordBridge.attach();
  const webPreload = join(__dirname, '..', 'preload', 'web.cjs');
  for (const s of [webSession, privateSession]) s.registerPreloadScript({ type: 'frame', filePath: webPreload });

  const iconPath = join(ROOT, 'build', 'icon.png');
  const openWindow = (opts: { private: boolean; workspaceId?: string }): JestaWindow => {
    const primary = !opts.private && ![...windows].some((w) => !w.isPrivate);
    let workspaceId = opts.workspaceId;
    if (!workspaceId && !opts.private) {
      const open = new Set([...windows].filter((w) => !w.isPrivate).map((w) => w.tabs.workspaceId));
      const all = workspaces.list();
      const last = settings.getState<string | null>('lastWorkspace', null);
      const candidates = [...all].sort((a, b) => b.lastActiveAt - a.lastActiveAt);
      workspaceId = (primary && last && all.some((w) => w.id === last) ? last : candidates.find((w) => !open.has(w.id))?.id) ?? workspaces.create(`Window ${windows.size + 1}`, '#7FA8E8', 'app-window').id;
    }
    const w = new JestaWindow(
      { ctx, router, rendererUrl: RENDERER_URL, rendererFile, preload: rendererPaths(ROOT).preload, iconPath, onClosed: (x) => windows.delete(x), openWindow, isQuitting: () => quitting },
      { private: opts.private, workspaceId: workspaceId ?? 'private', primary },
    );
    windows.add(w);
    if (!opts.private) workspaces.touch(w.tabs.workspaceId);
    const state = w.tabs.state();
    if (opts.private || !state.tabs.length) w.tabs.create({ url: NEW_TAB_URL });
    else if (primary && settings.get('browser.startup') === 'homepage') {
      const hp = settings.get('browser.homepage');
      if (hp && hp !== NEW_TAB_URL) w.tabs.create({ url: hp });
    }
    if (!opts.private) ctx.broadcast('workspaces:changed', workspaces.list());
    return w;
  };

  // Declared before the handlers so settings changes can reschedule update checks.
  let updater: { onSettingChanged: () => void } | null = null;
  registerHandlers({
    ctx, router, windows: () => [...windows], windowFor, openWindow, downloads, permissions, passwordBridge,
    onSettingsChanged: (key) => {
      ctx.broadcast('settings:changed', settings.all());
      if (key === 'search.globalShortcut' || key === '*') registerGlobalShortcut();
      if (key === 'shortcuts.overrides' || key === '*') for (const w of windows) w.tabs.refreshShortcuts();
      if (key === 'window.trayEnabled' || key === '*') updateTray();
      if (key === 'updates.auto' || key === '*') updater?.onSettingChanged();
      if ((key === 'browser.protectedContent' || key === '*') && settings.get('browser.protectedContent')) void startDrm(() => ctx.broadcast('drm:changed', undefined));
      if (key === 'search.smart' || key === '*') {
        if (settings.get('search.smart')) void ctx.embedder.enable();
        else ctx.embedder.disable(false);
      }
      if (key === 'browser.spellcheck' || key === '*') webSession.setSpellCheckerEnabled(settings.get('browser.spellcheck'));
      if (key === 'games.steamEnabled' || key === 'games.epicEnabled' || key === 'games.gogEnabled' || key === 'games.xboxEnabled') void discoverGames(ctx).then(() => ctx.broadcast('library:changed', { kinds: ['game'] }));
    },
  });
  if (settings.get('browser.protectedContent')) void startDrm(() => ctx.broadcast('drm:changed', undefined));
  updater = setupUpdater(ctx, router);
  const missing = router.missing();
  if (missing.length) console.warn('[ipc] channels without handlers:', missing.join(', '));

  // Extensions persisted from previous sessions (unpacked; Electron supports a subset of Chrome APIs).
  for (const e of db.all<{ id: string; path: string }>('SELECT id, path FROM extensions WHERE enabled = 1')) {
    if (existsSync(e.path)) await webSession.extensions.loadExtension(e.path, { allowFileAccess: false }).catch((err) => console.warn('[extensions]', err.message));
  }

  workspaces.ensureDefault();
  const first = openWindow({ private: false });

  // ── global shortcut ───────────────────────────────────────────────
  let registered: string | null = null;
  function registerGlobalShortcut() {
    if (registered) globalShortcut.unregister(registered);
    registered = null;
    const accel = settings.get('search.globalShortcut');
    if (!accel) return;
    try {
      if (globalShortcut.register(accel, () => {
        const w = [...windows].find((x) => !x.isPrivate) ?? openWindow({ private: false });
        w.focus();
        w.send('shortcut', { action: 'palette.open' });
      })) registered = accel;
    } catch {
      /* invalid accelerator */
    }
  }
  registerGlobalShortcut();

  // ── system tray ───────────────────────────────────────────────────
  let tray: Tray | null = null;
  function updateTray() {
    if (settings.get('window.trayEnabled')) {
      if (tray) return;
      tray = new Tray(nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 }));
      tray.setToolTip('JESTA');
      tray.setContextMenu(Menu.buildFromTemplate([
        { label: 'Show JESTA', click: () => ([...windows][0] ?? openWindow({ private: false })).focus() },
        { label: 'Command palette', click: () => { const w = [...windows][0] ?? openWindow({ private: false }); w.focus(); w.send('shortcut', { action: 'palette.open' }); } },
        { label: 'New private window', click: () => openWindow({ private: true }) },
        { type: 'separator' },
        { label: 'Quit JESTA', click: () => app.quit() },
      ]));
      tray.on('click', () => ([...windows][0] ?? openWindow({ private: false })).focus());
    } else if (tray) {
      tray.destroy();
      tray = null;
    }
  }
  updateTray();

  app.on('second-instance', () => first.win.isDestroyed() ? openWindow({ private: false }) : first.focus());
  app.on('window-all-closed', () => {
    if (!tray && !shuttingDown) app.quit();
  });
  // Orderly shutdown: persist every window, optionally clear browsing data, stop the
  // indexer and close the database, then let the quit proceed.
  let shutdownDone = false;
  app.on('before-quit', (e) => {
    quitting = true;
    if (shutdownDone) return;
    e.preventDefault();
    if (shuttingDown) return;
    shuttingDown = true;
    ctx.games.dispose();
    void (async () => {
      for (const w of [...windows]) {
        if (!w.isPrivate) w.saveBounds();
        w.tabs.dispose();
        if (!w.win.isDestroyed()) w.win.destroy();
      }
      globalShortcut.unregisterAll();
      tray?.destroy();
      try {
        if (settings.get('privacy.clearOnExit')) {
          history.clear();
          db.run('DELETE FROM search_history');
          db.run('DELETE FROM closed_tabs');
          await webSession.clearCache();
          await webSession.clearStorageData();
        }
        await ctx.indexer.dispose();
      } catch (err) {
        console.warn('[shutdown]', (err as Error).message);
      }
      db.close();
      shutdownDone = true;
      app.quit();
    })();
  });
  // Any stray WebContents (e.g. popup windows) must never get a preload or Node access.
  app.on('web-contents-created', (_e, wc) => {
    wc.on('will-attach-webview', (ev) => ev.preventDefault());
  });

  // ── background discovery ──────────────────────────────────────────
  setTimeout(async () => {
    try {
      await discoverGames(ctx);
      ctx.broadcast('library:changed', { kinds: ['game'] });
      await discoverApps(ctx);
      ctx.broadcast('library:changed', { kinds: ['app'] });
    } catch (e) {
      console.error('[discovery]', e);
    }
    ctx.indexer.scan();
  }, 1200);

}
