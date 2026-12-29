import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isValidAumid, scanStartMenu, startMenuDirs } from '../src/main/services/apps';
import { tempDir } from './helpers';

describe('Start Menu discovery', () => {
  it('finds shortcuts, skips uninstallers and docs, and de-duplicates by name', () => {
    const user = tempDir('jesta-sm-user-');
    const common = tempDir('jesta-sm-common-');
    mkdirSync(join(user, 'Tools', 'Deep', 'Deeper'), { recursive: true });
    writeFileSync(join(user, 'Editor.lnk'), '');
    writeFileSync(join(user, 'Tools', 'Uninstall Editor.lnk'), '');
    writeFileSync(join(user, 'Tools', 'Editor Help.lnk'), '');
    writeFileSync(join(user, 'Tools', 'Deep', 'Deeper', 'Profiler.lnk'), '');
    writeFileSync(join(user, 'Tools', 'Setup Thing.lnk'), '');
    writeFileSync(join(user, 'Website.url'), '');
    writeFileSync(join(user, 'notes.txt'), '');
    writeFileSync(join(common, 'Editor.lnk'), '');
    writeFileSync(join(common, 'Player.lnk'), '');
    const targets: Record<string, string> = {
      'Editor.lnk': 'C:\\Program Files\\Editor\\editor.exe',
      'Profiler.lnk': 'C:\\Program Files\\Prof\\prof.exe',
      'Setup Thing.lnk': 'C:\\Program Files\\Thing\\setup.exe',
      'Player.lnk': 'C:\\Program Files\\Player\\player.exe',
    };
    const reader = (lnk: string) => {
      const t = targets[lnk.split(/[\\/]/).pop()!];
      return t ? { target: t } : null;
    };
    const apps = scanStartMenu([user, common], reader);
    const names = apps.map((a) => a.name).sort();
    expect(names).toEqual(['Editor', 'Player', 'Profiler']);
    const editor = apps.find((a) => a.name === 'Editor')!;
    expect(editor.source).toBe('startmenu');
    expect(editor.target).toMatch(/editor\.exe$/);
    expect(new Set(apps.map((a) => a.uid)).size).toBe(apps.length);
  });

  it('tolerates missing directories', () => {
    expect(scanStartMenu(['Z:\\nope\\nothing'], () => null)).toEqual([]);
  });

  it('derives Start Menu folders from the environment', () => {
    const dirs = startMenuDirs({ APPDATA: 'C:\\Users\\u\\AppData\\Roaming', ProgramData: 'C:\\ProgramData' });
    expect(dirs).toHaveLength(2);
    expect(dirs[0]).toMatch(/Start Menu[\\/]Programs$/);
    expect(startMenuDirs({})).toEqual([]);
  });

  it('only accepts well-formed packaged app ids', () => {
    expect(isValidAumid('Microsoft.WindowsCalculator_8wekyb3d8bbwe!App')).toBe(true);
    expect(isValidAumid('Microsoft.Foo!App & calc.exe')).toBe(false);
    expect(isValidAumid('NoBang')).toBe(false);
    expect(isValidAumid('a!b"; rm')).toBe(false);
  });
});
