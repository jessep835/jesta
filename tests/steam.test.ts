import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseVdf, vget, vstr } from '../src/shared/vdf';
import { candidateSteamPaths, findArtwork, isLikelyGame, readLibraryFolders, readLocalUsage, scanSteam } from '../src/main/services/steam';
import { tempDir } from './helpers';

describe('VDF parser', () => {
  it('parses nested objects, escapes, comments and case-insensitive lookups', () => {
    const v = parseVdf(`// comment
"AppState"
{
  "appid"   "424242"
  "name"    "Skyline Drift \\"Prime\\""
  "InstallDir" "C:\\\\Games\\\\Skyline Drift"
  "UserConfig" { "language" "english" }
}`);
    expect(vstr(v, 'appstate', 'APPID')).toBe('424242');
    expect(vstr(v, 'AppState', 'name')).toBe('Skyline Drift "Prime"');
    expect(vstr(v, 'AppState', 'installdir')).toBe('C:\\Games\\Skyline Drift');
    expect(vget(v, 'AppState', 'UserConfig')).toEqual({ language: 'english' });
    expect(vstr(v, 'missing')).toBeUndefined();
  });

  it('rejects truncated input with a clear error (callers treat the file as unreadable)', () => {
    expect(() => parseVdf('"a" { "b" "c"')).toThrow(/end of VDF/);
  });
});

/** Build a fake Steam install mirroring the real on-disk layout. */
function fakeSteam() {
  const root = tempDir('jesta-steam-');
  const steam = join(root, 'Steam');
  const lib2 = join(root, 'Library2');
  mkdirSync(join(steam, 'steamapps', 'common'), { recursive: true });
  mkdirSync(join(lib2, 'steamapps', 'common'), { recursive: true });
  writeFileSync(join(steam, 'steamapps', 'libraryfolders.vdf'), `"libraryfolders"
{
  "0" { "path" "${steam.replace(/\\/g, '\\\\')}" "apps" { "100" "1" } }
  "1" { "path" "${lib2.replace(/\\/g, '\\\\')}" "apps" { "200" "1" } }
  "2" { "path" "Z:\\\\does\\\\not\\\\exist" }
}`);
  const manifest = (dir: string, id: string, name: string, flags: number, extra = '') =>
    writeFileSync(join(dir, 'steamapps', `appmanifest_${id}.acf`), `"AppState" { "appid" "${id}" "name" "${name}" "StateFlags" "${flags}" "installdir" "${name}" "SizeOnDisk" "1048576" "LastUpdated" "1700000000" ${extra} }`);
  manifest(steam, '100', 'Space Game', 4, '"LastPlayed" "1700000100"');
  manifest(lib2, '200', 'Puzzle Game', 6);
  manifest(steam, '228980', 'Steamworks Common Redistributables', 4);
  manifest(lib2, '300', 'Half Downloaded', 1026);
  writeFileSync(join(steam, 'steamapps', 'appmanifest_999.acf'), 'garbage {{{');
  // usage from localconfig
  mkdirSync(join(steam, 'userdata', '42', 'config'), { recursive: true });
  writeFileSync(join(steam, 'userdata', '42', 'config', 'localconfig.vdf'), `"UserLocalConfigStore" { "Software" { "Valve" { "Steam" { "apps" {
    "100" { "LastPlayed" "1700000500" "Playtime" "125" }
    "200" { "LastPlayed" "0" "Playtime" "3" }
  } } } } }`);
  // artwork: hashed (new) layout for 100, legacy flat layout for 200
  mkdirSync(join(steam, 'appcache', 'librarycache', '100', 'abc123'), { recursive: true });
  writeFileSync(join(steam, 'appcache', 'librarycache', '100', 'library_600x900.jpg'), 'x');
  writeFileSync(join(steam, 'appcache', 'librarycache', '100', 'abc123', 'library_hero.jpg'), 'x');
  writeFileSync(join(steam, 'appcache', 'librarycache', '100', 'logo.png'), 'x');
  writeFileSync(join(steam, 'appcache', 'librarycache', '200_library_600x900.jpg'), 'x');
  return { steam, lib2 };
}

describe('Steam discovery', () => {
  it('reads every existing library folder', () => {
    const { steam, lib2 } = fakeSteam();
    expect(readLibraryFolders(steam).sort()).toEqual([steam, lib2].sort());
  });

  it('reads last-played and play time from local user config', () => {
    const { steam } = fakeSteam();
    const usage = readLocalUsage(steam);
    expect(usage.get('100')).toEqual({ lastPlayed: 1700000500_000, playtime: 125 });
  });

  it('finds artwork in hashed and legacy cache layouts', () => {
    const { steam } = fakeSteam();
    const a = findArtwork(steam, '100');
    expect(a.coverPath).toMatch(/library_600x900\.jpg$/);
    expect(a.heroPath).toMatch(/abc123[\\/]library_hero\.jpg$/);
    expect(a.logoPath).toMatch(/logo\.png$/);
    expect(findArtwork(steam, '200').coverPath).toMatch(/200_library_600x900\.jpg$/);
    expect(findArtwork(steam, '555')).toEqual({ coverPath: null, heroPath: null, logoPath: null, headerPath: null });
  });

  it('scans manifests, skips tools and reports install state without inventing data', () => {
    const { steam, lib2 } = fakeSteam();
    const scan = scanSteam(steam);
    const byId = Object.fromEntries(scan.games.map((g) => [g.appId, g]));
    expect(Object.keys(byId).sort()).toEqual(['100', '200', '300']);
    expect(byId['100']).toMatchObject({ name: 'Space Game', installed: true, playtimeMinutes: 125, lastPlayed: 1700000500_000, sizeOnDisk: 1048576, library: steam });
    expect(byId['100'].installDir).toBe(join(steam, 'steamapps', 'common', 'Space Game'));
    expect(byId['200']).toMatchObject({ installed: true, library: lib2, lastPlayed: 0, playtimeMinutes: 3 });
    expect(byId['300'].installed).toBe(false);
    expect(scan.errors.some((e) => e.includes('999'))).toBe(true);
    expect(isLikelyGame('228980', 'Steamworks Common Redistributables')).toBe(false);
    expect(isLikelyGame('100', 'Space Game')).toBe(true);
  });

  it('proposes the registry path first, then common install locations', () => {
    const c = candidateSteamPaths('d:/steam');
    expect(c[0].toLowerCase()).toContain('steam');
    expect(c.length).toBeGreaterThan(1);
  });

  // Runs only on a machine that actually has Steam installed in the default location.
  const realSteam = 'C:\\Program Files (x86)\\Steam';
  it.runIf(existsSync(join(realSteam, 'steamapps')))('scans the real local Steam installation', () => {
    const scan = scanSteam(realSteam);
    expect(scan.libraries.length).toBeGreaterThan(0);
    for (const g of scan.games) {
      expect(g.appId).toMatch(/^\d+$/);
      expect(g.name.length).toBeGreaterThan(0);
    }
  });
});
