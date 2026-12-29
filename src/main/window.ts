// A JESTA window: the React UI (BrowserWindow's own WebContents, preload-enabled) plus a
// TabManager that layers sandboxed WebContentsViews for web pages over the content area.

import { BrowserWindow, dialog, screen, shell } from 'electron';
import { join } from 'node:path';
import type { AppContext } from './context';
import { TabManager } from './browser/tabs';
import type { IpcRouter } from './ipc/router';

export interface WindowDeps {
  ctx: AppContext;
  router: IpcRouter;
  rendererUrl: string | null;
  rendererFile: string;
  preload: string;
  iconPath: string;
  onClosed: (w: JestaWindow) => void;
  openWindow: (opts: { private: boolean }) => void;
  isQuitting: () => boolean;
}

interface SavedBounds { x: number; y: number; width: number; height: number; maximized: boolean }

export class JestaWindow {
  readonly win: BrowserWindow;
  readonly tabs: TabManager;
  readonly isPrivate: boolean;
  private htmlFullscreen = false;

  constructor(private d: WindowDeps, opts: { private: boolean; workspaceId: string; primary: boolean }) {
    this.isPrivate = opts.private;
    const saved = opts.primary ? d.ctx.settings.getState<SavedBounds | null>('window.bounds', null) : null;
    const bounds = saved && isOnScreen(saved) ? saved : defaultBounds();
    const dark = d.ctx.settings.get('appearance.theme') !== 'light';
    this.win = new BrowserWindow({
      ...bounds,
      minWidth: 860,
      minHeight: 560,
      show: false,
      title: opts.private ? 'JESTA — Private' : 'JESTA',
      icon: d.iconPath,
      backgroundColor: opts.private ? '#141218' : dark ? '#131416' : '#F3F2EF',
      titleBarStyle: 'hidden',
      titleBarOverlay: { color: '#00000000', symbolColor: dark ? '#C9CBD1' : '#3A3C42', height: 40 },
      webPreferences: {
        preload: d.preload,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        spellcheck: true,
        backgroundThrottling: false,
      },
    });
    if (saved?.maximized && opts.primary) this.win.maximize();
    d.router.trust(this.win.webContents);

    this.tabs = new TabManager({
      window: this.win,
      ctx: d.ctx,
      isPrivate: opts.private,
      workspaceId: opts.workspaceId,
      onShortcut: (action) => this.send('shortcut', { action }),
      onFullscreen: (fs) => {
        this.htmlFullscreen = fs;
        this.win.setFullScreen(fs);
      },
      openWindow: d.openWindow,
    });

    // The UI document must never navigate away or open windows.
    this.win.webContents.on('will-navigate', (e) => e.preventDefault());
    this.win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:/.test(url)) this.tabs.create({ url });
      return { action: 'deny' };
    });
    this.win.webContents.on('before-input-event', (_e, input) => {
      // Allow devtools for the JESTA UI in development only.
      if (process.env.JESTA_DEV && input.type === 'keyDown' && input.key === 'F12' && input.control && input.shift) this.win.webContents.openDevTools({ mode: 'detach' });
    });

    this.win.on('maximize', () => this.send('window:maximized', { maximized: true }));
    this.win.on('unmaximize', () => this.send('window:maximized', { maximized: false }));
    this.win.on('enter-full-screen', () => this.send('window:fullscreen', { fullscreen: true }));
    this.win.on('leave-full-screen', () => {
      if (this.htmlFullscreen) {
        this.htmlFullscreen = false;
        this.tabs.activeWebContents()?.executeJavaScript('document.fullscreenElement && document.exitFullscreen()', true).catch(() => undefined);
      }
      this.send('window:fullscreen', { fullscreen: false });
    });
    this.win.once('ready-to-show', () => this.win.show());
    let confirmedClose = false;
    this.win.on('close', (e) => {
      const count = this.tabs.state().tabs.length;
      if (!confirmedClose && !d.isQuitting() && count > 1 && d.ctx.settings.get('browser.confirmCloseMultiple')) {
        e.preventDefault();
        void dialog
          .showMessageBox(this.win, { type: 'question', buttons: ['Close window', 'Cancel'], defaultId: 0, cancelId: 1, title: 'Close window?', message: `Close this window and its ${count} tabs?`, detail: this.isPrivate ? 'Private tabs can’t be restored.' : 'Tabs are saved with the workspace and come back when you reopen it.', checkboxLabel: 'Don’t ask again' })
          .then((r) => {
            if (r.checkboxChecked) d.ctx.settings.set('browser.confirmCloseMultiple', false);
            if (r.response === 0) {
              confirmedClose = true;
              this.win.close();
            }
          });
        return;
      }
      if (opts.primary) this.saveBounds();
      this.tabs.flushSave();
    });
    this.win.on('closed', () => {
      this.tabs.dispose();
      d.onClosed(this);
    });

    const query = opts.private ? '?private=1' : '';
    if (d.rendererUrl) this.win.loadURL(d.rendererUrl + query);
    else this.win.loadFile(d.rendererFile, { search: query.slice(1) });
  }

  send(channel: string, payload: unknown): void {
    if (!this.win.isDestroyed()) this.win.webContents.send(channel, payload);
  }

  saveBounds(): void {
    if (this.win.isDestroyed()) return;
    const b = this.win.getNormalBounds();
    this.d.ctx.settings.setState('window.bounds', { ...b, maximized: this.win.isMaximized() });
  }

  setThemeColors(background: string, symbol: string): void {
    try {
      this.win.setTitleBarOverlay({ color: background, symbolColor: symbol, height: 40 });
    } catch {
      /* not supported on this platform */
    }
  }

  focus(): void {
    if (this.win.isMinimized()) this.win.restore();
    this.win.show();
    this.win.focus();
  }

  openExternal(url: string): void {
    if (/^https?:/.test(url)) shell.openExternal(url);
  }
}

function defaultBounds() {
  const wa = screen.getPrimaryDisplay().workArea;
  const width = Math.min(1480, Math.round(wa.width * 0.86));
  const height = Math.min(940, Math.round(wa.height * 0.88));
  return { x: wa.x + Math.round((wa.width - width) / 2), y: wa.y + Math.round((wa.height - height) / 2), width, height };
}

function isOnScreen(b: SavedBounds): boolean {
  return screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    return b.x + 100 > a.x && b.y + 40 > a.y && b.x < a.x + a.width - 100 && b.y < a.y + a.height - 40;
  });
}

export const rendererPaths = (root: string) => ({ file: join(root, 'dist', 'renderer', 'index.html'), preload: join(root, 'dist', 'preload', 'preload.cjs') });
