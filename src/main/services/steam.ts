// Steam library discovery. Reads Steam's own on-disk configuration:
//   <steam>/steamapps/libraryfolders.vdf          → library locations
//   <library>/steamapps/appmanifest_<id>.acf       → installed apps
//   <steam>/userdata/<user>/config/localconfig.vdf → last played / playtime
//   <steam>/appcache/librarycache/<id>/…           → cached artwork
// Games are launched through Steam (steam://rungameid/<id>); ownership and auth are Steam's concern.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseVdf, vget, vstr, type VdfObject } from '../../shared/vdf';

export interface SteamGame {
  appId: string;
  name: string;
  installDir: string;
  library: string;
  sizeOnDisk: number;
  lastUpdated: number;
  lastPlayed: number;
  playtimeMinutes: number;
  installed: boolean;
  coverPath: string | null;
  heroPath: string | null;
  logoPath: string | null;
  headerPath: string | null;
}

export interface SteamScan { steamPath: string; libraries: string[]; games: SteamGame[]; errors: string[] }

/** Redistributables, runtimes and tools that are not games. */
const NON_GAME_IDS = new Set(['228980', '1070560', '1391110', '1628350', '1493710', '2180100', '1826330', '1161040', '1887720', '2348590', '250820', '323910']);
const NON_GAME_NAME = /^(Steamworks Common Redistributables|Steam Linux Runtime|Proton\b|SteamVR\b|Steam Audio|Source SDK|.* Dedicated Server$|.*\bSDK$)/i;

export function isLikelyGame(appId: string, name: string): boolean {
  return !NON_GAME_IDS.has(appId) && !NON_GAME_NAME.test(name);
}

export const STEAM_CDN = (appId: string, file: string) => `https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps/${appId}/${file}`;

export function candidateSteamPaths(registryPath: string | null): string[] {
  const out: string[] = [];
  if (registryPath) out.push(registryPath.replace(/\//g, '\\'));
  const pf86 = process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)';
  out.push(join(pf86, 'Steam'), join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Steam'));
  return [...new Set(out)];
}

function readVdf(file: string): VdfObject | null {
  try {
    return parseVdf(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

export function readLibraryFolders(steamPath: string): string[] {
  const libs = new Set<string>([steamPath]);
  const vdf = readVdf(join(steamPath, 'steamapps', 'libraryfolders.vdf'));
  const root = vget(vdf ?? undefined, 'libraryfolders');
  if (root && typeof root === 'object') {
    for (const [key, value] of Object.entries(root)) {
      if (!/^\d+$/.test(key)) continue;
      const p = typeof value === 'string' ? value : vstr(value, 'path');
      if (p) libs.add(p.replace(/\\\\/g, '\\'));
    }
  }
  return [...libs].filter((p) => existsSync(join(p, 'steamapps')));
}

/** Map appid → {lastPlayed, playtime} merged across all local Steam users (most recent wins). */
export function readLocalUsage(steamPath: string): Map<string, { lastPlayed: number; playtime: number }> {
  const out = new Map<string, { lastPlayed: number; playtime: number }>();
  const userdata = join(steamPath, 'userdata');
  if (!existsSync(userdata)) return out;
  for (const user of safeReaddir(userdata)) {
    const vdf = readVdf(join(userdata, user, 'config', 'localconfig.vdf'));
    const apps = vget(vdf ?? undefined, 'UserLocalConfigStore', 'Software', 'Valve', 'Steam', 'apps');
    if (!apps || typeof apps === 'string') continue;
    for (const [appId, data] of Object.entries(apps)) {
      const lp = Number(vstr(data, 'LastPlayed') ?? 0) * 1000;
      const pt = Number(vstr(data, 'Playtime') ?? 0);
      const prev = out.get(appId);
      if (!prev || lp > prev.lastPlayed) out.set(appId, { lastPlayed: lp || prev?.lastPlayed || 0, playtime: Math.max(pt, prev?.playtime ?? 0) });
    }
  }
  return out;
}

function safeReaddir(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/** Find artwork for an app in Steam's library cache (supports both the flat legacy and hashed-folder layouts). */
export function findArtwork(steamPath: string, appId: string): Pick<SteamGame, 'coverPath' | 'heroPath' | 'logoPath' | 'headerPath'> {
  const cache = join(steamPath, 'appcache', 'librarycache');
  const found: Record<string, string> = {};
  const dir = join(cache, appId);
  const visit = (d: string, depth: number) => {
    for (const f of safeReaddir(d)) {
      const full = join(d, f);
      if (/\.(jpg|png)$/i.test(f)) {
        const base = f.toLowerCase().replace(/\.(jpg|png)$/, '');
        if (!found[base]) found[base] = full;
      } else if (depth < 2) {
        try {
          if (statSync(full).isDirectory()) visit(full, depth + 1);
        } catch {
          /* ignore */
        }
      }
    }
  };
  if (existsSync(dir)) visit(dir, 0);
  // legacy flat layout: <appid>_library_600x900.jpg
  for (const name of ['library_600x900', 'library_hero', 'logo', 'header']) {
    if (!found[name]) {
      for (const ext of ['jpg', 'png']) {
        const p = join(cache, `${appId}_${name}.${ext}`);
        if (existsSync(p)) {
          found[name] = p;
          break;
        }
      }
    }
  }
  return {
    coverPath: found['library_600x900'] ?? found['library_capsule'] ?? null,
    heroPath: found['library_hero'] ?? null,
    logoPath: found['logo'] ?? null,
    headerPath: found['library_header'] ?? found['header'] ?? null,
  };
}

export function scanSteam(steamPath: string): SteamScan {
  const errors: string[] = [];
  const libraries = readLibraryFolders(steamPath);
  const usage = readLocalUsage(steamPath);
  const games: SteamGame[] = [];
  const seen = new Set<string>();
  for (const lib of libraries) {
    const appsDir = join(lib, 'steamapps');
    for (const f of safeReaddir(appsDir)) {
      const m = /^appmanifest_(\d+)\.acf$/i.exec(f);
      if (!m) continue;
      const vdf = readVdf(join(appsDir, f));
      const state = vget(vdf ?? undefined, 'AppState');
      if (!state || typeof state === 'string') {
        errors.push(`Unreadable manifest ${f}`);
        continue;
      }
      const appId = vstr(state, 'appid') ?? m[1];
      const name = vstr(state, 'name') ?? '';
      if (!name || seen.has(appId) || !isLikelyGame(appId, name)) continue;
      seen.add(appId);
      const flags = Number(vstr(state, 'StateFlags') ?? 0);
      const installDir = vstr(state, 'installdir') ?? '';
      const u = usage.get(appId);
      const manifestPlayed = Number(vstr(state, 'LastPlayed') ?? 0) * 1000;
      games.push({
        appId,
        name,
        installDir: installDir ? join(appsDir, 'common', installDir) : '',
        library: lib,
        sizeOnDisk: Number(vstr(state, 'SizeOnDisk') ?? 0),
        lastUpdated: Number(vstr(state, 'LastUpdated') ?? 0) * 1000,
        lastPlayed: Math.max(manifestPlayed, u?.lastPlayed ?? 0),
        playtimeMinutes: u?.playtime ?? 0,
        // StateFlags bit 4 (value 4) = fully installed
        installed: (flags & 4) === 4,
        ...findArtwork(steamPath, appId),
      });
    }
  }
  return { steamPath, libraries, games: games.sort((a, b) => a.name.localeCompare(b.name)), errors };
}
