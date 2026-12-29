// TabManager: owns every browser tab of one JESTA window.
// Each live tab is a WebContentsView managed by the main process (no iframes). Only the
// active tab's view is attached to the window; background tabs keep their WebContents alive
// until discarded for memory, and restored tabs start discarded (lazy) until first activated.

import { BrowserWindow, WebContentsView, dialog, shell, type Session, type WebContents, type Input, type Rectangle } from 'electron';
import type { AppContext } from '../context';
import { newId } from '../services/ids';
import type { StoredTab } from '../services/workspaces';
import { fetchFavicon } from './favicons';
import { showPageMenu } from './pagemenu';
import { compactGroups, cycleIndex, insertionIndex, moveTab, nextActiveAfterClose, normaliseOrder } from './tablist';
import { classifyInput, isAllowedScheme, originOf } from '../../shared/omnibox';
import { parseResultsUrl, resultsCss } from '../../shared/jesta-search';
import { searchTheme, searchUrlFor, usingJestaSearch } from '../services/web-search';
import { accelFromInput, resolveShortcuts, PAGE_PASSTHROUGH } from '../../shared/shortcuts';
import type { SecurityState, TabGroup, TabState, WindowTabsState, Rect } from '../../shared/types';
import { READER_SCRIPT } from './reader';

export const NEW_TAB_URL = 'jesta://home';
const GROUP_COLORS = ['#E2A55B', '#8FB79A', '#7FA8E8', '#A39BEF', '#E5909E', '#6CC4C0'];

interface Tab {
  id: string;
  workspaceId: string;
  view: WebContentsView | null;
  url: string;
  title: string;
  favicon: string | null;
  pinned: boolean;
  groupId: string | null;
  openerId: string | null;
  zoom: number;
  loading: boolean;
  audible: boolean;
  muted: boolean;
  lastAccessed: number;
  error: TabState['error'];
  crashed: boolean;
}

export interface TabManagerOptions {
  window: BrowserWindow;
  ctx: AppContext;
  isPrivate: boolean;
  workspaceId: string;
  onShortcut: (action: string) => void;
  onFullscreen: (fs: boolean) => void;
  openWindow: (opts: { private: boolean }) => void;
}

export class TabManager {
  readonly isPrivate: boolean;
  workspaceId: string;
  private tabs: Tab[] = [];
  private groups: TabGroup[] = [];
  private activeId: string | null = null;
  private attached: WebContentsView | null = null;
  private bounds: Rectangle = { x: 0, y: 0, width: 0, height: 0 };
  private visible = true;
  private saveTimer: NodeJS.Timeout | null = null;
  private emitTimer: NodeJS.Timeout | null = null;
  private discardTimer: NodeJS.Timeout;
  private shortcutMap: Map<string, string>;
  private privateClosed: { url: string; title: string; position: number }[] = [];
  private disposed = false;

  constructor(private o: TabManagerOptions) {
    this.isPrivate = o.isPrivate;
    this.workspaceId = o.workspaceId;
    this.shortcutMap = resolveShortcuts(o.ctx.settings.get('shortcuts.overrides'));
    this.discardTimer = setInterval(() => this.discardIdle(), 60_000);
    if (!this.isPrivate) this.loadWorkspace(o.workspaceId);
  }

  private get ctx(): AppContext {
    return this.o.ctx;
  }

  private get session(): Session {
    return this.isPrivate ? this.ctx.privateSession : this.ctx.webSession;
  }

  refreshShortcuts(): void {
    this.shortcutMap = resolveShortcuts(this.ctx.settings.get('shortcuts.overrides'));
  }

  // ── workspace switching ───────────────────────────────────────────────
  private loadWorkspace(workspaceId: string): void {
    this.workspaceId = workspaceId;
    const stored = this.ctx.workspaces.tabs(workspaceId);
    this.groups = this.ctx.workspaces.groups(workspaceId);
    this.tabs = stored.map((s) => this.fromStored(s));
    const active = this.ctx.workspaces.activeTabId(workspaceId);
    this.activeId = this.tabs.find((t) => t.id === active)?.id ?? this.tabs[0]?.id ?? null;
  }

  private fromStored(s: StoredTab): Tab {
    return {
      id: s.id, workspaceId: s.workspaceId, view: null, url: s.url, title: s.title, favicon: s.favicon, pinned: s.pinned, groupId: s.groupId,
      openerId: null, zoom: s.zoom || 1, loading: false, audible: false, muted: false, lastAccessed: s.lastAccessed, error: null, crashed: false,
    };
  }

