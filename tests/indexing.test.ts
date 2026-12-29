import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { walk, type WalkEntry } from '../src/main/workers/walker';
import { entryToItem, fileUid } from '../src/main/services/indexer';
import { titleFromFilename } from '../src/main/workers/indexer-worker';
import { categoryForExt, compileExcludes } from '../src/shared/defaults';
import { LibraryStore } from '../src/main/services/library';
import { tempDb, tempDir } from './helpers';

vi.mock('electron', () => ({ shell: { openPath: vi.fn(), showItemInFolder: vi.fn(), openExternal: vi.fn() } }));

async function collect(gen: AsyncGenerator<WalkEntry>) {
  const out: WalkEntry[] = [];
  for await (const e of gen) out.push(e);
  return out;
}

function tree() {
  const root = tempDir('jesta-walk-');
  mkdirSync(join(root, 'docs', 'sub'), { recursive: true });
  mkdirSync(join(root, 'node_modules', 'pkg'), { recursive: true });
  mkdirSync(join(root, '.git'), { recursive: true });
  writeFileSync(join(root, 'docs', 'report.pdf'), 'pdf');
  writeFileSync(join(root, 'docs', 'sub', 'song.mp3'), 'mp3');
  writeFileSync(join(root, 'docs', 'sub', 'scratch.tmp'), 'tmp');
  writeFileSync(join(root, 'node_modules', 'pkg', 'index.js'), 'js');
  writeFileSync(join(root, '.git', 'HEAD'), 'ref');
  writeFileSync(join(root, '~$lock.docx'), 'x');
  return root;
}

describe('exclusions', () => {
  it('matches folder names exactly and wildcards case-insensitively', () => {
    const ex = compileExcludes(['node_modules', '*.tmp', '~$*', '']);
    expect(ex('node_modules')).toBe(true);
    expect(ex('Node_Modules')).toBe(true);
    expect(ex('node_modules_backup')).toBe(false);
    expect(ex('a.TMP')).toBe(true);
    expect(ex('~$lock.docx')).toBe(true);
    expect(ex('report.pdf')).toBe(false);
  });
});

describe('walker', () => {
  it('walks recursively, honouring exclusions and directory reporting', async () => {
    const root = tree();
    const entries = await collect(walk(root, { exclude: compileExcludes(['node_modules', '.git', '*.tmp', '~$*']), includeDirs: true }));
    const rel = entries.map((e) => e.path.slice(root.length + 1).replace(/\\/g, '/')).sort();
    expect(rel).toEqual(['docs', 'docs/report.pdf', 'docs/sub', 'docs/sub/song.mp3']);
    const pdf = entries.find((e) => e.name === 'report.pdf')!;
    expect(pdf).toMatchObject({ ext: 'pdf', isDir: false, size: 3 });
    expect(pdf.mtime).toBeGreaterThan(0);
  });

  it('filters by extension for media scans and can be cancelled', async () => {
    const root = tree();
    const audio = await collect(walk(root, { exclude: () => false, fileFilter: (ext) => ext === 'mp3' }));
    expect(audio.map((e) => e.name)).toEqual(['song.mp3']);
    let n = 0;
    const cancelled = await collect(walk(root, { exclude: () => false, includeDirs: true, cancelled: () => ++n > 2 }));
    expect(cancelled.length).toBeLessThan(5);
  });

  it('waits on the pause gate', async () => {
    const root = tree();
    const gate = vi.fn(async () => undefined);
    await collect(walk(root, { exclude: () => false, gate }));
    expect(gate).toHaveBeenCalled();
  });
});

describe('indexed entries', () => {
  it('map to library items with stable ids and categories', () => {
    const item = entryToItem({ path: 'C:\\Docs\\Plan.XLSX', name: 'Plan.XLSX', ext: 'xlsx', isDir: false, size: 10, mtime: 5 }, 3, 9);
    expect(item).toMatchObject({ uid: 'file:c:\\docs\\plan.xlsx', kind: 'file', source: 'index', category: 'spreadsheet', rootId: 3, scanId: 9 });
    expect(entryToItem({ path: 'C:\\Docs', name: 'Docs', ext: '', isDir: true, size: 0, mtime: 0 }, 1, 1)).toMatchObject({ kind: 'folder', category: null });
    expect(fileUid('C:\\A.txt')).toBe(fileUid('c:\\a.TXT'));
    expect(categoryForExt('mkv')).toBe('video');
    expect(categoryForExt('weird')).toBe('other');
  });

  it('incremental re-scan updates in place rather than duplicating', () => {
    const { db } = tempDb();
    const lib = new LibraryStore(db);
    const root = lib.addRoot('C:\\D', 'files');
    const e = { path: 'C:\\D\\a.txt', name: 'a.txt', ext: 'txt', isDir: false, size: 1, mtime: 1 };
    lib.upsertFiles([entryToItem(e, root.id, 1)]);
    lib.upsertFiles([entryToItem({ ...e, size: 2, mtime: 2 }, root.id, 2)]);
    const page = lib.query({});
    expect(page.total).toBe(1);
    expect(page.items[0]).toMatchObject({ size: 2, mtime: 2 });
  });
});

describe('media metadata fallbacks', () => {
  it('derives track number, artist and title from file names', () => {
    expect(titleFromFilename('C:\\M\\03 - Artist Name - Song_Title.mp3')).toEqual({ trackNo: 3, artist: 'Artist Name', title: 'Song Title' });
    expect(titleFromFilename('C:\\M\\07. Interlude.flac')).toEqual({ trackNo: 7, artist: '', title: 'Interlude' });
    expect(titleFromFilename('/m/Just a Song.ogg')).toEqual({ trackNo: 0, artist: '', title: 'Just a Song' });
  });
});

describe('launcher argument parsing', () => {
  it('splits arguments respecting quotes without any shell expansion', async () => {
    const { splitArgs } = await import('../src/main/launcher');
    expect(splitArgs('-windowed -w 1280')).toEqual(['-windowed', '-w', '1280']);
    expect(splitArgs('--path "C:\\Program Files\\X" -v')).toEqual(['--path', 'C:\\Program Files\\X', '-v']);
    expect(splitArgs('"" a')).toEqual(['', 'a']);
    expect(splitArgs('a & del *.* | calc')).toEqual(['a', '&', 'del', '*.*', '|', 'calc']);
    expect(splitArgs('   ')).toEqual([]);
  });
});
