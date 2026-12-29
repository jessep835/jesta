import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mapAudiusTrack, mapStation, remoteId, safeUrl, StreamingService } from '../src/main/services/streaming';
import { aumidFor, epicLaunchUrl, parseGogRegistry, parseMicrosoftGameConfig, scanEpic, scanXboxGames } from '../src/main/services/launchers';
import { parseRunningAppId, parseTasklist, processNamesFor } from '../src/main/services/game-activity';
import type { LibraryItem } from '../src/shared/types';
import { tempDb, tempDir } from './helpers';

describe('streamed music mapping', () => {
  it('maps Audius tracks to playable remote tracks', () => {
    const t = mapAudiusTrack({ id: 'Ab12', title: ' Night Drive ', user: { name: 'Nova' }, duration: 215, genre: 'Electronic', play_count: 1234, artwork: { '480x480': 'https://img.example/a.jpg' }, permalink: '/nova/night-drive' }, 'https://api.audius.co');
    expect(t).toMatchObject({ title: 'Night Drive', artist: 'Nova', duration: 215, remote: { provider: 'audius', sourceId: 'Ab12', live: false, artUrl: 'https://img.example/a.jpg', pageUrl: 'https://audius.co/nova/night-drive' } });
    expect(t!.remote!.streamUrl).toBe('https://api.audius.co/v1/tracks/Ab12/stream?app_name=JESTA');
    expect(t!.id).toBeLessThan(0);
  });

  it('rejects unstreamable or malformed Audius tracks', () => {
    expect(mapAudiusTrack({ id: 'x1', is_streamable: false }, 'https://h')).toBeNull();
    expect(mapAudiusTrack({ id: '../etc' }, 'https://h')).toBeNull();
    expect(mapAudiusTrack(null, 'https://h')).toBeNull();
  });

  it('maps radio stations, preferring the resolved stream and dropping broken ones', () => {
    const base = { stationuuid: '96062a7b-0601-11e8-ae97-52543be04c81', name: 'Jazz FM', url: 'http://a/stream.pls', url_resolved: 'https://a/stream', favicon: 'javascript:alert(1)', tags: 'jazz,smooth,soul,blues', country: 'Germany', codec: 'MP3', bitrate: 128, lastcheckok: 1 };
    const s = mapStation(base)!;
    expect(s).toMatchObject({ title: 'Jazz FM', artist: 'Germany', duration: 0, remote: { provider: 'radio', live: true, streamUrl: 'https://a/stream', artUrl: null, detail: 'jazz, smooth, soul · MP3 · 128 kbps' } });
    expect(mapStation({ ...base, lastcheckok: 0 })).toBeNull();
    expect(mapStation({ ...base, url: 'ftp://x', url_resolved: '' })).toBeNull();
  });

  it('accepts only http(s) URLs', () => {
    expect(safeUrl('https://x.y/z')).toBe('https://x.y/z');
    expect(safeUrl('file:///C:/a')).toBeNull();
    expect(safeUrl('data:audio/mp3;base64,AA')).toBeNull();
    expect(safeUrl(42)).toBeNull();
  });

  it('gives each streamed item a stable negative id', () => {
    expect(remoteId('radio', 'abc')).toBe(remoteId('radio', 'abc'));
    expect(remoteId('radio', 'abc')).not.toBe(remoteId('audius', 'abc'));
    expect(remoteId('audius', 'zz')).toBeLessThan(0);
  });

  it('saves and forgets streamed tracks', () => {
    const { db } = tempDb();
    const svc = new StreamingService(db, '0.0.0');
    const t = mapAudiusTrack({ id: 'Q1', title: 'Song', user: { name: 'A' }, duration: 10 }, 'https://h')!;
    svc.setSaved(t, true);
    expect(svc.saved().map((x) => [x.title, x.favorite])).toEqual([['Song', true]]);
    expect(svc.savedIds().has(t.id)).toBe(true);
    svc.setSaved(t, false);
    expect(svc.saved()).toEqual([]);
  });
});