  /** Switch this window to a different workspace: persist current tabs, release their views, load the target's. */
  switchWorkspace(workspaceId: string): void {
    if (this.isPrivate || workspaceId === this.workspaceId) return;
    this.flushSave();
    this.detach();
    for (const t of this.tabs) this.destroyView(t);
    this.loadWorkspace(workspaceId);
    this.ctx.workspaces.touch(workspaceId);
    if (!this.tabs.length) this.create({ url: NEW_TAB_URL });
    else this.activate(this.activeId ?? this.tabs[0].id);
    this.emitState(true);
  }

  // ── state ─────────────────────────────────────────────────────────────
  state(): WindowTabsState {
    return {
      windowId: this.o.window.id,
      private: this.isPrivate,
      workspaceId: this.isPrivate ? 'private' : this.workspaceId,
      activeTabId: this.activeId,
      tabs: this.tabs.map((t) => this.tabState(t)),
      groups: this.groups,
      closedCount: this.isPrivate ? this.privateClosed.length : this.ctx.workspaces.closedCount(this.workspaceId),
    };
  }

  private tabState(t: Tab): TabState {
    const wc = t.view?.webContents;
    return {
      id: t.id,
      workspaceId: t.workspaceId,
      url: t.url,
      title: t.title,
      favicon: t.favicon,
      pinned: t.pinned,
      groupId: t.groupId,
      loading: t.loading,
      canGoBack: !!wc && !wc.isDestroyed() && wc.navigationHistory.canGoBack(),
      canGoForward: !!wc && !wc.isDestroyed() && wc.navigationHistory.canGoForward(),
      audible: t.audible,
      muted: t.muted,
      zoom: t.zoom,
      security: securityOf(t.url),
      discarded: !t.view,
      blocked: wc && !wc.isDestroyed() ? this.ctx.adblock.stats.perTab.get(wc.id) ?? 0 : 0,
      private: this.isPrivate,
      error: t.error,
      crashed: t.crashed,
    };
  }

  allTabs(): TabState[] {
    return this.tabs.map((t) => this.tabState(t));
  }

  activeTab(): TabState | null {
    const t = this.tabs.find((x) => x.id === this.activeId);
    return t ? this.tabState(t) : null;
  }

  activeWebContents(): WebContents | null {
    const t = this.tabs.find((x) => x.id === this.activeId);
    return t?.view && !t.view.webContents.isDestroyed() ? t.view.webContents : null;
  }

  hasTab(id: string): boolean {
    return this.tabs.some((t) => t.id === id);
  }

  ownsWebContents(wc: WebContents): string | null {
    return this.tabs.find((t) => t.view?.webContents === wc)?.id ?? null;
  }

  private emitState(immediate = false): void {
    if (this.disposed) return;
    const send = () => {
      this.emitTimer = null;
      if (!this.o.window.isDestroyed()) this.o.window.webContents.send('tabs:state', this.state());
    };
    if (immediate) {
      if (this.emitTimer) clearTimeout(this.emitTimer);
      send();
    } else if (!this.emitTimer) this.emitTimer = setTimeout(send, 40);
  }

