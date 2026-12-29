// Self-update for installed builds, using GitHub Releases through electron-updater.
// Release builds publish `latest.yml` + the NSIS installer to GitHub; installed copies
// check on start-up and every few hours, download in the background and install when
// the user restarts (or on the next quit). Unpacked/dev builds report "unsupported".
import { app, dialog } from 'electron';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { autoUpdater } from 'electron-updater';
import type { UpdateStatus } from '@shared/types';
import type { AppContext } from './context';
import type { IpcRouter } from './ipc/router';

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
const FIRST_CHECK_DELAY_MS = 15_000;

export function setupUpdater(ctx: AppContext, router: IpcRouter): { onSettingChanged: () => void } {
  // Only an NSIS-installed copy can update itself (it has app-update.yml next to it).
  const supported = app.isPackaged && process.platform === 'win32' && existsSync(join(process.resourcesPath, 'app-update.yml'));
  let status: UpdateStatus = { state: supported ? 'idle' : 'unsupported' };
  let timer: ReturnType<typeof setInterval> | null = null;
  let prompted = false;

  const set = (next: UpdateStatus) => {
    status = { ...next, lastChecked: next.lastChecked ?? status.lastChecked };
    ctx.broadcast('updates:status', status);
  };

  const check = async (): Promise<UpdateStatus> => {
    if (!supported || status.state === 'checking' || status.state === 'downloading' || status.state === 'ready') return status;
    try {
      await autoUpdater.checkForUpdates();
    } catch (e) {
      set({ state: 'error', message: friendly(e), lastChecked: Date.now() });
    }
    return status;
  };

  if (supported) {
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.logger = null;

    autoUpdater.on('checking-for-update', () => set({ state: 'checking' }));
    autoUpdater.on('update-not-available', () => set({ state: 'up-to-date', lastChecked: Date.now() }));
    autoUpdater.on('update-available', (info) => set({ state: 'downloading', version: info.version, percent: 0, lastChecked: Date.now() }));
    autoUpdater.on('download-progress', (p) => set({ ...status, state: 'downloading', percent: Math.round(p.percent) }));
    autoUpdater.on('error', (e) => set({ state: 'error', message: friendly(e), lastChecked: Date.now() }));
    autoUpdater.on('update-downloaded', (info) => {
      set({ state: 'ready', version: info.version, lastChecked: Date.now() });
      if (prompted) return;
      prompted = true;
      void dialog.showMessageBox({
        type: 'info',
        title: 'Update ready',
        message: `JESTA ${info.version} is ready to install`,
        detail: 'Restart now to update, or keep working — it will install the next time you quit JESTA.',
        buttons: ['Restart now', 'Later'],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      }).then(({ response }) => {
        if (response === 0) autoUpdater.quitAndInstall(false, true);
      });
    });
  }

  const schedule = () => {
    if (timer) clearInterval(timer);
    timer = null;
    if (!supported || !ctx.settings.get('updates.auto')) return;
    timer = setInterval(() => void check(), CHECK_EVERY_MS);
  };

  router.handle('updates:status', () => status);
  router.handle('updates:check', () => check());
  router.handle('updates:install', () => {
    if (status.state === 'ready') autoUpdater.quitAndInstall(false, true);
  });

  if (supported && ctx.settings.get('updates.auto')) setTimeout(() => void check(), FIRST_CHECK_DELAY_MS);
  schedule();

  return { onSettingChanged: schedule };
}

function friendly(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|net::ERR_/i.test(msg)) return 'Couldn’t reach the update server. Check your connection.';
  if (/404|No published versions/i.test(msg)) return 'No releases have been published yet.';
  return msg.split('\n')[0].slice(0, 200);
}