function epicFixture() {
  const pd = tempDir('jesta-epic-');
  const data = join(pd, 'Epic', 'EpicGamesLauncher', 'Data');
  const man = join(data, 'Manifests');
  mkdirSync(man, { recursive: true });
  mkdirSync(join(data, 'Catalog'), { recursive: true });
  const game = join(pd, 'Games', 'Skyfall');
  mkdirSync(join(game, 'Bin'), { recursive: true });
  writeFileSync(join(game, 'Skyfall.exe'), '');
  writeFileSync(join(game, 'Bin', 'SkyfallClient.exe'), '');
  writeFileSync(join(game, 'unins000.exe'), '');
  const engine = join(pd, 'UE');
  mkdirSync(engine, { recursive: true });
  const base = { CatalogNamespace: 'ns1', CatalogItemId: 'item1', InstallSize: 5000, bIsIncompleteInstall: false };
  writeFileSync(join(man, 'a.item'), JSON.stringify({ ...base, DisplayName: 'Skyfall', AppName: 'Skyfall', MainGameAppName: 'Skyfall', InstallLocation: game, LaunchExecutable: 'Skyfall.exe', AppCategories: ['public', 'games', 'applications'] }));
  writeFileSync(join(man, 'b.item'), JSON.stringify({ ...base, DisplayName: 'Unreal Engine', AppName: 'UE_5', InstallLocation: engine, AppCategories: ['engines'] }));
  writeFileSync(join(man, 'c.item'), JSON.stringify({ ...base, DisplayName: 'Skyfall DLC', AppName: 'SkyDLC', MainGameAppName: 'Skyfall', InstallLocation: game, AppCategories: ['games'] }));
  writeFileSync(join(man, 'd.item'), JSON.stringify({ ...base, DisplayName: 'Half Installed', AppName: 'Half', InstallLocation: game, AppCategories: ['games'], bIsIncompleteInstall: true }));
  writeFileSync(join(man, 'e.item'), '{not json');
  const catalog = [{ id: 'item1', keyImages: [{ type: 'DieselGameBoxTall', url: 'https://cdn1.epicgames.com/tall.jpg' }, { type: 'DieselGameBox', url: 'https://evil.example/wide.jpg' }] }];
  writeFileSync(join(data, 'Catalog', 'catcache.bin'), Buffer.from(JSON.stringify(catalog)).toString('base64'));
  return { pd, game };
}

describe('Epic Games discovery', () => {
  it('lists installed games only, with artwork from the catalog cache', () => {
    const { pd, game } = epicFixture();
    const games = scanEpic(pd);
    expect(games.map((g) => g.name)).toEqual(['Skyfall']);
    const g = games[0];
    expect(g).toMatchObject({ uid: 'epic:Skyfall', installDir: game, exePath: join(game, 'Skyfall.exe') });
    expect(g.meta).toMatchObject({ appName: 'Skyfall', namespace: 'ns1', catalogItemId: 'item1', coverUrl: 'https://cdn1.epicgames.com/tall.jpg', heroUrl: null });
    expect(g.processNames.sort()).toEqual(['skyfall.exe', 'skyfallclient.exe']);
  });

  it('returns nothing when Epic isn’t installed', () => {
    expect(scanEpic(tempDir('jesta-noepic-'))).toEqual([]);
  });

  it('builds a silent launch URL only from safe ids', () => {
    expect(epicLaunchUrl({ namespace: 'ns1', catalogItemId: 'item1', appName: 'Skyfall' })).toBe('com.epicgames.launcher://apps/ns1%3Aitem1%3ASkyfall?action=launch&silent=true');
    expect(epicLaunchUrl({ namespace: 'ns1', catalogItemId: 'item1', appName: 'x&calc' })).toBeNull();
  });
});

describe('GOG discovery', () => {
  it('parses GOG Galaxy registry entries', () => {
    const out = [
      'HKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node\\GOG.com\\Games\\1207658924',
      '    gameName    REG_SZ    Witchwood Saga',
      '    exe    REG_SZ    D:\\GOG\\Witchwood\\witchwood.exe',
      '    path    REG_SZ    D:\\GOG\\Witchwood',
      '    launchParam    REG_SZ    -nolauncher',
      '    workingDir    REG_SZ    D:\\GOG\\Witchwood',
      '',
      'HKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node\\GOG.com\\Games\\99',
      '    gameName    REG_SZ    Missing Exe',
    ].join('\r\n');
    const games = parseGogRegistry(out);
    expect(games).toHaveLength(1);
    expect(games[0]).toMatchObject({ uid: 'gog:1207658924', name: 'Witchwood Saga', exePath: 'D:\\GOG\\Witchwood\\witchwood.exe', meta: { launchArgs: '-nolauncher' } });
  });
});