  private scheduleSave(): void {
    if (this.isPrivate) return;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.flushSave(), 600);
  }

  flushSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    if (this.isPrivate || this.disposed) return;
    const stored: StoredTab[] = this.tabs
      .filter((t) => t.url)
      .map((t, i) => ({ id: t.id, workspaceId: this.workspaceId, url: t.url, title: t.title, favicon: t.favicon, position: i, pinned: t.pinned, groupId: t.groupId, zoom: t.zoom, lastAccessed: t.lastAccessed }));
    this.ctx.workspaces.saveTabs(this.workspaceId, stored, this.activeId, this.groups.filter((g) => this.tabs.some((t) => t.groupId === g.id)));
  }

  private changed(): void {
    this.emitState();
    this.scheduleSave();
  }

  // ── view lifecycle ────────────────────────────────────────────────────
  private ensureView(t: Tab): WebContentsView {
    if (t.view && !t.view.webContents.isDestroyed()) return t.view;
    const view = new WebContentsView({
      webPreferences: {
        session: this.session,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        nodeIntegrationInSubFrames: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        spellcheck: this.ctx.settings.get('browser.spellcheck'),
        autoplayPolicy: this.ctx.settings.get('browser.autoplay') === 'block' ? 'document-user-activation-required' : 'no-user-gesture-required',
        backgroundThrottling: true,
        safeDialogs: true,
        navigateOnDragDrop: false,
      },
    });
    view.setBackgroundColor('#00000000');
    view.setBorderRadius(10);
    t.view = view;
    this.wire(t, view.webContents);
    if (t.url && t.url !== NEW_TAB_URL) {
      t.loading = true;
      view.webContents.loadURL(t.url).catch(() => undefined);
      if (t.zoom !== 1) view.webContents.setZoomFactor(t.zoom);
      if (t.muted) view.webContents.setAudioMuted(true);
    }
    return view;
  }

  private destroyView(t: Tab): void {
    const view = t.view;
    if (!view) return;
    if (this.attached === view) this.detach();
    t.view = null;
    t.loading = false;
    t.audible = false;
    if (!view.webContents.isDestroyed()) view.webContents.close({ waitForBeforeUnload: false });
  }

  private detach(): void {
    if (this.attached && !this.o.window.isDestroyed()) {
      try {
        this.o.window.contentView.removeChildView(this.attached);
      } catch {
        /* already removed */
      }
    }
    this.attached = null;
  }

  /** Attach the active tab's view (if it is a web page and the browser surface is visible). */
  private sync(): void {
    if (this.disposed || this.o.window.isDestroyed()) return;
    const t = this.tabs.find((x) => x.id === this.activeId);
    const wantView = !!t && this.visible && !!t.url && t.url !== NEW_TAB_URL && this.bounds.width > 0;
    if (!wantView) {
      this.detach();
      return;
    }
    const view = this.ensureView(t!);
    if (this.attached !== view) {
      this.detach();
      this.o.window.contentView.addChildView(view);
      this.attached = view;
    }
    view.setBounds(this.bounds);
  }

  setBounds(r: Rect): void {
    this.bounds = { x: Math.round(r.x), y: Math.round(r.y), width: Math.max(0, Math.round(r.width)), height: Math.max(0, Math.round(r.height)) };
    if (this.attached) this.attached.setBounds(this.bounds);
    else this.sync();
  }

  setVisible(visible: boolean): void {
    if (this.visible === visible) return;
    this.visible = visible;
    this.sync();
    if (visible) this.activeWebContents()?.focus();
  }

  async captureActive(): Promise<string | null> {
    const wc = this.attached?.webContents;
    if (!wc || wc.isDestroyed()) return null;
    try {
      const img = await wc.capturePage();
      if (img.isEmpty()) return null;
      const size = img.getSize();
      return (size.width > 1600 ? img.resize({ width: 1600 }) : img).toJPEG(72).toString('base64');
    } catch {
      return null;
    }
  }

  // ── tab operations ────────────────────────────────────────────────────
  create(opts: { url?: string; background?: boolean; index?: number; openerId?: string | null; groupId?: string | null; title?: string } = {}): string {
    const url = opts.url ? this.normaliseUrl(opts.url) : NEW_TAB_URL;
    const t: Tab = {
      id: newId('t'), workspaceId: this.isPrivate ? 'private' : this.workspaceId, view: null, url, title: opts.title ?? (url === NEW_TAB_URL ? 'New tab' : url), favicon: null,
      pinned: false, groupId: opts.groupId ?? null, openerId: opts.openerId ?? null, zoom: this.siteZoom(url), loading: false, audible: false, muted: false,
      lastAccessed: Date.now(), error: null, crashed: false,
    };
    const opener = opts.openerId ? this.tabs.find((x) => x.id === opts.openerId) : undefined;
    if (opener && opener.groupId && opts.groupId === undefined) t.groupId = opener.groupId;
    const idx = opts.index ?? insertionIndex(this.tabs, opts.openerId);
    this.tabs.splice(Math.max(this.tabs.filter((x) => x.pinned).length, Math.min(idx, this.tabs.length)), 0, t);
    this.tabs = compactGroups(normaliseOrder(this.tabs));
    if (opts.background) {
      if (url !== NEW_TAB_URL) this.ensureView(t);
    } else this.activate(t.id);
    this.changed();
    return t.id;
  }

  private normaliseUrl(input: string): string {
    if (input === NEW_TAB_URL || input === 'about:blank') return input === 'about:blank' ? input : NEW_TAB_URL;
    if (isAllowedScheme(input)) return input;
    const engines = this.ctx.search.engines();
    const r = classifyInput(input, engines, this.ctx.settings.get('browser.searchEngine'));
    return r.kind === 'url' ? r.url : searchUrlFor(this.ctx.settings, r.engine, r.query);
  }

  activate(id: string): void {
    const t = this.tabs.find((x) => x.id === id);
    if (!t) return;
    this.activeId = id;
    t.lastAccessed = Date.now();
    if (t.crashed && t.view) {
      this.destroyView(t);
      t.crashed = false;
    }
    this.sync();
    if (this.visible) t.view?.webContents.focus();
    this.changed();
  }

  navigate(id: string | undefined, input: string, newTab = false): void {
    const url = this.normaliseUrl(input);
    if (newTab) {
      this.create({ url });
      return;
    }
    const t = this.tabs.find((x) => x.id === (id ?? this.activeId));
    if (!t) {
      this.create({ url });
      return;
    }
    const hadView = !!t.view && !t.view.webContents.isDestroyed();
    t.url = url;
    t.error = null;
    t.crashed = false;
    if (url === NEW_TAB_URL) {
      this.destroyView(t);
      t.title = 'New tab';
      t.favicon = null;
    } else if (hadView) {
      t.loading = true;
      t.view!.webContents.loadURL(url).catch(() => undefined);
    } else {
      this.ensureView(t); // a fresh view loads t.url itself
    }
    if (t.id === this.activeId) this.sync();
    this.changed();
  }

  close(id: string): void {
    const idx = this.tabs.findIndex((x) => x.id === id);
    if (idx < 0) return;
    const t = this.tabs[idx];
    if (t.url && t.url !== NEW_TAB_URL) {
      if (this.isPrivate) this.privateClosed.push({ url: t.url, title: t.title, position: idx });
      else this.ctx.workspaces.pushClosed(this.workspaceId, t.url, t.title, t.favicon, idx);
    }
    const next = this.activeId === id ? nextActiveAfterClose(this.tabs, id) : this.activeId;
    this.destroyView(t);
    this.tabs.splice(idx, 1);
    for (const x of this.tabs) if (x.openerId === id) x.openerId = t.openerId;
    this.groups = this.groups.filter((g) => this.tabs.some((x) => x.groupId === g.id));
    if (!this.tabs.length) {
      if (this.isPrivate) {
        this.emitState(true);
        this.o.window.close();
        return;
      }
      this.create({ url: NEW_TAB_URL });
      return;
    }
    if (next) this.activate(next);
    this.changed();
  }

  closeMany(ids: string[]): void {
    for (const id of ids) if (this.tabs.length > 1 || this.isPrivate) this.close(id);
  }

  closeOthers(id: string): void {
    this.closeMany(this.tabs.filter((t) => t.id !== id && !t.pinned).map((t) => t.id));
  }

  closeToRight(id: string): void {
    const idx = this.tabs.findIndex((t) => t.id === id);
    this.closeMany(this.tabs.slice(idx + 1).filter((t) => !t.pinned).map((t) => t.id));
  }

  reopenClosed(): boolean {
    const c = this.isPrivate ? this.privateClosed.pop() ?? null : this.ctx.workspaces.popClosed(this.workspaceId);
    if (!c) return false;
    this.create({ url: c.url, index: c.position, title: c.title });
    return true;
  }

  move(id: string, index: number): void {
    this.tabs = moveTab(this.tabs, id, index);
    // Moving out of a group's contiguous range removes it from the group
    const i = this.tabs.findIndex((t) => t.id === id);
    const t = this.tabs[i];
    if (t.groupId) {
      const prev = this.tabs[i - 1];
      const next = this.tabs[i + 1];
      if (prev?.groupId !== t.groupId && next?.groupId !== t.groupId && this.tabs.filter((x) => x.groupId === t.groupId).length > 1) t.groupId = null;
    } else {
      const prev = this.tabs[i - 1];
      const next = this.tabs[i + 1];
      if (prev?.groupId && prev.groupId === next?.groupId) t.groupId = prev.groupId;
    }
    this.tabs = compactGroups(this.tabs);
    this.changed();
  }

  pin(id: string, pinned: boolean): void {
    const t = this.tabs.find((x) => x.id === id);
    if (!t) return;
    t.pinned = pinned;
    if (pinned) t.groupId = null;
    this.tabs = normaliseOrder(this.tabs);
    this.changed();
  }

  duplicate(id: string): void {
    const t = this.tabs.find((x) => x.id === id);
    if (!t) return;
    const idx = this.tabs.indexOf(t);
    this.create({ url: t.url, index: idx + 1, groupId: t.groupId, title: t.title });
  }

  cycle(delta: number): void {
    if (!this.tabs.length) return;
    const visible = this.tabs.filter((t) => !t.groupId || !this.groups.find((g) => g.id === t.groupId)?.collapsed || t.id === this.activeId);
    const cur = visible.findIndex((t) => t.id === this.activeId);
    this.activate(visible[cycleIndex(visible.length, cur, delta)].id);
  }

  selectIndex(index: number): void {
    if (!this.tabs.length) return;
    const t = index >= 8 ? this.tabs[this.tabs.length - 1] : this.tabs[index];
    if (t) this.activate(t.id);
  }

  command(id: string | undefined, cmd: string): void {
    const t = this.tabs.find((x) => x.id === (id ?? this.activeId));
    if (!t) return;
    const wc = t.view?.webContents;
    switch (cmd) {
      case 'back':
        wc?.navigationHistory.goBack();
        break;
      case 'forward':
        wc?.navigationHistory.goForward();
        break;
      case 'reload':
        if (!wc) this.activate(t.id);
        else if (t.crashed || t.error) this.navigate(t.id, t.error?.url ?? t.url);
        else wc.reload();
        break;
      case 'hardReload':
        wc?.reloadIgnoringCache();
        break;
      case 'stop':
        wc?.stop();
        break;
      case 'zoomIn':
      case 'zoomOut':
      case 'zoomReset': {
        if (!wc) break;
        const steps = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
        const cur = wc.getZoomFactor();
        let z = 1;
        if (cmd === 'zoomIn') z = steps.find((s) => s > cur + 0.001) ?? 5;
        else if (cmd === 'zoomOut') z = [...steps].reverse().find((s) => s < cur - 0.001) ?? 0.25;
        wc.setZoomFactor(z);
        t.zoom = z;
        const origin = originOf(t.url);
        if (origin && !this.isPrivate) {
          if (z === 1) this.ctx.db.run("DELETE FROM site_settings WHERE origin = ? AND key = 'zoom'", origin);
          else this.ctx.db.run("INSERT INTO site_settings(origin, key, value) VALUES (?, 'zoom', ?) ON CONFLICT(origin, key) DO UPDATE SET value = excluded.value", origin, String(z));
        }
        break;
      }
      case 'toggleMute':
        t.muted = !t.muted;
        wc?.setAudioMuted(t.muted);
        break;
      case 'print':
        wc?.print();
        break;
      case 'devtools':
        if (wc?.isDevToolsOpened()) wc.closeDevTools();
        else wc?.openDevTools({ mode: 'detach' });
        break;
      case 'viewSource':
        if (t.url.startsWith('http')) this.create({ url: `view-source:${t.url}`, openerId: t.id });
        break;
      case 'savePage':
        if (wc) this.saveUrl(wc, wc.getURL());
        break;
      case 'fullscreen':
        this.o.window.setFullScreen(!this.o.window.isFullScreen());
        break;
    }
    this.changed();
  }

  /** When HTTPS-only mode upgraded this address and it failed, the plain-HTTP address to offer. */
  private httpFallbackFor(url: string): string | undefined {
    if (!this.ctx.settings.get('browser.httpsOnly')) return undefined;
    try {
      const u = new URL(url);
      if (u.protocol !== 'https:' || !this.ctx.https.upgraded.has(u.hostname)) return undefined;
      u.protocol = 'http:';
      return u.toString();
    } catch {
      return undefined;
    }
  }

  /** Load a page over plain HTTP after the user chose to, for the rest of this session. */
  allowHttp(id: string): void {
    const t = this.tabs.find((x) => x.id === id);
    const fallback = t?.error?.httpFallback;
    if (!t || !fallback) return;
    this.ctx.https.allowed.add(new URL(fallback).hostname);
    this.navigate(id, fallback);
  }

  private siteZoom(url: string): number {
    const fallback = this.ctx.settings.get('browser.defaultZoom') || 1;
    const origin = originOf(url);
    if (!origin || this.isPrivate) return fallback;
    const row = this.ctx.db.get<{ value: string }>("SELECT value FROM site_settings WHERE origin = ? AND key = 'zoom'", origin);
    return row ? Number(row.value) || fallback : fallback;
  }

  // ── find in page ──────────────────────────────────────────────────────
  find(text: string, forward = true, findNext = false): void {
    const wc = this.activeWebContents();
    if (!wc) return;
    if (!text) {
      wc.stopFindInPage('clearSelection');
      return;
    }
    wc.findInPage(text, { forward, findNext });
  }

  stopFind(): void {
    this.activeWebContents()?.stopFindInPage('keepSelection');
  }

  async reader(id?: string): Promise<{ title: string; byline: string; siteName: string; html: string; url: string } | null> {
    const t = this.tabs.find((x) => x.id === (id ?? this.activeId));
    const wc = t?.view?.webContents;
    if (!wc || wc.isDestroyed() || !/^https?:/.test(t!.url)) return null;
    try {
      const result = (await wc.executeJavaScriptInIsolatedWorld(1999, [{ code: READER_SCRIPT }])) as { title: string; byline: string; siteName: string; html: string } | null;
      if (!result || !result.html) return null;
      return { ...result, url: t!.url };
    } catch {
      return null;
    }
  }

  // ── groups ────────────────────────────────────────────────────────────
  createGroup(tabIds: string[], name?: string, color?: string): string {
    const id = newId('g');
    const used = new Set(this.groups.map((g) => g.color));
    this.groups.push({ id, workspaceId: this.workspaceId, name: name ?? '', color: color ?? GROUP_COLORS.find((c) => !used.has(c)) ?? GROUP_COLORS[this.groups.length % GROUP_COLORS.length], collapsed: false });
    for (const t of this.tabs) if (tabIds.includes(t.id) && !t.pinned) t.groupId = id;
    this.tabs = compactGroups(this.tabs);
    this.changed();
    return id;
  }

  updateGroup(id: string, patch: { name?: string; color?: string; collapsed?: boolean }): void {
    const g = this.groups.find((x) => x.id === id);
    if (!g) return;
    Object.assign(g, Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)));
    if (g.collapsed && this.tabs.find((t) => t.id === this.activeId)?.groupId === id) {
      const outside = this.tabs.find((t) => t.groupId !== id);
      if (outside) this.activate(outside.id);
      else g.collapsed = false;
    }
    this.changed();
  }

  ungroup(id: string): void {
    for (const t of this.tabs) if (t.groupId === id) t.groupId = null;
    this.groups = this.groups.filter((g) => g.id !== id);
    this.changed();
  }

  closeGroup(id: string): void {
    const ids = this.tabs.filter((t) => t.groupId === id).map((t) => t.id);
    this.groups = this.groups.filter((g) => g.id !== id);
    this.closeMany(ids);
  }

  setTabGroup(tabId: string, groupId: string | null): void {
    const t = this.tabs.find((x) => x.id === tabId);
    if (!t || t.pinned) return;
    t.groupId = groupId && this.groups.some((g) => g.id === groupId) ? groupId : null;
    this.tabs = compactGroups(this.tabs);
    this.groups = this.groups.filter((g) => this.tabs.some((x) => x.groupId === g.id));
    this.changed();
  }

  /** Remove a tab from this window's workspace and append it to another workspace's persisted tabs. */
  moveToWorkspace(tabId: string, workspaceId: string): void {
    const t = this.tabs.find((x) => x.id === tabId);
    if (!t || this.isPrivate || workspaceId === this.workspaceId) return;
    const target = this.ctx.workspaces.tabs(workspaceId);
    target.push({ id: newId('t'), workspaceId, url: t.url, title: t.title, favicon: t.favicon, position: target.length, pinned: false, groupId: null, zoom: t.zoom, lastAccessed: Date.now() });
    this.ctx.workspaces.saveTabs(workspaceId, target, this.ctx.workspaces.activeTabId(workspaceId), this.ctx.workspaces.groups(workspaceId));
    const idx = this.tabs.indexOf(t);
    const next = this.activeId === tabId ? nextActiveAfterClose(this.tabs, tabId) : this.activeId;
    this.destroyView(t);
    this.tabs.splice(idx, 1);
    if (!this.tabs.length) this.create({ url: NEW_TAB_URL });
    else if (next) this.activate(next);
    this.changed();
  }

  // ── memory management ────────────────────────────────────────────────
  private discardIdle(): void {
    const minutes = this.ctx.settings.get('performance.discardAfterMinutes');
    if (!minutes) return;
    const cutoff = Date.now() - minutes * 60_000;
    let any = false;
    for (const t of this.tabs) {
      if (t.id === this.activeId || !t.view || t.audible || t.lastAccessed > cutoff) continue;
      this.destroyView(t);
      any = true;
    }
    if (any) this.emitState();
  }

  // ── WebContents wiring ────────────────────────────────────────────────
  private wire(t: Tab, wc: WebContents): void {
    const isMine = () => t.view?.webContents === wc;

    wc.on('did-start-loading', () => {
      if (!isMine()) return;
      t.loading = true;
      t.crashed = false;
      this.emitState();
    });
    wc.on('did-stop-loading', () => {
      if (!isMine()) return;
      t.loading = false;
      this.emitState();
      this.rememberPage(wc);
    });
    wc.on('did-navigate', (_e, url) => this.onNavigated(t, wc, url, true));
    // JESTA Search: restyle results pages to JESTA's look (restyling only; nothing is hidden).
    wc.on('dom-ready', () => {
      if (!isMine() || !usingJestaSearch(this.ctx.settings) || !this.ctx.settings.get('search.web.matchTheme')) return;
      if (parseResultsUrl(wc.getURL())) wc.insertCSS(resultsCss(searchTheme(this.ctx.settings))).catch(() => undefined);
    });
    wc.on('did-navigate-in-page', (_e, url, isMainFrame) => {
      if (isMainFrame) this.onNavigated(t, wc, url, false);
    });
    wc.on('page-title-updated', (_e, title) => {
      if (!isMine()) return;
      t.title = title;
      if (!this.isPrivate && this.ctx.settings.get('privacy.saveHistory')) this.ctx.history.updateTitle(t.url, title);
      this.changed();
    });
    wc.on('page-favicon-updated', async (_e, favicons) => {
      const src = favicons.find((f) => /\.(png|svg|ico)(\?|$)/i.test(f)) ?? favicons[0];
      if (!src) return;
      const data = await fetchFavicon(this.session, src);
      if (!data || !isMine()) return;
      t.favicon = data;
      if (!this.isPrivate) {
        this.ctx.history.updateFavicon(t.url, data);
        this.ctx.bookmarks.setFaviconForUrl(t.url, data);
      }
      this.changed();
    });
    wc.on('did-fail-load', (_e, code, description, url, isMainFrame) => {
      if (!isMainFrame || code === -3 /* ABORTED */ || !isMine()) return;
      t.error = { code, description, url, httpFallback: this.httpFallbackFor(url) };
      t.loading = false;
      this.emitState();
    });
    wc.on('render-process-gone', (_e, details) => {
      if (!isMine() || details.reason === 'clean-exit') return;
      t.crashed = true;
      t.loading = false;
      if (this.attached === t.view) this.detach();
      this.emitState();
    });
    wc.on('unresponsive', () => {
      if (isMine()) {
        t.error = { code: -1000, description: 'This page is not responding', url: t.url };
        this.emitState();
      }
    });
    wc.on('responsive', () => {
      if (isMine() && t.error?.code === -1000) {
        t.error = null;
        this.emitState();
      }
    });
    wc.on('audio-state-changed', (e) => {
      t.audible = e.audible;
      this.emitState();
    });
    wc.on('found-in-page', (_e, r) => {
      if (!this.o.window.isDestroyed()) this.o.window.webContents.send('find:result', { tabId: t.id, matches: r.matches, active: r.activeMatchOrdinal });
    });
    wc.on('enter-html-full-screen', () => this.o.onFullscreen(true));
    wc.on('leave-html-full-screen', () => this.o.onFullscreen(false));
    wc.on('focus', () => {
      t.lastAccessed = Date.now();
    });

    wc.on('before-input-event', (event, input) => this.onInput(event, input));

    wc.on('context-menu', (_e, params) => {
      const engine = this.ctx.search.engines().find((e) => e.id === this.ctx.settings.get('browser.searchEngine')) ?? this.ctx.search.engines()[0];
      showPageMenu(wc, params, {
        openInNewTab: (url, background) => this.create({ url, background, openerId: t.id }),
        searchFor: (text) => this.create({ url: searchUrlFor(this.ctx.settings, engine, text), openerId: t.id }),
        saveUrl: (url) => this.saveUrl(wc, url),
        bookmarkLink: (url, title) => {
          this.ctx.bookmarks.add({ url, title });
          this.ctx.broadcast('bookmarks:changed', undefined);
          this.ctx.broadcast('toast', { id: newId(), kind: 'success', title: 'Bookmark added', body: title });
        },
      }, engine.name);
    });

    // Popups & links that open new windows → JESTA tabs. Sized popups (OAuth etc.) get a minimal sandboxed window.
    // Track recent user input so pop-ups opened without a gesture can be blocked.
    let lastInput = 0;
    wc.on('input-event', (_e, input) => {
      if (input.type === 'mouseDown' || input.type === 'keyDown' || input.type === 'rawKeyDown' || input.type === 'touchStart' || input.type === 'gestureTap') lastInput = Date.now();
    });
    wc.setWindowOpenHandler((details) => {
      const { url, disposition, features } = details;
      if (!isAllowedScheme(url) && url !== 'about:blank') return { action: 'deny' };
      if (this.ctx.settings.get('browser.blockPopups') && Date.now() - lastInput > 1500) {
        let host = url;
        try {
          host = new URL(url).host || url;
        } catch {
          /* keep raw */
        }
        if (!this.o.window.isDestroyed()) this.o.window.webContents.send('toast', { id: newId(), kind: 'info', title: 'Pop-up blocked', body: `${host} tried to open a window without you clicking anything.` });
        return { action: 'deny' };
      }
      const isPopup = disposition === 'new-window' && /width|height|popup/i.test(features);
      if (isPopup) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            autoHideMenuBar: true,
            width: 560,
            height: 720,
            backgroundColor: '#17181b',
            webPreferences: { session: this.session, sandbox: true, contextIsolation: true, nodeIntegration: false },
          },
        };
      }
      this.create({ url, background: disposition === 'background-tab', openerId: t.id });
      return { action: 'deny' };
    });

    wc.on('will-navigate', (e) => {
      if (!isAllowedScheme(e.url)) {
        e.preventDefault();
        this.confirmExternal(e.url);
      }
    });
    wc.on('will-redirect', (e) => {
      if (!isAllowedScheme(e.url) && e.isMainFrame) {
        e.preventDefault();
        this.confirmExternal(e.url);
      }
    });
  }

  private async confirmExternal(url: string): Promise<void> {
    let scheme = '';
    try {
      scheme = new URL(url).protocol.replace(':', '');
    } catch {
      return;
    }
    if (['javascript', 'chrome', 'devtools', 'jesta', 'jesta-media', 'ms-settings', 'search-ms', 'shell', 'vbscript'].includes(scheme)) return;
    const r = await dialog.showMessageBox(this.o.window, {
      type: 'question',
      buttons: ['Open', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      title: 'Open external application?',
      message: `This page wants to open a “${scheme}:” link in another application.`,
      detail: url.length > 200 ? url.slice(0, 200) + '…' : url,
    });
    if (r.response === 0) shell.openExternal(url).catch(() => undefined);
  }

  private saveUrl(wc: WebContents, url: string): void {
    if (!/^(https?|file|data|blob):/i.test(url)) return;
    wc.downloadURL(url);
  }

  /**
   * Keep the readable text of a page for search (local only). Runs in an isolated world so the
   * page's own scripts can't interfere; skipped for private windows, when history is off, and
   * on any page with a password field.
   */
  private rememberPage(wc: WebContents): void {
    if (this.isPrivate || !this.ctx.settings.get('privacy.saveHistory') || !this.ctx.settings.get('search.rememberPages')) return;
    const url = wc.getURL();
    if (!/^https?:/.test(url) || parseResultsUrl(url)) return;
    setTimeout(() => {
      if (wc.isDestroyed() || wc.getURL() !== url) return;
      wc.executeJavaScriptInIsolatedWorld(1001, [{
        code: `(() => {
          if (document.querySelector('input[type="password"]')) return null;
          const root = document.querySelector('article') || document.querySelector('main') || document.body;
          return { title: document.title, text: root ? root.innerText.slice(0, 40000) : '' };
        })()`,
      }]).then((r: { title: string; text: string } | null) => {
        if (!r || wc.isDestroyed()) return;
        this.ctx.pageMemory.record(url, r.title || url, r.text);
        void this.ctx.embedder.drain();
      }).catch(() => undefined);
    }, 1500);
  }

  /** The blocker counted another blocked request in one of this window's tabs. */
  noteBlocked(webContentsId: number): boolean {
    if (!this.tabs.some((t) => t.view && !t.view.webContents.isDestroyed() && t.view.webContents.id === webContentsId)) return false;
    this.emitState();
    return true;
  }

  private onNavigated(t: Tab, wc: WebContents, url: string, full: boolean): void {
    if (t.view?.webContents !== wc) return;
    if (full) this.ctx.adblock.resetTab(wc.id);
    const prevOrigin = originOf(t.url);
    t.url = url;
    t.error = null;
    if (full) {
      const z = this.siteZoom(url);
      if (originOf(url) !== prevOrigin || z !== t.zoom) {
        t.zoom = z;
        wc.setZoomFactor(z);
      }
    }
    if (!this.isPrivate && this.ctx.settings.get('privacy.saveHistory') && full) {
      this.ctx.history.addVisit(url, wc.getTitle() || t.title, t.favicon);
      this.ctx.broadcast('history:changed', undefined);
    }
    this.changed();
  }

  private onInput(event: Electron.Event, input: Input): void {
    if (input.type !== 'keyDown') return;
    // Mouse back/forward buttons arrive as BrowserBack/BrowserForward keys
    if (input.key === 'BrowserBack') return this.o.onShortcut('page.back');
    if (input.key === 'BrowserForward') return this.o.onShortcut('page.forward');
    const accel = accelFromInput({ key: input.key, ctrl: input.control, shift: input.shift, alt: input.alt, meta: input.meta });
    if (!accel) return;
    if (accel === 'Escape' && this.o.window.isFullScreen()) {
      // Escape leaves fullscreen only when JESTA (not the page) entered it — pages handle their own.
      return;
    }
    const action = this.shortcutMap.get(accel);
    if (!action || PAGE_PASSTHROUGH.has(accel) && !action.startsWith('page.')) return;
    event.preventDefault();
    this.o.onShortcut(action);
  }

  dispose(): void {
    this.flushSave();
    this.disposed = true;
    clearInterval(this.discardTimer);
    if (this.emitTimer) clearTimeout(this.emitTimer);
    for (const t of this.tabs) this.destroyView(t);
    this.tabs = [];
  }
}

export function securityOf(url: string): SecurityState {
  if (!url || url === NEW_TAB_URL) return 'internal';
  if (url.startsWith('https:')) return 'secure';
  if (url.startsWith('http://localhost') || url.startsWith('http://127.0.0.1')) return 'local';
  if (url.startsWith('http:')) return 'insecure';
  if (url.startsWith('file:')) return 'local';
  if (url.startsWith('view-source:') || url.startsWith('about:')) return 'internal';
  return 'unknown';
}
