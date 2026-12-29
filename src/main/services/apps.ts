// Installed application discovery for Windows.
//  • Start Menu shortcuts (per-user and all-users) — the canonical list of installed desktop apps.
//  • Packaged (Store/MSIX) apps via the fixed `Get-StartApps` cmdlet — no user input is ever passed to a shell.

import { execFile } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { basename, extname, join } from 'node:path';

export interface DiscoveredApp {
  uid: string;
  name: string;
  /** Path of the shortcut (.lnk) or `shell:AppsFolder\<AUMID>` for packaged apps. */
  path: string;
  target: string;
  source: 'startmenu' | 'uwp';
  folder: string;
}

export type ShortcutReader = (lnk: string) => { target: string; args?: string } | null;

const SKIP_NAME = /\b(uninstall|uninstaller|remove|readme|read me|help|documentation|license|licence|release notes|changelog|website|web site|support|manual|faq|what's new|on the web)\b/i;
const SKIP_TARGET = /\\(unins\d*|uninstall|uninst|setup|update)\.exe$/i;

export function startMenuDirs(env: NodeJS.ProcessEnv = process.env): string[] {
  const dirs: string[] = [];
  if (env.APPDATA) dirs.push(join(env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs'));
  if (env.ProgramData) dirs.push(join(env.ProgramData, 'Microsoft', 'Windows', 'Start Menu', 'Programs'));
  return dirs;
}

/** Walk Start Menu directories and return de-duplicated app shortcuts. */
export function scanStartMenu(dirs: string[], readShortcut: ShortcutReader): DiscoveredApp[] {
  const byName = new Map<string, DiscoveredApp>();
  const walk = (dir: string, rel: string, depth: number) => {
    if (depth > 4) return;
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    for (const e of entries) {
      const full = join(dir, e);
      let st;
      try {
        st = statSync(full);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        walk(full, rel ? `${rel}\\${e}` : e, depth + 1);
        continue;
      }
      const ext = extname(e).toLowerCase();
      if (ext !== '.lnk' && ext !== '.url' && ext !== '.appref-ms') continue;
      const name = basename(e, extname(e)).trim();
      if (!name || SKIP_NAME.test(name)) continue;
      let target = '';
      if (ext === '.lnk') {
        const sc = readShortcut(full);
        if (sc) target = sc.target;
        if (target && SKIP_TARGET.test(target)) continue;
        if (target && /\.(txt|pdf|html?|chm|url|rtf)$/i.test(target)) continue;
      }
      const key = name.toLowerCase();
      if (byName.has(key)) continue;
      byName.set(key, { uid: `app:lnk:${key}`, name, path: full, target, source: 'startmenu', folder: rel });
    }
  };
  for (const d of dirs) walk(d, '', 0);
  return [...byName.values()];
}

/** Packaged apps (Microsoft Store / MSIX). Uses a fixed PowerShell command; output parsed as JSON. */
export function scanPackagedApps(timeoutMs = 15000): Promise<DiscoveredApp[]> {
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-StartApps | ConvertTo-Json -Compress'],
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
      (err, stdout) => {
        if (err || !stdout) return resolve([]);
        try {
          const parsed = JSON.parse(stdout) as { Name: string; AppID: string }[] | { Name: string; AppID: string };
          const list = Array.isArray(parsed) ? parsed : [parsed];
          resolve(
            list
              .filter((a) => a && typeof a.AppID === 'string' && a.AppID.includes('!') && typeof a.Name === 'string' && !SKIP_NAME.test(a.Name))
              .map((a) => ({ uid: `app:uwp:${a.AppID.toLowerCase()}`, name: a.Name, path: `shell:AppsFolder\\${a.AppID}`, target: a.AppID, source: 'uwp' as const, folder: '' })),
          );
        } catch {
          resolve([]);
        }
      },
    );
  });
}

/** Packaged app ids must look like PackageFamilyName!AppId — validated before being handed to explorer.exe. */
export function isValidAumid(aumid: string): boolean {
  return /^[A-Za-z0-9._-]+![A-Za-z0-9._-]+$/.test(aumid) || /^\{[0-9A-F-]{36}\}\\[^"<>|]+$/i.test(aumid);
}