describe('running game detection', () => {
  it('reads Steam’s running app id', () => {
    expect(parseRunningAppId('\r\nHKEY_CURRENT_USER\\Software\\Valve\\Steam\r\n    RunningAppID    REG_DWORD    0x7c3b8\r\n')).toBe('508856');
    expect(parseRunningAppId('    RunningAppID    REG_DWORD    0x0')).toBeNull();
    expect(parseRunningAppId('')).toBeNull();
  });

  it('parses the Windows process list', () => {
    const procs = parseTasklist('"System Idle Process","0","Services","0","8 K"\r\n"Skyfall.exe","4412","Console","1","512,000 K"\r\n');
    expect(procs.has('skyfall.exe')).toBe(true);
    expect(procs.has('system idle process')).toBe(true);
  });

  it('falls back to the item’s own program file', () => {
    const item = { path: 'C:\\Games\\Thing\\Thing.exe', meta: {} } as unknown as LibraryItem;
    expect(processNamesFor(item)).toEqual(['thing.exe']);
  });
});

describe('Xbox app and Microsoft Store games', () => {
  const cfg = (identity: string, name: string, exe = 'Game.exe') => `<?xml version="1.0"?>
<Game configVersion="1">
  <Identity Name="${identity}" Publisher="CN=Example" Version="1.0.0.0"/>
  <ExecutableList>
    <!-- <Executable Name="Commented.exe" Id="Nope"/> -->
    <Executable Name="${exe}" TargetDeviceFamily="PC" Id="Game"/>
  </ExecutableList>
  <ShellVisuals DefaultDisplayName="${name}" PublisherDisplayName="Example" Square150x150Logo="Assets/Logo.png" StoreLogo="StoreLogo.png"/>
</Game>`;

  it('reads MicrosoftGame.config, ignoring comments', () => {
    expect(parseMicrosoftGameConfig(cfg('Example.BlockQuest', 'Block Quest', 'BlockQuest.exe'))).toEqual({ identity: 'Example.BlockQuest', name: 'Block Quest', executables: ['blockquest.exe'], appId: 'Game', logos: ['Assets/Logo.png', 'StoreLogo.png'] });
    expect(parseMicrosoftGameConfig('<Game/>')).toBeNull();
  });

  it('finds the launch id for a package', () => {
    const apps = [{ name: 'A', aumid: 'Example.BlockQuest_abc123!App' }, { name: 'B', aumid: 'Example.BlockQuest_abc123!Game' }, { name: 'C', aumid: 'Other_1!App' }];
    expect(aumidFor(apps, 'Example.BlockQuest', 'Game')).toBe('Example.BlockQuest_abc123!Game');
    expect(aumidFor(apps, 'example.blockquest')).toBe('Example.BlockQuest_abc123!App');
    expect(aumidFor(apps, 'Missing.Game')).toBeNull();
  });

  it('lists installed games and known Store games, skipping leftovers and duplicates', () => {
    const root = tempDir('jesta-xbox-');
    const add = (folder: string, xml: string, logo?: string) => {
      const content = join(root, folder, 'Content');
      mkdirSync(join(content, 'Assets'), { recursive: true });
      writeFileSync(join(content, 'MicrosoftGame.config'), xml);
      if (logo) writeFileSync(join(content, logo), 'png');
    };
    add('Block Quest', cfg('Example.BlockQuest', 'Block Quest', 'BlockQuest.exe'), 'Assets/Logo.scale-200.png');
    add('Uninstalled', cfg('Example.Gone', 'Gone Game'));
    add('Roblox', cfg('ROBLOXCorporation.RobloxGDK', 'Roblox', 'RobloxPlayerBeta.exe'));
    const apps = [
      { name: 'Block Quest', aumid: 'Example.BlockQuest_abc!Game' },
      { name: 'Roblox', aumid: 'ROBLOXCorporation.RobloxGDK_55nm!Game' },
      { name: 'Roblox', aumid: 'ROBLOXCORPORATION.ROBLOX_55nm!App' },
      { name: 'Minecraft for Windows', aumid: 'Microsoft.MinecraftUWP_8wek!Game' },
    ];
    const games = scanXboxGames([root], apps);
    expect(games.map((g) => g.name).sort()).toEqual(['Block Quest', 'Minecraft for Windows', 'Roblox']);
    const bq = games.find((g) => g.name === 'Block Quest')!;
    expect(bq).toMatchObject({ uid: 'xbox:example.blockquest', source: 'xbox', meta: { aumid: 'Example.BlockQuest_abc!Game', artStyle: 'logo' } });
    expect(String(bq.meta.logoPath)).toMatch(/Logo\.scale-200\.png$/);
    expect(games.find((g) => g.name === 'Roblox')!.meta.aumid).toBe('ROBLOXCorporation.RobloxGDK_55nm!Game');
    expect(games.find((g) => g.name === 'Minecraft for Windows')!.processNames).toContain('minecraft.windows.exe');
  });
});
