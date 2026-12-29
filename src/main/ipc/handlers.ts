// Registers every IPC channel declared in the shared contract.

import { app, clipboard, dialog, Menu, shell, type MenuItemConstructorOptions } from 'electron';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import type { Track } from '../../shared/types';
import type { AppContext } from '../context';
import type { IpcRouter } from './router';
import type { JestaWindow } from '../window';
import type { DownloadManager } from '../browser/downloads';
import type { PermissionManager } from '../browser/permissions';
import type { PasswordBridge } from '../browser/password-bridge';
import { NEW_TAB_URL } from '../browser/tabs';
import { launchItem, revealItem } from '../launcher';
import { discoverApps, discoverGames, steamStatus } from '../discovery';
import { newId } from '../services/ids';
import { originOf } from '../../shared/omnibox';
import { fetchSuggestions, searchUrlFor } from '../services/web-search';
import { siteOf } from '../services/adblock';
import { drmStatus } from '../services/drm';
import { looksDescriptive, parseTimeRange, stripFiller } from '../../shared/intents';
import { detectSources, readSource } from '../services/browser-import';
import { categoryForExt, relativeTime } from '../../shared/defaults';
import { v } from '../../shared/validate';
import type { ResultAction, SettingKey, Settings } from '../../shared/types';

export interface HandlerDeps {
  ctx: AppContext;
  router: IpcRouter;
  windows: () => JestaWindow[];
  windowFor: (wc: Electron.WebContents) => JestaWindow | null;
  openWindow: (opts: { private: boolean; workspaceId?: string }) => JestaWindow;
  downloads: DownloadManager;
  permissions: PermissionManager;
  onSettingsChanged: (key: string) => void;
  passwordBridge: PasswordBridge;
}

const actionSchema = v.union(
  v.object({ type: v.literal('navigate'), url: v.string({ max: 32768 }) }),
  v.object({ type: v.literal('search-web'), query: v.string({ max: 2048 }), engineId: v.string({ max: 64 }) }),
  v.object({ type: v.literal('launch-item'), itemId: v.number({ int: true, min: 1 }) }),
  v.object({ type: v.literal('play-track'), trackId: v.number({ int: true, min: 1 }) }),
  v.object({ type: v.literal('play-album'), albumKey: v.string({ max: 2048 }) }),
  v.object({ type: v.literal('activate-workspace'), workspaceId: v.string({ max: 64 }) }),
  v.object({ type: v.literal('activate-tab'), tabId: v.string({ max: 64 }) }),
  v.object({ type: v.literal('command'), commandId: v.string({ max: 64 }) }),
  v.object({ type: v.literal('open-setting'), section: v.string({ max: 64 }) }),
  v.object({ type: v.literal('copy'), text: v.string({ max: 200 }) }),
  v.object({ type: v.literal('play-radio'), tag: v.string({ max: 60 }), label: v.string({ max: 60 }) }),
  v.object({ type: v.literal('play-search'), query: v.string({ max: 120 }) }),
  v.object({ type: v.literal('open-movie'), movieId: v.string({ max: 20, pattern: /^Q\d+$/ }), play: v.boolean() }),
);

