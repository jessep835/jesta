// Games from other launchers, read from the launchers' own local files (read-only).
//  • Epic Games: install manifests (*.item) plus the launcher's catalog cache for artwork.
//  • GOG Galaxy: the per-game registry keys GOG writes on install.
// Nothing is invented: a game appears only if its launcher recorded an install.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';

export interface LauncherGame {
  uid: string;
  source: 'epic' | 'gog';
  name: string;
  installDir: string;
  /** Main executable, when the launcher records one. */
  exePath: string | null;
  /** Executable names (lower-case) that mean the game is running. */
  processNames: string[];
  sizeOnDisk: number;
  meta: Record<string, unknown>;
}

const SAFE_ID = /^[A-Za-z0-9_.-]{1,128}$/;
const SKIP_EXE = /^(unins|uninstall|setup|crash|report|redist|vc_?redist|dxsetup|dotnet|ue4prereq|easyanticheat_setup|be_?service|installer)/i;

/** Executables in a game folder (top level and one level down), used to tell when it's running. */
export function gameExecutables(dir: string, extra: string[] = []): string[] {
  const out = new Set(extra.map((e) => basename(e).toLowerCase()).filter(Boolean));
  const scan = (d: string, depth: number) => {
    let entries;
    try {
      entries = readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.isFile() && /\.exe$/i.test(e.name) && !SKIP_EXE.test(e.name)) out.add(e.name.toLowerCase());
      else if (e.isDirectory() && depth < 1 && !/^(redist|_commonredist|directx|support|prereq)/i.test(e.name)) scan(join(d, e.name), depth + 1);
    }
  };
  scan(dir, 0);
  return [...out].slice(0, 40);
}

// ── Epic Games ────────────────────────────────────────────────────────

interface EpicArt { cover: string | null; hero: string | null; logo: string | null }

const epicImageUrl = (u: unknown): string | null => {
  if (typeof u !== 'string') return null;
  try {
    const url = new URL(u);
    return url.protocol === 'https:' && /(^|\.)(epicgames\.com|unrealengine\.com|epicgames\.net)$/.test(url.hostname) ? url.toString() : null;
  } catch {
    return null;
  }
};

/** Artwork per catalog item id, from the launcher's base64 JSON catalog cache. */
export function readEpicCatalog(file: string): Map<string, EpicArt> {
  const out = new Map<string, EpicArt>();
  try {
    const raw = readFileSync(file, 'utf8');
    const list = JSON.parse(Buffer.from(raw, 'base64').toString('utf8')) as unknown;
    if (!Array.isArray(list)) return out;
    for (const e of list as Record<string, unknown>[]) {
      if (!e || typeof e.id !== 'string') continue;
      const imgs = Array.isArray(e.keyImages) ? (e.keyImages as Record<string, unknown>[]) : [];
      const find = (...types: string[]) => {
        for (const t of types) {
          const hit = imgs.find((k) => k && k.type === t);
          const u = hit && epicImageUrl(hit.url);
          if (u) return u;
        }
        return null;
      };
      out.set(e.id, { cover: find('DieselGameBoxTall', 'OfferImageTall', 'Thumbnail'), hero: find('DieselGameBox', 'OfferImageWide', 'DieselStoreFrontWide'), logo: find('DieselGameBoxLogo') });
    }
  } catch {
    /* no or unreadable cache: games still appear, without artwork */
  }
  return out;
}

export function scanEpic(programData: string): LauncherGame[] {
  const base = join(programData, 'Epic', 'EpicGamesLauncher', 'Data');
  const dir = join(base, 'Manifests');
  if (!existsSync(dir)) return [];
  const art = readEpicCatalog(join(base, 'Catalog', 'catcache.bin'));
  const games: LauncherGame[] = [];
  let files: string[] = [];
  try {
    files = readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.item'));
  } catch {
    return [];
  }
  for (const f of files) {
    let m: Record<string, unknown>;
    try {
      m = JSON.parse(readFileSync(join(dir, f), 'utf8')) as Record<string, unknown>;
    } catch {
      continue;
    }
    const cats = Array.isArray(m.AppCategories) ? m.AppCategories.map(String) : [];
    if (!cats.includes('games') || m.bIsIncompleteInstall === true) continue;
    // DLC and add-ons point at their parent game.
    if (typeof m.MainGameAppName === 'string' && m.MainGameAppName !== m.AppName) continue;
    const appName = String(m.AppName ?? '');
    const ns = String(m.CatalogNamespace ?? '');
    const itemId = String(m.CatalogItemId ?? '');
    const installDir = String(m.InstallLocation ?? '');
    const name = String(m.DisplayName ?? '').trim();
    if (!SAFE_ID.test(appName) || !SAFE_ID.test(ns) || !SAFE_ID.test(itemId) || !name || !installDir || !existsSync(installDir)) continue;
    const exeRel = String(m.LaunchExecutable ?? '');
    const exePath = exeRel ? join(installDir, exeRel) : null;
    const a = art.get(itemId);
    games.push({
      uid: `epic:${appName}`,
      source: 'epic',
      name,
      installDir,
      exePath: exePath && existsSync(exePath) ? exePath : null,
      processNames: gameExecutables(installDir, exePath ? [exePath] : []),
      sizeOnDisk: Number(m.InstallSize) || 0,
      meta: { appName, namespace: ns, catalogItemId: itemId, coverUrl: a?.cover ?? null, heroUrl: a?.hero ?? null, logoUrl: a?.logo ?? null, version: String(m.AppVersionString ?? '') },
    });
  }
  return games;
}

/** The launcher URL that starts an Epic game without opening the launcher's window. */
export function epicLaunchUrl(meta: Record<string, unknown>): string | null {
  const ns = String(meta.namespace ?? '');
  const item = String(meta.catalogItemId ?? '');
  const app = String(meta.appName ?? '');
  if (![ns, item, app].every((x) => SAFE_ID.test(x))) return null;
  return `com.epicgames.launcher://apps/${ns}%3A${item}%3A${app}?action=launch&silent=true`;
}

// ── GOG Galaxy ────────────────────────────────────────────────────────

/** Parse `reg query HKLM\SOFTWARE\WOW6432Node\GOG.com\Games /s` output. */
export function parseGogRegistry(output: string): LauncherGame[] {
  const games: LauncherGame[] = [];
  const blocks = output.split(/\r?\n(?=HKEY_)/);
  for (const block of blocks) {
    const lines = block.split(/\r?\n/);
    const key = /\\Games\\(\d+)\s*$/i.exec(lines[0] ?? '');
    if (!key) continue;
    const vals: Record<string, string> = {};
    for (const l of lines.slice(1)) {
      const m = /^\s+(\S+)\s+REG_\w+\s+(.*)$/.exec(l);
      if (m) vals[m[1].toLowerCase()] = m[2].trim();
    }
    const name = vals.gamename || vals.startmenu;
    const dir = vals.path;
    const exe = vals.exe;
    if (!name || !dir || !exe) continue;
    games.push({
      uid: `gog:${key[1]}`,
      source: 'gog',
      name,
      installDir: dir,
      exePath: exe,
      processNames: [basename(exe).toLowerCase()],
      sizeOnDisk: 0,
      meta: { gogId: key[1], launchArgs: vals.launchparam ?? '', workingDir: vals.workingdir || dir },
    });
  }
  return games;
}
