import { useEffect } from 'react';
import { runWorkspaceAutostart } from './lib/pins';
import { invoke, on, isPrivateWindow } from './lib/api';
import { runAction } from './lib/actions';
import { useApp, accentHex, resolvedTheme } from './stores/app';
import { usePlayer, setInitialVolume } from './stores/player';
import { accelFromInput, resolveShortcuts, SHORTCUTS } from '@shared/shortcuts';
import { Sidebar } from './shell/Sidebar';
import { TabStrip } from './shell/TabStrip';
import { Toolbar } from './shell/Toolbar';
import { ContentSurface } from './shell/ContentSurface';
import { CommandPalette } from './shell/CommandPalette';
import { Toasts, ConfirmHost, PromptHost } from './shell/Feedback';
import { FirstRun } from './views/FirstRun';
import { TooltipLayer } from './components/ui';
import './shell/shell.css';

export function App() {
  const ready = useApp((s) => s.ready);
  const settings = useApp((s) => s.settings);
  const fullscreen = useApp((s) => s.fullscreen);
  const sidebarHidden = useApp((s) => s.sidebarHidden);

  // Workspaces can open apps, files and music by themselves the first time they're shown.
  const workspaceId = useApp((s) => s.tabs.workspaceId);
  const setupDone = useApp((s) => s.settings['firstRun.completed']);
  useEffect(() => {
    if (!isPrivateWindow && setupDone && workspaceId) void runWorkspaceAutostart(workspaceId).catch(() => undefined);
  }, [workspaceId, setupDone]);

  // ── bootstrap & event subscriptions ───────────────────────────────────
  useEffect(() => {
    let disposed = false;
    const offs = [
      on('tabs:state', (tabs) => useApp.setState({ tabs })),
      on('settings:changed', (settings) => useApp.setState({ settings })),
      on('workspaces:changed', (workspaces) => useApp.setState({ workspaces })),
      on('toast', (t) => useApp.getState().toast(t)),
      on('shortcut', ({ action }) => runAction(action)),
      on('surface', ({ surface }) => useApp.getState().setSurface(surface)),
      on('find:result', (findResult) => useApp.setState({ findResult })),
      on('permission:prompt', (permission) => useApp.setState({ permission })),
      on('passwords:offer', (passwordOffer) => useApp.setState({ passwordOffer })),
      on('window:fullscreen', ({ fullscreen }) => useApp.setState({ fullscreen })),
      on('media:control', ({ action }) => {
        const p = usePlayer.getState();
        if (action === 'toggle') p.toggle();
        else if (action === 'next') p.next(true);
        else if (action === 'previous') p.previous();
      }),
    ];
    (async () => {
      const [settings, workspaces, tabs] = await Promise.all([invoke('settings:getAll'), invoke('workspaces:list'), invoke('tabs:state')]);
      if (disposed) return;
      const active = tabs.tabs.find((t) => t.id === tabs.activeTabId);
      const startOnHome = !isPrivateWindow && (settings['browser.startup'] === 'home' || !active || active.url === 'jesta://home');
      useApp.setState({ settings, workspaces, tabs, ready: true, surface: startOnHome && settings['browser.startup'] === 'home' ? 'home' : 'browser' });
      setInitialVolume(settings['media.volume']);
      if (settings['media.resume'] && !isPrivateWindow) usePlayer.getState().restore();
      invoke('app:ready');
    })();
    return () => {
      disposed = true;
      offs.forEach((o) => o());
    };
  }, []);

  // ── theme, accent, density ─────────────────────────────────────────────
  useEffect(() => {
    const apply = () => {
      const root = document.documentElement;
      const theme = resolvedTheme(settings);
      root.dataset.theme = theme;
      root.dataset.density = settings['appearance.density'];
      root.dataset.reduceMotion = String(settings['appearance.reduceMotion']);
      root.dataset.private = String(isPrivateWindow);
      root.style.setProperty('--accent', isPrivateWindow ? (theme === 'light' ? '#6E56CF' : '#A99BEF') : accentHex(settings));
      requestAnimationFrame(() => {
        const cs = getComputedStyle(root);
        invoke('window:setThemeColors', { background: cs.getPropertyValue('--bg-chrome').trim() || '#141518', symbol: cs.getPropertyValue('--text-2').trim() || '#a8abb3' }).catch(() => undefined);
      });
    };
    apply();
    const mq = matchMedia('(prefers-color-scheme: light)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [settings]);

  // ── keyboard shortcuts while the JESTA UI has focus ───────────────────
  useEffect(() => {
    const map = resolveShortcuts(settings['shortcuts.overrides']);
    const allowInInput = new Set(SHORTCUTS.filter((s) => s.allowInInput).map((s) => s.id));
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const accel = accelFromInput({ key: e.key, ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey, meta: e.metaKey });
      if (!accel) return;
      const action = map.get(accel);
      if (!action) return;
      const t = e.target as HTMLElement;
      const typing = t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName);
      if (typing && !allowInInput.has(action)) return;
      e.preventDefault();
      runAction(action);
    };
    const onMouse = (e: MouseEvent) => {
      if (e.button === 3) runAction('page.back');
      if (e.button === 4) runAction('page.forward');
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mouseup', onMouse);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mouseup', onMouse);
    };
  }, [settings]);

  if (!ready) return <div className="app-boot" />;

  const showFirstRun = !settings['firstRun.completed'] && !isPrivateWindow;
  const chromeHidden = fullscreen;
  return (
    <div
      className={`app ${chromeHidden ? 'is-fullscreen' : ''} ${sidebarHidden ? 'is-sidebar-hidden' : ''} ${isPrivateWindow ? 'is-private' : ''}`}
      data-sidebar={settings['appearance.sidebar']}
    >
      <Sidebar />
      <TabStrip />
      <Toolbar />
      <ContentSurface />
      <CommandPalette />
      <Toasts />
      <ConfirmHost />
      <PromptHost />
      <TooltipLayer />
      {showFirstRun && <FirstRun />}
    </div>
  );
}