export function registerHandlers(d: HandlerDeps): void {
  const { ctx, router } = d;
  const win = (wc: Electron.WebContents) => {
    const w = d.windowFor(wc);
    if (!w) throw new Error('No window for sender');
    return w;
  };
  const toast = (kind: 'info' | 'success' | 'error', title: string, body?: string) => ctx.broadcast('toast', { id: newId(), kind, title, body });
  const workspacesChanged = () => ctx.broadcast('workspaces:changed', ctx.workspaces.list());

  // ── app & window ────────────────────────────────────────────────────
  router.handle('app:info', () => ({
    version: app.getVersion(), electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node, platform: process.platform,
    userData: ctx.paths.userData, defaultDownloads: app.getPath('downloads'), home: app.getPath('home'),
  }));
  router.handle('app:ready', (_r, { sender }) => {
    const w = win(sender);
    sender.send('tabs:state', w.tabs.state());
  });
  router.handle('window:new', (r) => {
    d.openWindow({ private: r.private });
  });
  router.handle('window:setThemeColors', (r, { sender }) => win(sender).setThemeColors(r.background, r.symbol));
  router.handle('window:close', (_r, { sender }) => win(sender).win.close());
  router.handle('shell:openExternalSafe', async (r) => {
    if (!/^https?:\/\//i.test(r.url)) return false;
    await shell.openExternal(r.url);
    return true;
  });
  router.handle('dialog:pickFolder', async (r, { sender }) => {
    const res = await dialog.showOpenDialog(win(sender).win, { title: r.title, properties: ['openDirectory'] });
    return res.canceled ? null : res.filePaths[0] ?? null;
  });
  router.handle('dialog:pickFile', async (r, { sender }) => {
    const res = await dialog.showOpenDialog(win(sender).win, { title: r.title, properties: ['openFile'], filters: r.filters });
    return res.canceled ? null : res.filePaths[0] ?? null;
  });
  router.handle('clipboard:write', (r) => clipboard.writeText(r.text));

  // ── settings ────────────────────────────────────────────────────────
  router.handle('settings:getAll', () => ctx.settings.all());
  router.handle('settings:set', (r) => {
    if (!ctx.settings.isValid(r.key, r.value)) throw new Error(`Invalid setting ${r.key}`);
    ctx.settings.set(r.key as SettingKey, r.value as Settings[SettingKey]);
    d.onSettingsChanged(r.key);
    return ctx.settings.all();
  });
  router.handle('settings:reset', (r) => {
    if (r.key && !ctx.settings.isValid(r.key, ctx.settings.all()[r.key as SettingKey])) throw new Error('Unknown setting');
    ctx.settings.reset(r.key as SettingKey | undefined);
    d.onSettingsChanged(r.key ?? '*');
    return ctx.settings.all();
  });

  // ── tabs ────────────────────────────────────────────────────────────
  router.handle('tabs:state', (_r, { sender }) => win(sender).tabs.state());
  router.handle('tabs:create', (r, { sender }) => win(sender).tabs.create({ url: r.url, background: r.background, index: r.index, groupId: r.groupId }));
  router.handle('tabs:close', (r, { sender }) => win(sender).tabs.close(r.tabId));
  router.handle('tabs:closeOthers', (r, { sender }) => win(sender).tabs.closeOthers(r.tabId));
  router.handle('tabs:closeToRight', (r, { sender }) => win(sender).tabs.closeToRight(r.tabId));
  router.handle('tabs:activate', (r, { sender }) => win(sender).tabs.activate(r.tabId));
  router.handle('tabs:navigate', (r, { sender }) => win(sender).tabs.navigate(r.tabId, r.input, r.newTab));
  router.handle('tabs:command', (r, { sender }) => win(sender).tabs.command(r.tabId, r.command));
  router.handle('tabs:move', (r, { sender }) => win(sender).tabs.move(r.tabId, r.index));
  router.handle('tabs:pin', (r, { sender }) => win(sender).tabs.pin(r.tabId, r.pinned));
  router.handle('tabs:duplicate', (r, { sender }) => win(sender).tabs.duplicate(r.tabId));
  router.handle('tabs:reopenClosed', (_r, { sender }) => win(sender).tabs.reopenClosed());
  router.handle('tabs:cycle', (r, { sender }) => win(sender).tabs.cycle(r.delta));
  router.handle('tabs:selectIndex', (r, { sender }) => win(sender).tabs.selectIndex(r.index));
  router.handle('tabs:setBounds', (r, { sender }) => win(sender).tabs.setBounds(r.bounds));
  router.handle('tabs:setVisible', (r, { sender }) => win(sender).tabs.setVisible(r.visible));
  router.handle('tabs:captureActive', (_r, { sender }) => win(sender).tabs.captureActive());
  router.handle('tabs:find', (r, { sender }) => win(sender).tabs.find(r.text, r.forward, r.findNext));
  router.handle('tabs:stopFind', (_r, { sender }) => win(sender).tabs.stopFind());
  router.handle('tabs:reader', (r, { sender }) => win(sender).tabs.reader(r.tabId));
  router.handle('tabs:moveToGroup', (r, { sender }) => win(sender).tabs.setTabGroup(r.tabId, r.groupId));
  router.handle('tabs:moveToWorkspace', (r, { sender }) => {
    win(sender).tabs.moveToWorkspace(r.tabId, r.workspaceId);
    workspacesChanged();
  });
  router.handle('tabs:siteInfo', async (r, { sender }) => {
    const w = win(sender);
    const tab = r.tabId ? w.tabs.allTabs().find((t) => t.id === r.tabId) : w.tabs.activeTab();
    if (!tab || !/^https?:/.test(tab.url)) return null;
    const origin = originOf(tab.url);
    const session = w.isPrivate ? ctx.privateSession : ctx.webSession;
    const cookies = await session.cookies.get({ url: origin }).catch(() => []);
    const site = siteOf(tab.url);
    return { origin, security: tab.security, certificate: null, permissions: d.permissions.forOrigin(origin), cookies: cookies.length, zoom: tab.zoom, blocked: tab.blocked, adblockOn: ctx.adblock.enabled(), adblockAllowed: ctx.adblock.allowedOn(site), site };
  });
  router.handle('adblock:setAllowed', (r, { sender }) => {
    const site = r.site.toLowerCase().replace(/^www\./, '');
    if (!/^[a-z0-9.-]+$/.test(site)) throw new Error('Invalid site');
    const list = ctx.settings.get('privacy.adblockAllowlist').filter((x) => x !== site);
    ctx.settings.set('privacy.adblockAllowlist', r.allowed ? [...list, site].slice(-500) : list);
    d.onSettingsChanged('privacy.adblockAllowlist');
    const w = win(sender);
    const active = w.tabs.activeTab();
    if (active && siteOf(active.url) === site) w.tabs.command(active.id, 'reload');
  });
  const adblockStatus = () => {
    const f = join(app.getPath('userData'), 'adblock-engine.bin');
    return { enabled: ctx.adblock.enabled(), ready: ctx.adblock.ready, totalBlocked: ctx.adblock.stats.total, listsUpdated: existsSync(f) ? statSync(f).mtimeMs : null };
  };
  router.handle('adblock:status', () => adblockStatus());
  router.handle('drm:status', () => drmStatus());
  // ── movies ──────────────────────────────────────────────────────────
  const moviesChanged = () => ctx.broadcast('movies:changed', undefined);
  router.handle('movies:catalog', () => ctx.movies.list());
  router.handle('movies:state', () => ctx.movies.state());
  router.handle('movies:playback', (r) => ctx.movies.playback(r.movieId));
  router.handle('movies:subtitle', (r) => ctx.movies.subtitle(r.movieId, r.source, r.name));
  router.handle('movies:setProgress', (r, { sender }) => {
    // Private windows and "Continue watching" switched off leave no trace.
    if (win(sender).isPrivate || !ctx.settings.get('movies.continueWatching')) return;
    ctx.movies.setProgress(r.movieId, r.part, r.position, r.total, r.elapsed);
    moviesChanged();
  });
  router.handle('movies:setListed', (r) => {
    ctx.movies.setListed(r.movieId, r.listed);
    moviesChanged();
  });
  router.handle('movies:forget', (r) => {
    ctx.movies.forgetProgress(r.movieId);
    moviesChanged();
  });
  router.handle('games:playtime', () => {
    const tracked = ctx.playtime.summary();
    const running = ctx.games.runningSince();
    const items: Record<number, { totalMinutes: number; weekMinutes: number; lastPlayed: number | null; sessions: number; runningSince: number | null }> = {};
    let week = 0;
    for (const g of ctx.library.allOfKinds(['game'])) {
      const t = tracked.get(g.id);
      const steamMinutes = Number(g.meta.playtimeMinutes ?? 0);
      const since = running[g.id] ?? null;
      const live = since ? Math.round((Date.now() - since) / 60_000) : 0;
      if (!t && !steamMinutes && !since) continue;
      // Steam's total already includes sessions started from JESTA: take the larger, never the sum.
      const own = (t?.totalMinutes ?? 0) + live;
      const totalMinutes = g.source === 'steam' ? Math.max(steamMinutes, own) : own;
      const weekMinutes = (t?.weekMinutes ?? 0) + live;
      week += weekMinutes;
      items[g.id] = { totalMinutes, weekMinutes, lastPlayed: since ? Date.now() : t?.lastPlayed ?? (g.lastUsed || null), sessions: t?.sessions ?? 0, runningSince: since };
    }
    return { items, weekMinutes: week };
  });
  router.handle('smart:status', () => ctx.embedder.status());
  router.handle('smart:forget', () => {
    ctx.pageMemory.clear();
    ctx.broadcast('smart:changed', undefined);
  });
  // Pages you've read: word matches (always) blended with meaning matches (smart search on).
  router.handle('search:pages', async (r) => {
    if (!ctx.settings.get('search.rememberPages') || !ctx.settings.get('search.includeHistory')) return [];
    const { range, rest } = parseTimeRange(r.text);
    const q = stripFiller(rest) || rest;
    if (q.length < 3 && !range) return [];
    const words = ctx.pageMemory.keyword(q, range, 25);
    let meaning: typeof words = [];
    if (ctx.embedder.ready && q.length >= 3) {
      try {
        const [vec] = await ctx.embedder.embed([q]);
        meaning = ctx.pageMemory.nearest(vec, range, 25).filter((h) => h.score >= 0.32);
      } catch {
        /* smart search unavailable right now: word matches only */
      }
    }
    const maxW = Math.max(1e-6, ...words.map((h) => h.score));
    const merged = new Map<string, { hit: (typeof words)[number]; score: number; why: 'words' | 'meaning' | 'both' }>();
    for (const h of words) merged.set(h.url, { hit: h, score: 0.45 * (h.score / maxW), why: 'words' });
    for (const h of meaning) {
      const m = merged.get(h.url);
      const s = Math.max(0, (h.score - 0.25) / 0.45);
      if (m) {
        m.score += 0.75 * s;
        m.why = 'both';
      } else merged.set(h.url, { hit: h, score: 0.75 * s, why: 'meaning' });
    }
    const ranked = [...merged.values()].sort((a, b) => b.score - a.score);
    // Keep only results reasonably close to the best one, so weak matches don't tag along.
    const top = ranked.filter((x) => x.score >= Math.max(0.12, ranked[0]?.score * 0.6)).slice(0, 8);
    const when = range ? ` · ${range.label}` : '';
    return top.map(({ hit, score, why }) => ({
      id: `page:${hit.url}`,
      category: 'page' as const,
      title: hit.title,
      subtitle: `${hit.url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 60)} · read ${relativeTime(hit.visitedAt)}${when}${why === 'meaning' ? ' · similar meaning' : ''}`,
      icon: { kind: 'favicon' as const, src: null, url: hit.url },
      score: 200 + Math.round(score * 2000) + (looksDescriptive(r.text) ? 1500 : 0),
      action: { type: 'navigate' as const, url: hit.url },
      alt: [{ id: 'open-new-tab' as const, label: 'Open in new tab' }],
      badge: 'Visit',
    }));
  });
  router.handle('adblock:refresh', async () => {
    if (!(await ctx.adblock.refresh())) throw new Error('Couldn’t download the filter lists. Check your internet connection.');
    return adblockStatus();
  });

  // ── groups ──────────────────────────────────────────────────────────
  router.handle('groups:create', (r, { sender }) => win(sender).tabs.createGroup(r.tabIds, r.name, r.color));
  router.handle('groups:update', (r, { sender }) => win(sender).tabs.updateGroup(r.groupId, r));
  router.handle('groups:ungroup', (r, { sender }) => win(sender).tabs.ungroup(r.groupId));
  router.handle('groups:close', (r, { sender }) => win(sender).tabs.closeGroup(r.groupId));

  // ── workspaces ──────────────────────────────────────────────────────
  router.handle('workspaces:list', () => ctx.workspaces.list());
  router.handle('workspaces:create', (r, { sender }) => {
    const w = ctx.workspaces.create(r.name, r.color, r.icon);
    workspacesChanged();
    if (r.activate) activateWorkspace(sender, w.id);
    return w;
  });
  router.handle('workspaces:update', (r) => {
    ctx.workspaces.update(r.workspaceId, r);
    workspacesChanged();
  });
  router.handle('workspaces:duplicate', (r) => {
    for (const w of d.windows()) if (w.tabs.workspaceId === r.workspaceId) w.tabs.flushSave();
    const copy = ctx.workspaces.duplicate(r.workspaceId);
    workspacesChanged();
    return copy;
  });
  router.handle('workspaces:delete', (r) => {
    const all = ctx.workspaces.list();
    if (all.length <= 1) throw new Error('At least one workspace is required');
    const fallback = all.find((w) => w.id !== r.workspaceId)!;
    for (const w of d.windows()) if (!w.isPrivate && w.tabs.workspaceId === r.workspaceId) w.tabs.switchWorkspace(fallback.id);
    ctx.workspaces.delete(r.workspaceId);
    workspacesChanged();
  });
  const activateWorkspace = (sender: Electron.WebContents, workspaceId: string) => {
    const w = win(sender);
    if (w.isPrivate || !ctx.workspaces.get(workspaceId)) return;
    const other = d.windows().find((x) => x !== w && !x.isPrivate && x.tabs.workspaceId === workspaceId);
    if (other) {
      other.focus();
      return;
    }
    w.tabs.switchWorkspace(workspaceId);
    ctx.settings.setState('lastWorkspace', workspaceId);
    workspacesChanged();
  };
  router.handle('workspaces:activate', (r, { sender }) => activateWorkspace(sender, r.workspaceId));
  router.handle('workspaces:reorder', (r) => {
    ctx.workspaces.reorder(r.ids);
    workspacesChanged();
  });

  // ── pins ────────────────────────────────────────────────────────────
  router.handle('pins:list', (r) => ctx.pins.list(r.scope));
  router.handle('pins:add', (r) => {
    if (r.kind === 'web' && !/^(https?|file):/i.test(r.target)) throw new Error('Pinned websites must be http(s) URLs');
    if (['app', 'game', 'file', 'folder'].includes(r.kind) && !ctx.library.get(Number(r.target))) throw new Error('Unknown library item');
    if (r.kind === 'media' && !/^(track|playlist|album|saved):/.test(r.target)) throw new Error('Unknown music pin');
    const pin = ctx.pins.add(r.scope, r.kind, r.target, r.title, r.icon ?? null);
    ctx.broadcast('pins:changed', { scope: r.scope });
    return pin;
  });
  router.handle('pins:setAutostart', (r) => {
    const scope = ctx.pins.scopeOf(r.pinId);
    if (!scope || scope === 'home') throw new Error('Only workspace pins can open automatically');
    ctx.pins.setAutostart(r.pinId, r.on);
    ctx.broadcast('pins:changed', { scope });
  });
  router.handle('pins:remove', (r) => {
    const scope = ctx.pins.scopeOf(r.pinId);
    ctx.pins.remove(r.pinId);
    if (scope) ctx.broadcast('pins:changed', { scope });
  });
  router.handle('pins:reorder', (r) => {
    ctx.pins.reorder(r.scope, r.ids);
    ctx.broadcast('pins:changed', { scope: r.scope });
  });
  router.handle('pins:rename', (r) => {
    const scope = ctx.pins.scopeOf(r.pinId);
    ctx.pins.rename(r.pinId, r.title);
    if (scope) ctx.broadcast('pins:changed', { scope });
  });

  // ── bookmarks ───────────────────────────────────────────────────────
  const bmChanged = () => ctx.broadcast('bookmarks:changed', undefined);
  router.handle('bookmarks:list', () => ctx.bookmarks.list());
  router.handle('bookmarks:add', (r) => {
    const b = ctx.bookmarks.add({ kind: r.kind, title: r.title, url: r.url, parentId: r.parentId, favicon: r.favicon });
    bmChanged();
    return b;
  });
  router.handle('bookmarks:update', (r) => {
    ctx.bookmarks.update(r.bookmarkId, r);
    bmChanged();
  });
  router.handle('bookmarks:move', (r) => {
    ctx.bookmarks.move(r.bookmarkId, r.parentId, r.index);
    bmChanged();
  });
  router.handle('bookmarks:remove', (r) => {
    ctx.bookmarks.remove(r.bookmarkId);
    bmChanged();
  });
  router.handle('bookmarks:toggleCurrent', (r, { sender }) => {
    const w = win(sender);
    const tab = r.tabId ? w.tabs.allTabs().find((t) => t.id === r.tabId) : w.tabs.activeTab();
    if (!tab || !/^(https?|file):/.test(tab.url)) return false;
    const existing = ctx.bookmarks.findByUrl(tab.url);
    if (existing) {
      ctx.bookmarks.remove(existing.id);
      bmChanged();
      toast('info', 'Bookmark removed', tab.title);
      return false;
    }
    ctx.bookmarks.add({ title: tab.title || tab.url, url: tab.url, favicon: tab.favicon });
    bmChanged();
    toast('success', 'Bookmarked', tab.title);
    return true;
  });
  const pwChanged = () => ctx.broadcast('passwords:changed', undefined);
  router.handle('passwords:status', () => ({ available: ctx.passwords.available(), count: ctx.passwords.list().length }));
  router.handle('passwords:list', () => ctx.passwords.list());
  router.handle('passwords:reveal', (r) => {
    const p = ctx.passwords.reveal(r.id);
    if (p === null) throw new Error('That password no longer exists.');
    return p;
  });
  router.handle('passwords:update', (r) => {
    ctx.passwords.update(r.id, r);
    pwChanged();
  });
  router.handle('passwords:remove', (r) => {
    ctx.passwords.remove(r.id);
    pwChanged();
  });
  router.handle('passwords:respond', (r) => {
    const res = d.passwordBridge.respond(r.tabId, r.action);
    if (res) pwChanged();
  });
  router.handle('passwords:never', () => ctx.passwords.neverList());
  router.handle('passwords:allowSaving', (r) => {
    ctx.passwords.setNever(r.origin, false);
    pwChanged();
  });
  router.handle('passwords:importCsv', async (_r, { sender }) => {
    const res = await dialog.showOpenDialog(win(sender).win, { title: 'Import passwords (CSV)', filters: [{ name: 'Passwords CSV', extensions: ['csv'] }], properties: ['openFile'] });
    if (res.canceled || !res.filePaths[0]) return null;
    const out = ctx.passwords.importCsv(readFileSync(res.filePaths[0], 'utf8'));
    pwChanged();
    return out;
  });
  router.handle('import:sources', () => detectSources().map(({ id, browserName, profileName, bookmarks, history }) => ({ id, browserName, profileName, bookmarks, history })));
  router.handle('import:run', (r) => {
    const src = detectSources().find((s) => s.id === r.sourceId);
    if (!src) throw new Error('That browser profile is no longer on this PC.');
    let data;
    try {
      data = readSource(src, r);
    } catch (e) {
      throw new Error(`Couldn’t read ${src.browserName}’s data (${(e as Error).message}). Try closing ${src.browserName} and importing again.`);
    }
    const label = `Imported from ${src.browserName}${src.profileName && src.profileName !== 'Default profile' ? ` (${src.profileName})` : ''}`;
    const bookmarks = data.bookmarks.length ? ctx.bookmarks.importTree(label, data.bookmarks) : 0;
    const history = data.history.length ? ctx.history.importVisits(data.history) : 0;
    if (bookmarks) ctx.broadcast('bookmarks:changed', undefined);
    if (history) ctx.broadcast('history:changed', undefined);
    return { bookmarks, history };
  });
  router.handle('bookmarks:import', async (_r, { sender }) => {
    const res = await dialog.showOpenDialog(win(sender).win, { title: 'Import bookmarks', properties: ['openFile'], filters: [{ name: 'Bookmark files', extensions: ['html', 'htm'] }] });
    if (res.canceled || !res.filePaths[0]) return 0;
    const st = statSync(res.filePaths[0]);
    if (st.size > 30 * 1024 * 1024) throw new Error('File is too large');
    const n = ctx.bookmarks.importNetscape(readFileSync(res.filePaths[0], 'utf8'));
    bmChanged();
    toast('success', `Imported ${n} bookmark${n === 1 ? '' : 's'}`);
    return n;
  });
  router.handle('bookmarks:export', async (_r, { sender }) => {
    const res = await dialog.showSaveDialog(win(sender).win, { title: 'Export bookmarks', defaultPath: `jesta-bookmarks-${new Date().toISOString().slice(0, 10)}.html`, filters: [{ name: 'HTML', extensions: ['html'] }] });
    if (res.canceled || !res.filePath) return null;
    writeFileSync(res.filePath, ctx.bookmarks.exportNetscape(), 'utf8');
    toast('success', 'Bookmarks exported', basename(res.filePath));
    return res.filePath;
  });

  // ── history ─────────────────────────────────────────────────────────
  router.handle('history:query', (r) => ctx.history.query(r.text, r.before, r.limit));
  router.handle('history:remove', (r) => {
    ctx.history.remove(r.ids);
    ctx.pageMemory.pruneToHistory();
    ctx.broadcast('history:changed', undefined);
  });
  router.handle('history:clear', (r) => {
    ctx.history.clear(r.sinceMs);
    ctx.pageMemory.clear(r.sinceMs);
    ctx.broadcast('history:changed', undefined);
  });

  // ── downloads ───────────────────────────────────────────────────────
  router.handle('downloads:list', () => d.downloads.list());
  router.handle('downloads:action', (r) => d.downloads.action(r.downloadId, r.action));
  router.handle('downloads:clear', () => d.downloads.clearFinished());
  router.handle('downloads:openFolder', async () => {
    const dir = d.downloads.directory();
    mkdirSync(dir, { recursive: true });
    const err = await shell.openPath(dir);
    if (err) throw new Error(err);
  });

  // ── search ──────────────────────────────────────────────────────────
  router.handle('search:query', (r) => ctx.search.query(r.text, r.scope, r.limit));
  router.handle('search:recent', () => ctx.search.recentQueries());
  router.handle('search:suggest', (r) => {
    const t = r.text.trim();
    if (!t) return [];
    return ctx.history.urlStats(t, 6).map((h) => ({ text: h.url, kind: 'history' as const }));
  });
  router.handle('search:webSuggest', async (r, { sender }) => {
    const t = r.text.trim();
    if (!t || !ctx.settings.get('browser.searchSuggestions') || win(sender).tabs.isPrivate) return [];
    return fetchSuggestions(t, ctx.settings.get('search.web.region'));
  });
  router.handle('tabs:allowHttp', (r, { sender }) => win(sender).tabs.allowHttp(r.tabId));
  router.handle('search:execute', async (r, { sender }) => {
    const action = actionSchema.parse(r.action) as ResultAction;
    ctx.search.recordPick(r.query, r.resultId);
    const w = win(sender);
    const mod = r.modifier ?? 'none';
    switch (action.type) {
      case 'navigate':
        if (mod === 'newTab') w.tabs.create({ url: action.url });
        else openInCurrentOrNew(w, action.url);
        w.send('surface', { surface: 'browser' });
        break;
      case 'search-web': {
        const engine = ctx.search.engines().find((e) => e.id === action.engineId) ?? ctx.search.engines()[0];
        const url = searchUrlFor(ctx.settings, engine, action.query);
        if (mod === 'newTab') w.tabs.create({ url });
        else openInCurrentOrNew(w, url);
        w.send('surface', { surface: 'browser' });
        break;
      }
      case 'launch-item': {
        const item = ctx.library.get(action.itemId);
        if (!item) throw new Error('Item no longer exists');
        if (mod === 'reveal') return revealItem(item);
        if (mod === 'copyPath') return clipboard.writeText(item.path);
        await openLibraryItem(w, item.id);
        break;
      }
      case 'activate-tab':
        if (w.tabs.hasTab(action.tabId)) {
          w.tabs.activate(action.tabId);
          w.send('surface', { surface: 'browser' });
        }
        break;
      case 'activate-workspace':
        activateWorkspace(sender, action.workspaceId);
        break;
      default:
        // play-track, play-album, command, open-setting, copy and play-* are executed by the renderer.
        break;
    }
  });

  /** Reuse the active tab if it is an empty new-tab page; otherwise open a new tab. */
  const openInCurrentOrNew = (w: JestaWindow, url: string) => {
    const active = w.tabs.activeTab();
    if (active && active.url === NEW_TAB_URL) w.tabs.navigate(active.id, url);
    else w.tabs.create({ url });
  };

  const openLibraryItem = async (w: JestaWindow, itemId: number): Promise<boolean> => {
    const item = ctx.library.get(itemId);
    if (!item) return false;
    const r = await launchItem(item);
    if (r.openInBrowser) {
      openInCurrentOrNew(w, r.openInBrowser);
      w.send('surface', { surface: 'browser' });
    }
    if (!r.ok) {
      toast('error', `Couldn’t open ${item.name}`, r.error);
      return false;
    }
    ctx.library.recordUse(item.id);
    ctx.search.invalidate();
    ctx.broadcast('library:changed', { kinds: [item.kind] });
    if (item.kind === 'game') ctx.games.started(item);
    return true;
  };

  // ── library ─────────────────────────────────────────────────────────
  const libChanged = (kinds: string[]) => {
    ctx.search.invalidate();
    ctx.broadcast('library:changed', { kinds });
  };
  router.handle('library:query', (r) => ctx.library.query(r, ctx.settings.get('library.showHidden')));
  router.handle('library:stats', () => ctx.library.stats());
  router.handle('library:get', (r) => ctx.library.get(r.itemId));
  router.handle('library:open', (r, { sender }) => openLibraryItem(win(sender), r.itemId));
  router.handle('library:reveal', (r) => {
    const item = ctx.library.get(r.itemId);
    if (item) revealItem(item);
  });
  router.handle('library:setFavorite', (r) => {
    ctx.library.setFavorite(r.itemId, r.favorite);
    libChanged([ctx.library.get(r.itemId)?.kind ?? 'file']);
  });
  router.handle('library:setHidden', (r) => {
    ctx.library.setHidden(r.itemId, r.hidden);
    libChanged([ctx.library.get(r.itemId)?.kind ?? 'file']);
  });
  router.handle('library:addCustom', (r) => {
    let name = r.name?.trim() ?? '';
    if (r.kind === 'web') {
      if (!/^https?:\/\//i.test(r.path)) throw new Error('Web shortcuts need an http(s) address');
      const id = ctx.library.upsert({ uid: `web:${newId()}`, kind: 'web', source: 'manual', name: name || new URL(r.path).hostname, path: r.path });
      libChanged(['web']);
      return ctx.library.get(id)!;
    }
    if (!existsSync(r.path)) throw new Error('That path does not exist');
    const st = statSync(r.path);
    const ext = extname(r.path).slice(1).toLowerCase();
    const kind = st.isDirectory() ? 'folder' : r.kind === 'app' || ext === 'exe' || ext === 'lnk' ? 'app' : r.kind === 'shortcut' ? 'shortcut' : 'file';
    name ||= basename(r.path, kind === 'app' ? extname(r.path) : '');
    const id = ctx.library.upsert({
      uid: `manual:${r.path.toLowerCase()}`, kind, source: 'manual', name, path: r.path, ext, category: kind === 'folder' ? null : categoryForExt(ext),
      size: st.isDirectory() ? 0 : st.size, mtime: Math.floor(st.mtimeMs), meta: r.args ? { args: r.args } : {},
    });
    libChanged([kind]);
    return ctx.library.get(id)!;
  });
  router.handle('library:remove', (r) => {
    const item = ctx.library.get(r.itemId);
    ctx.library.remove(r.itemId);
    ctx.pins.removeForItem(r.itemId);
    ctx.broadcast('pins:changed', { scope: '*' });
    libChanged([item?.kind ?? 'file']);
  });
  router.handle('library:rename', (r) => {
    ctx.library.rename(r.itemId, r.name);
    libChanged([ctx.library.get(r.itemId)?.kind ?? 'file']);
  });
  router.handle('library:roots', () => ctx.library.roots());
  router.handle('library:addRoot', (r) => {
    if (!existsSync(r.path) || !statSync(r.path).isDirectory()) throw new Error('Folder not found');
    const root = ctx.library.addRoot(r.path, r.kind);
    ctx.indexer.scan([root.id]);
    return root;
  });
  router.handle('library:removeRoot', (r) => {
    ctx.indexer.cancelRoot(r.rootId);
    ctx.library.removeRoot(r.rootId);
    libChanged(['file', 'folder']);
    ctx.broadcast('media:changed', undefined);
  });
  router.handle('library:setRootEnabled', (r) => {
    ctx.library.setRootEnabled(r.rootId, r.enabled);
    if (r.enabled) ctx.indexer.scan([r.rootId]);
    else ctx.indexer.cancelRoot(r.rootId);
  });
  router.handle('library:rescan', (r) => ctx.indexer.scan(r.rootId ? [r.rootId] : undefined));
  router.handle('library:pauseScan', (r) => ctx.indexer.setPaused(r.paused));
  router.handle('library:progress', () => ctx.indexer.getProgress());
  router.handle('library:icon', (r) => `jesta-media://icon/${r.itemId}`);

  router.handle('collections:list', (r) => ctx.library.collections(r.scope));
  router.handle('collections:create', (r) => ctx.library.createCollection(r.name, r.scope));
  router.handle('collections:rename', (r) => ctx.library.renameCollection(r.collectionId, r.name));
  router.handle('collections:delete', (r) => ctx.library.deleteCollection(r.collectionId));
  router.handle('collections:addItem', (r) => {
    ctx.library.addToCollection(r.collectionId, r.itemId);
    libChanged(['collection']);
  });
  router.handle('collections:removeItem', (r) => {
    ctx.library.removeFromCollection(r.collectionId, r.itemId);
    libChanged(['collection']);
  });

  // ── apps & games ────────────────────────────────────────────────────
  router.handle('apps:refresh', async () => {
    const n = await discoverApps(ctx);
    libChanged(['app']);
    return n;
  });
  router.handle('games:list', () => ctx.library.allOfKinds(['game'], ctx.settings.get('library.showHidden')));
  router.handle('games:refresh', async () => {
    const n = await discoverGames(ctx);
    libChanged(['game']);
    return n;
  });
  router.handle('games:addManual', (r) => {
    if (!existsSync(r.path)) throw new Error('Executable not found');
    const ext = extname(r.path).slice(1).toLowerCase();
    if (!['exe', 'lnk', 'url', 'bat', 'cmd'].includes(ext)) throw new Error('Choose an .exe, .lnk or .url file');
    const id = ctx.library.upsert({ uid: `game:manual:${r.path.toLowerCase()}`, kind: 'game', source: 'manual', name: r.name, path: r.path, ext, meta: { args: r.args ?? '', installed: true } });
    libChanged(['game']);
    return ctx.library.get(id)!;
  });
  router.handle('games:update', async (r, { sender }) => {
    const item = ctx.library.get(r.itemId);
    if (!item || item.kind !== 'game') throw new Error('Game not found');
    if (r.name) ctx.library.rename(item.id, r.name);
    if (r.args !== undefined) ctx.library.patchMeta(item.id, { args: r.args });
    if (r.clearCover) ctx.library.patchMeta(item.id, { customCover: null });
    if (r.pickCover) {
      const res = await dialog.showOpenDialog(win(sender).win, { title: 'Choose cover artwork', properties: ['openFile'], filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp'] }] });
      if (!res.canceled && res.filePaths[0]) ctx.library.patchMeta(item.id, { customCover: res.filePaths[0] });
    }
    libChanged(['game']);
  });
  router.handle('games:activity', () => ctx.games.states());
  router.handle('games:steamStatus', () => steamStatus(ctx));

  // ── media ───────────────────────────────────────────────────────────
  const mediaChanged = () => ctx.broadcast('media:changed', undefined);
  router.handle('media:tracks', (r) => ctx.media.tracks(r));
  router.handle('media:albums', (r) => ctx.media.albums(r.artist));
  router.handle('media:artists', () => ctx.media.artists());
  router.handle('media:playlists', () => ctx.media.playlists());
  router.handle('media:createPlaylist', (r) => {
    const p = ctx.media.createPlaylist(r.name, r.trackIds);
    mediaChanged();
    return p;
  });
  router.handle('media:renamePlaylist', (r) => {
    ctx.media.renamePlaylist(r.playlistId, r.name);
    mediaChanged();
  });
  router.handle('media:deletePlaylist', (r) => {
    ctx.media.deletePlaylist(r.playlistId);
    mediaChanged();
  });
  router.handle('media:addToPlaylist', (r) => {
    ctx.media.addToPlaylist(r.playlistId, r.trackIds);
    mediaChanged();
  });
  router.handle('media:removeFromPlaylist', (r) => {
    ctx.media.removeFromPlaylist(r.playlistId, r.trackId);
    mediaChanged();
  });
  router.handle('media:setFavorite', (r) => {
    ctx.media.setFavorite(r.trackId, r.favorite);
    mediaChanged();
  });
  router.handle('media:recordPlay', (r) => ctx.media.recordPlay(r.trackId));
  router.handle('media:getPlayback', () => ctx.settings.getState('playback', null));
  router.handle('media:savePlayback', (r) => ctx.settings.setState('playback', r));
  router.handle('media:reveal', (r) => {
    const t = ctx.media.get(r.trackId);
    if (t && existsSync(t.path)) shell.showItemInFolder(t.path);
  });

  // ── permissions & privacy ───────────────────────────────────────────
  router.handle('permissions:respond', (r) => d.permissions.respond(r.requestId, r.allow, r.remember));
  router.handle('permissions:list', () => d.permissions.list());
  router.handle('permissions:clear', (r) => d.permissions.clear(r.origin, r.permission));
  router.handle('privacy:clearData', async (r) => {
    if (r.cache) await ctx.webSession.clearCache();
    if (r.cookies) await ctx.webSession.clearStorageData({ storages: ['cookies', 'localstorage', 'indexdb', 'serviceworkers', 'cachestorage', 'shadercache', 'filesystem'] });
    if (r.history) {
      ctx.history.clear();
      ctx.db.run('DELETE FROM search_history');
      ctx.db.run('DELETE FROM closed_tabs');
      ctx.broadcast('history:changed', undefined);
    }
    if (r.downloads) d.downloads.clearFinished();
    toast('success', 'Browsing data cleared');
  });

  // ── extensions (unpacked, Electron-supported subset) ────────────────
  router.handle('extensions:list', () => {
    const loaded = new Map(ctx.webSession.extensions.getAllExtensions().map((e) => [e.id, e]));
    return ctx.db.all<{ id: string; path: string; name: string; enabled: number }>('SELECT * FROM extensions ORDER BY name').map((r) => ({
      id: r.id, name: r.name, path: r.path, enabled: !!r.enabled && loaded.has(r.id), version: loaded.get(r.id)?.version ?? '',
    }));
  });
  router.handle('extensions:load', async (_r, { sender }) => {
    const res = await dialog.showOpenDialog(win(sender).win, { title: 'Load unpacked extension (folder containing manifest.json)', properties: ['openDirectory'] });
    if (res.canceled || !res.filePaths[0]) return null;
    try {
      const ext = await ctx.webSession.extensions.loadExtension(res.filePaths[0], { allowFileAccess: false });
      ctx.db.run('INSERT INTO extensions(id, path, name, enabled) VALUES (?,?,?,1) ON CONFLICT(id) DO UPDATE SET path = excluded.path, name = excluded.name, enabled = 1', ext.id, ext.path, ext.name);
      toast('success', `Loaded ${ext.name}`, 'Electron supports a subset of Chrome extension APIs.');
      return { id: ext.id, name: ext.name, version: ext.version, path: ext.path, enabled: true };
    } catch (e) {
      toast('error', 'Extension failed to load', (e as Error).message);
      return null;
    }
  });
  router.handle('extensions:remove', (r) => {
    try {
      ctx.webSession.extensions.removeExtension(r.extensionId);
    } catch {
      /* not loaded */
    }
    ctx.db.run('DELETE FROM extensions WHERE id = ?', r.extensionId);
  });

  // ── native menus (render above web content) ─────────────────────────
  router.handle('menu:tab', (r, { sender }) => {
    const w = win(sender);
    const tab = w.tabs.allTabs().find((t) => t.id === r.tabId);
    if (!tab) return;
    const state = w.tabs.state();
    const others = ctx.workspaces.list().filter((x) => x.id !== state.workspaceId);
    const items: MenuItemConstructorOptions[] = [
      { label: 'New tab to the right', click: () => w.tabs.create({ index: state.tabs.findIndex((t) => t.id === tab.id) + 1 }) },
      { type: 'separator' },
      { label: 'Reload', click: () => w.tabs.command(tab.id, 'reload') },
      { label: 'Duplicate', click: () => w.tabs.duplicate(tab.id) },
      { label: tab.pinned ? 'Unpin' : 'Pin', click: () => w.tabs.pin(tab.id, !tab.pinned) },
      { label: tab.muted ? 'Unmute site' : 'Mute site', click: () => w.tabs.command(tab.id, 'toggleMute') },
      { type: 'separator' },
      {
        label: 'Add to group',
        enabled: !tab.pinned,
        submenu: [
          { label: 'New group', click: () => w.tabs.createGroup([tab.id]) },
          ...(state.groups.length ? [{ type: 'separator' as const }] : []),
          ...state.groups.map((g) => ({ label: g.name || 'Unnamed group', type: 'radio' as const, checked: tab.groupId === g.id, click: () => w.tabs.setTabGroup(tab.id, g.id) })),
        ],
      },
      ...(tab.groupId ? [{ label: 'Remove from group', click: () => w.tabs.setTabGroup(tab.id, null) }] : []),
      ...(!w.isPrivate && others.length
        ? [{ label: 'Move to workspace', submenu: others.map((ws) => ({ label: ws.name, click: () => { w.tabs.moveToWorkspace(tab.id, ws.id); workspacesChanged(); } })) }]
        : []),
      { type: 'separator' },
      ...(/^https?:/.test(tab.url)
        ? [
            { label: 'Copy link', click: () => clipboard.writeText(tab.url) },
            { label: ctx.bookmarks.findByUrl(tab.url) ? 'Remove bookmark' : 'Bookmark tab', click: () => {
              const ex = ctx.bookmarks.findByUrl(tab.url);
              if (ex) ctx.bookmarks.remove(ex.id);
              else ctx.bookmarks.add({ title: tab.title, url: tab.url, favicon: tab.favicon });
              ctx.broadcast('bookmarks:changed', undefined);
            } },
            { label: 'Pin to Home', click: () => { ctx.pins.add('home', 'web', tab.url, tab.title || tab.url, tab.favicon); ctx.broadcast('pins:changed', { scope: 'home' }); } },
            ...(!w.isPrivate ? [{ label: 'Pin to this workspace', click: () => { ctx.pins.add(state.workspaceId, 'web', tab.url, tab.title || tab.url, tab.favicon); ctx.broadcast('pins:changed', { scope: state.workspaceId }); } }] : []),
            { type: 'separator' as const },
          ]
        : []),
      { label: 'Close', accelerator: 'Ctrl+W', registerAccelerator: false, click: () => w.tabs.close(tab.id) },
      { label: 'Close other tabs', click: () => w.tabs.closeOthers(tab.id) },
      { label: 'Close tabs to the right', click: () => w.tabs.closeToRight(tab.id) },
      { type: 'separator' },
      { label: 'Reopen closed tab', accelerator: 'Ctrl+Shift+T', registerAccelerator: false, enabled: state.closedCount > 0, click: () => w.tabs.reopenClosed() },
    ];
    Menu.buildFromTemplate(items).popup({ window: w.win });
  });

  router.handle('menu:browser', (r, { sender }) => {
    const w = win(sender);
    const tab = w.tabs.activeTab();
    const isWeb = !!tab && /^(https?|file):/.test(tab.url);
    const nav = (surface: string) => () => w.send('surface', { surface: surface as never });
    const acc = (a: string) => ({ accelerator: a, registerAccelerator: false });
    const items: MenuItemConstructorOptions[] = [
      { label: 'New tab', ...acc('Ctrl+T'), click: () => { w.tabs.create(); w.send('surface', { surface: 'browser' }); } },
      { label: 'New window', ...acc('Ctrl+N'), click: () => d.openWindow({ private: false }) },
      { label: 'New private window', ...acc('Ctrl+Shift+N'), click: () => d.openWindow({ private: true }) },
      { type: 'separator' },
      { label: 'Zoom', enabled: isWeb, submenu: [
        { label: 'Zoom in', ...acc('Ctrl+='), click: () => w.tabs.command(undefined, 'zoomIn') },
        { label: 'Zoom out', ...acc('Ctrl+-'), click: () => w.tabs.command(undefined, 'zoomOut') },
        { label: `Reset (${Math.round((tab?.zoom ?? 1) * 100)}%)`, ...acc('Ctrl+0'), click: () => w.tabs.command(undefined, 'zoomReset') },
      ] },
      { label: 'Find on page…', ...acc('Ctrl+F'), enabled: isWeb, click: () => w.send('shortcut', { action: 'page.find' }) },
      { label: 'Reader view', ...acc('Ctrl+Alt+R'), enabled: isWeb, click: () => w.send('shortcut', { action: 'page.reader' }) },
      { label: 'Print…', ...acc('Ctrl+P'), enabled: isWeb, click: () => w.tabs.command(undefined, 'print') },
      { label: 'Save page as…', enabled: isWeb, click: () => w.tabs.command(undefined, 'savePage') },
      { label: 'Fullscreen', ...acc('F11'), click: () => w.win.setFullScreen(!w.win.isFullScreen()) },
      { type: 'separator' },
      { label: 'History', ...acc('Ctrl+H'), click: nav('history') },
      { label: 'Downloads', ...acc('Ctrl+J'), click: nav('downloads') },
      { label: 'Bookmarks', ...acc('Ctrl+Shift+O'), click: nav('bookmarks') },
      { type: 'separator' },
      { label: 'Developer tools', ...acc('F12'), enabled: isWeb, click: () => w.tabs.command(undefined, 'devtools') },
      { label: 'View page source', enabled: isWeb, click: () => w.tabs.command(undefined, 'viewSource') },
      { type: 'separator' },
      { label: 'Settings', ...acc('Ctrl+,'), click: nav('settings') },
      { label: 'About JESTA', click: () => dialog.showMessageBox(w.win, { type: 'info', title: 'About JESTA', message: `JESTA ${app.getVersion()}`, detail: `A universal desktop browser.\n\nElectron ${process.versions.electron}\nChromium ${process.versions.chrome}\nNode ${process.versions.node}` }) },
      { type: 'separator' },
      { label: 'Exit', click: () => app.quit() },
    ];
    Menu.buildFromTemplate(items).popup({ window: w.win, x: Math.round(r.x), y: Math.round(r.y) });
  });

  // ── streamed music ─────────────────────────────────────────────────
  // Tracks the renderer may act on are looked up here, never taken from the renderer.
  const seen = new Map<number, Track>();
  const remember = (ts: Track[]) => {
    const saved = ctx.streaming.savedIds();
    for (const t of ts) {
      seen.set(t.id, t);
      t.favorite = saved.has(t.id);
    }
    while (seen.size > 5000) seen.delete(seen.keys().next().value as number);
    return ts;
  };
  const friendly = (e: unknown): never => {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(/fetch failed|timeout|aborted|ENOTFOUND|ECONN/i.test(msg) ? 'Couldn’t reach the music service. Check your internet connection.' : msg);
  };
  router.handle('music:trending', (r) => ctx.streaming.trending(r.genre).then(remember, friendly));
  router.handle('music:search', (r) => ctx.streaming.searchTracks(r.query).then(remember, friendly));
  router.handle('radio:top', () => ctx.streaming.topStations().then(remember, friendly));
  router.handle('radio:search', (r) => ctx.streaming.searchStations(r).then(remember, friendly));
  router.handle('radio:played', (r) => ctx.streaming.reportStationPlay(r.stationId));
  router.handle('music:saved', () => remember(ctx.streaming.saved()));
  router.handle('music:setSaved', (r) => {
    const t = seen.get(r.trackId) ?? ctx.streaming.saved().find((x) => x.id === r.trackId);
    if (!t) throw new Error('That track is no longer available.');
    ctx.streaming.setSaved(t, r.saved);
    t.favorite = r.saved;
    ctx.broadcast('music:savedChanged', undefined);
  });
}
