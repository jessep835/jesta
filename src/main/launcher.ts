// Launching library items. Every launch resolves a database record first; nothing is
// executed from free-form text. Shell interpreters are never used: executables are spawned
// with an argument array, documents open through the Windows default handler.

import { shell } from 'electron';
import { spawn, execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, extname } from 'node:path';
import type { LibraryItem } from '../shared/types';
import { isValidAumid } from './services/apps';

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

export interface LaunchResult { ok: boolean; error?: string; openInBrowser?: string }

export async function launchItem(item: LibraryItem): Promise<LaunchResult> {
  try {
    if (item.kind === 'web') return { ok: true, openInBrowser: item.path };

    if (item.kind === 'game' && item.source === 'steam') {
      const appId = String(item.meta.appId ?? '');
      if (!/^\d+$/.test(appId)) return { ok: false, error: 'Invalid Steam app id' };
      await shell.openExternal(`steam://rungameid/${appId}`);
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
      const child = spawn(item.path, splitArgs(args), { cwd: dirname(item.path), detached: true, stdio: 'ignore', windowsHide: false, shell: false });
      child.on('error', () => undefined);
      child.unref();
      return { ok: true };
    }
    const err = await shell.openPath(item.path);
    return err ? { ok: false, error: err } : { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export function revealItem(item: LibraryItem): void {
  if (item.source === 'uwp' || item.kind === 'web') return;
  if (item.kind === 'game' && item.source === 'steam' && typeof item.meta.installDir === 'string' && existsSync(item.meta.installDir)) {
    shell.openPath(item.meta.installDir);
    return;
  }
  if (existsSync(item.path)) shell.showItemInFolder(item.path);
}
