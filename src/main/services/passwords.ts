// Saved passwords. Each password is encrypted with Electron's safeStorage, which on Windows
// uses DPAPI: only this Windows user account on this PC can decrypt it. Nothing is synced or
// uploaded. Usernames and sites are stored in the clear so the list can be shown and searched.

import { safeStorage } from 'electron';
import type { Database } from '../db/database';
import { newId } from './ids';

export interface SavedLogin { id: string; origin: string; username: string; createdAt: number; updatedAt: number; lastUsed: number | null }
interface Row { id: string; origin: string; username: string; secret: Uint8Array; created_at: number; updated_at: number; last_used: number | null }

const toLogin = (r: Row): SavedLogin => ({ id: r.id, origin: r.origin, username: r.username, createdAt: r.created_at, updatedAt: r.updated_at, lastUsed: r.last_used });

/** The origin a password belongs to: scheme + host + port. Only https (and local dev hosts) qualify. */
export function loginOrigin(url: string): string | null {
  try {
    const u = new URL(url);
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]' || u.hostname.endsWith('.localhost');
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** Parse the CSV that Chrome, Edge, Brave, Firefox and most password managers export. */
export function parsePasswordCsv(csv: string): { url: string; username: string; password: string }[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const text = csv.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  const head = (rows.shift() ?? []).map((h) => h.trim().toLowerCase());
  const col = (...names: string[]) => head.findIndex((h) => names.includes(h));
  const iu = col('url', 'login_uri', 'website', 'origin', 'login url');
  const in_ = col('username', 'login_username', 'user', 'login', 'email');
  const ip = col('password', 'login_password');
  if (iu < 0 || ip < 0) throw new Error('This CSV has no "url" and "password" columns. Export passwords from your browser as CSV and try again.');
  return rows
    .filter((r) => r.length > Math.max(iu, ip))
    .map((r) => ({ url: r[iu]?.trim() ?? '', username: in_ >= 0 ? (r[in_] ?? '').trim() : '', password: r[ip] ?? '' }))
    .filter((r) => r.url && r.password);
}

export class PasswordStore {
  constructor(private db: Database) {}

  available(): boolean {
    return safeStorage.isEncryptionAvailable();
  }

  list(): SavedLogin[] {
    return this.db.all<Row>('SELECT * FROM logins ORDER BY origin, username').map(toLogin);
  }

  forOrigin(origin: string): SavedLogin[] {
    return this.db.all<Row>('SELECT * FROM logins WHERE origin = ? ORDER BY last_used DESC, username', origin).map(toLogin);
  }

  find(origin: string, username: string): SavedLogin | undefined {
    const r = this.db.get<Row>('SELECT * FROM logins WHERE origin = ? AND username = ?', origin, username);
    return r ? toLogin(r) : undefined;
  }

  /** Decrypt one password. Callers must already have checked who is asking. */
  reveal(id: string): string | null {
    const r = this.db.get<Row>('SELECT secret FROM logins WHERE id = ?', id);
    if (!r) return null;
    return safeStorage.decryptString(Buffer.from(r.secret));
  }

  /** Save or update a login. Returns 'added', 'updated' or 'same'. */
  save(origin: string, username: string, password: string): 'added' | 'updated' | 'same' {
    if (!this.available()) throw new Error('Windows encryption isn’t available, so JESTA can’t store passwords safely.');
    const now = Date.now();
    const existing = this.db.get<Row>('SELECT * FROM logins WHERE origin = ? AND username = ?', origin, username);
    if (existing) {
      if (safeStorage.decryptString(Buffer.from(existing.secret)) === password) return 'same';
      this.db.run('UPDATE logins SET secret = ?, updated_at = ? WHERE id = ?', safeStorage.encryptString(password), now, existing.id);
      return 'updated';
    }
    this.db.run('INSERT INTO logins(id, origin, username, secret, created_at, updated_at, last_used) VALUES (?,?,?,?,?,?,NULL)', newId('pw'), origin, username, safeStorage.encryptString(password), now, now);
    return 'added';
  }

  update(id: string, patch: { username?: string; password?: string }): void {
    const now = Date.now();
    if (patch.username !== undefined) this.db.run('UPDATE logins SET username = ?, updated_at = ? WHERE id = ?', patch.username, now, id);
    if (patch.password !== undefined) this.db.run('UPDATE logins SET secret = ?, updated_at = ? WHERE id = ?', safeStorage.encryptString(patch.password), now, id);
  }

  touch(id: string): void {
    this.db.run('UPDATE logins SET last_used = ? WHERE id = ?', Date.now(), id);
  }

  remove(id: string): void {
    this.db.run('DELETE FROM logins WHERE id = ?', id);
  }

  isNever(origin: string): boolean {
    return !!this.db.get('SELECT 1 AS x FROM login_never WHERE origin = ?', origin);
  }

  setNever(origin: string, never: boolean): void {
    if (never) this.db.run('INSERT OR IGNORE INTO login_never(origin) VALUES (?)', origin);
    else this.db.run('DELETE FROM login_never WHERE origin = ?', origin);
  }

  neverList(): string[] {
    return this.db.all<{ origin: string }>('SELECT origin FROM login_never ORDER BY origin').map((r) => r.origin);
  }

  importCsv(csv: string): { added: number; updated: number; skipped: number } {
    const out = { added: 0, updated: 0, skipped: 0 };
    this.db.tx(() => {
      for (const r of parsePasswordCsv(csv)) {
        const origin = loginOrigin(r.url);
        if (!origin) {
          out.skipped++;
          continue;
        }
        const res = this.save(origin, r.username, r.password);
        if (res === 'added') out.added++;
        else if (res === 'updated') out.updated++;
        else out.skipped++;
      }
    });
    return out;
  }
}
