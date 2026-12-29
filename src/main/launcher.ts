// Launching library items. Every launch resolves a database record first; nothing is
// executed from free-form text. Shell interpreters are never used: executables are spawned
// with an argument array, documents open through the Windows default handler.

import { shell } from 'electron';
import { spawn, execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, extname } from 'node:path';
import type { LibraryItem } from '../shared/types';
import { isValidAumid } from './services/apps';
import { epicLaunchUrl } from './services/launchers';

/** Split a launch-argument string respecting double quotes. No shell expansion is performed. */
export function splitArgs(input: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  let has = false;
  for (const c of input) {
    if (c === '"') {
      quoted = !quoted;
      has = true;
    } else if (/\s/.test(c) && !quoted) {
      if (has || cur) out.push(cur);
      cur = '';
      has = false;
    } else {
      cur += c;
      has = true;
    }
  }
  if (has || cur) out.push(cur);
  return out;
}

/** Start a program with an argument array (never through a shell) and let it outlive JESTA. */
function spawnDetached(exe: string, args: string[], cwd: string): void {
  const child = spawn(exe, args, { cwd, detached: true, stdio: 'ignore', windowsHide: false, shell: false });
  child.on('error', () => undefined);
  child.unref();
}

export interface LaunchResult { ok: boolean; error?: string; openInBrowser?: string }

export async function launchItem(item: LibraryItem): Promise<LaunchResult> {
  try {
    if (item.kind === 'web') return { ok: true, openInBrowser: item.path };

    if (item.kind === 'game' && item.source === 'steam') {
      const appId = String(item.meta.appId ?? '');
      if (!/^\d+$/.test(appId)) return { ok: false, error: 'Invalid Steam app id' };
      // `-applaunch` starts the game straight away, and `-silent` keeps Steam's own window
      // hidden while it signs in in the background (Steam must run for its games' DRM).
      const steamExe = typeof item.meta.steamExe === 'string' ? item.meta.steamExe : '';
      if (steamExe && /steam\.exe$/i.test(steamExe) && existsSync(steamExe)) {
        spawnDetached(steamExe, ['-silent', '-applaunch', appId], dirname(steamExe));
      } else {
        await shell.openExternal(`steam://rungameid/${appId}`);
      }
      return { ok: true };
    }

    if (item.kind === 'game' && item.source === 'epic') {
      // Epic games need the Epic launcher running for sign-in; `silent=true` keeps its window closed.
      const url = epicLaunchUrl(item.meta);
      if (!url) return { ok: false, error: 'Invalid Epic Games id' };
      await shell.openExternal(url);
      return { ok: true };
    }

    if (item.kind === 'game' && item.source === 'xbox') {
      // Xbox app / Microsoft Store games start through Windows, like any Store app.
      const aumid = typeof item.meta.aumid === 'string' ? item.meta.aumid : '';
      if (!isValidAumid(aumid)) return { ok: false, error: 'Invalid application id' };
      await new Promise<void>((resolve, reject) => execFile('explorer.exe', [`shell:AppsFolder\\${aumid}`], (err) => (err && err.code !== 1 ? reject(err) : resolve())));
      return { ok: true };
    }

    if (item.kind === 'game' && item.source === 'gog') {
      const exe = typeof item.meta.exePath === 'string' ? item.meta.exePath : item.path;
      if (!existsSync(exe) || extname(exe).toLowerCase() !== '.exe') return { ok: false, error: 'The game’s program file is missing. Reinstall it in GOG Galaxy.' };
      const cwd = typeof item.meta.workingDir === 'string' && existsSync(item.meta.workingDir) ? item.meta.workingDir : dirname(exe);
      spawnDetached(exe, splitArgs(String(item.meta.launchArgs ?? '')), cwd);
      return { ok: true };
    }

    if (item.source === 'uwp') {
      const aumid = item.path.replace(/^shell:AppsFolder\\/, '');
      if (!isValidAumid(aumid)) return { ok: false, error: 'Invalid application id' };
      await new Promise<void>((resolve, reject) => execFile('explorer.exe', [`shell:AppsFolder\\${aumid}`], (err) => (err && err.code !== 1 ? reject(err) : resolve())));
      return { ok: true };
    }

    if (!existsSync(item.path)) return { ok: false, error: 'The file no longer exists at its recorded location.' };

    const args = typeof item.meta.args === 'string' ? item.meta.args.trim() : '';
    const ext = extname(item.path).toLowerCase();
    if (args && ext === '.exe') {
      spawnDetached(item.path, splitArgs(args), dirname(item.path));
      return { ok: true };
    }
    const err = await shell.openPath(item.path);
    return err ? { ok: false, error: err } : { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export function revealItem(item: LibraryItem): void {
  if (item.source === 'uwp' || item.kind === 'web' || item.path.startsWith('shell:')) return;
  if (item.kind === 'game' && item.source === 'steam' && typeof item.meta.installDir === 'string' && existsSync(item.meta.installDir)) {
    shell.openPath(item.meta.installDir);
    return;
  }
  if (existsSync(item.path)) shell.showItemInFolder(item.path);
}
