// Orchestrates application and game discovery into the library.

import { shell } from 'electron';
import { execFile } from 'node:child_process';
import type { AppContext } from './context';
import { scanPackagedApps, scanStartMenu, startMenuDirs } from './services/apps';
import { candidateSteamPaths, scanSteam, type SteamScan } from './services/steam';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export async function discoverApps(ctx: AppContext): Promise<number> {
  const reader = (lnk: string) => {
    try {
      const d = shell.readShortcutLink(lnk);
      return { target: d.target, args: d.args };
    } catch {
      return null;
    }
  };
  const lnks = scanStartMenu(startMenuDirs(), reader);
  const packaged = await scanPackagedApps();
  const seenLnk = new Set<string>();
  const seenUwp = new Set<string>();
  const lnkNames = new Set(lnks.map((a) => a.name.toLowerCase()));
  ctx.db.tx(() => {
    for (const a of lnks) {
      seenLnk.add(a.uid);
      ctx.library.upsert({ uid: a.uid, kind: 'app', source: 'startmenu', name: a.name, path: a.path, ext: 'lnk', category: 'executable', meta: { target: a.target, folder: a.folder } });
    }
    for (const a of packaged) {
      if (lnkNames.has(a.name.toLowerCase())) continue;
      seenUwp.add(a.uid);
      ctx.library.upsert({ uid: a.uid, kind: 'app', source: 'uwp', name: a.name, path: a.path, ext: '', category: 'executable', meta: { aumid: a.target } });
    }
  });
  ctx.library.pruneSource('startmenu', 'app', seenLnk);
  if (packaged.length) ctx.library.pruneSource('uwp', 'app', seenUwp);
  ctx.search.invalidate();
  return seenLnk.size + seenUwp.size;
}

function readSteamRegistry(): Promise<string | null> {
  return new Promise((resolve) => {
    execFile('reg.exe', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], { windowsHide: true, timeout: 5000 }, (err, stdout) => {
      if (err) return resolve(null);
      const m = /SteamPath\s+REG_SZ\s+(.+)/i.exec(stdout);
      resolve(m ? m[1].trim() : null);
    });
  });
}

let lastSteam: SteamScan | null = null;
let lastSteamError: string | null = null;

export function steamStatus(ctx: AppContext) {
  const count = ctx.library.allOfKinds(['game'], true).filter((g) => g.source === 'steam').length;
  return { installed: !!lastSteam, path: lastSteam?.steamPath ?? null, libraries: lastSteam?.libraries ?? [], gameCount: count, error: lastSteamError };
}

export async function discoverGames(ctx: AppContext): Promise<number> {
  if (!ctx.settings.get('games.steamEnabled')) return 0;
  const reg = await readSteamRegistry();
  const steamPath = candidateSteamPaths(reg).find((p) => existsSync(join(p, 'steamapps')));
  if (!steamPath) {
    lastSteam = null;
    lastSteamError = 'Steam installation not found';
    return 0;
  }
  try {
    const scan = scanSteam(steamPath);
    lastSteam = scan;
    lastSteamError = scan.errors.length ? scan.errors.join('; ') : null;
    const seen = new Set<string>();
    ctx.db.tx(() => {
      for (const g of scan.games) {
        const uid = `steam:${g.appId}`;
        seen.add(uid);
        ctx.library.upsert({
          uid,
          kind: 'game',
          source: 'steam',
          name: g.name,
          path: g.installDir || steamPath,
          size: g.sizeOnDisk,
          mtime: g.lastUpdated,
          meta: {
            appId: g.appId, library: g.library, installDir: g.installDir, sizeOnDisk: g.sizeOnDisk, lastUpdated: g.lastUpdated, lastPlayed: g.lastPlayed,
            playtimeMinutes: g.playtimeMinutes, installed: g.installed, coverPath: g.coverPath, heroPath: g.heroPath, logoPath: g.logoPath, headerPath: g.headerPath,
          },
        });
      }
    });
    ctx.library.pruneSource('steam', 'game', seen);
    ctx.search.invalidate();
    return scan.games.length;
  } catch (e) {
    lastSteamError = (e as Error).message;
    return 0;
  }
}
