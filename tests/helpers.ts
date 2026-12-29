import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach } from 'vitest';
import { Database } from '../src/main/db/database';

const dirs: string[] = [];
const dbs: Database[] = [];

/** A fresh temp directory removed after each test. */
export function tempDir(prefix = 'jesta-test-'): string {
  const d = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(d);
  return d;
}

/** A fresh on-disk database (with all migrations applied) in a temp directory. */
export function tempDb(dir = tempDir()): { db: Database; file: string; dir: string } {
  const file = join(dir, 'jesta.db');
  const db = new Database(file);
  dbs.push(db);
  return { db, file, dir };
}

export function reopen(file: string): Database {
  const db = new Database(file);
  dbs.push(db);
  return db;
}

afterEach(() => {
  for (const db of dbs.splice(0)) {
    try {
      db.close();
    } catch {
      /* already closed */
    }
  }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
