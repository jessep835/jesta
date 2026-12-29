import { describe, expect, it, vi } from 'vitest';

// A stand-in for Windows DPAPI: reversible, but never the plain text.
vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(Buffer.from(s, 'utf8').map((b) => b ^ 0x5a)),
    decryptString: (b: Buffer) => Buffer.from(b.map((x) => x ^ 0x5a)).toString('utf8'),
  },
}));

import { loginOrigin, parsePasswordCsv, PasswordStore } from '../src/main/services/passwords';
import { tempDb } from './helpers';

describe('saved passwords', () => {
  it('only keeps passwords for https sites and local dev hosts, per exact origin', () => {
    expect(loginOrigin('https://accounts.example.com/login?x=1')).toBe('https://accounts.example.com');
    expect(loginOrigin('https://example.com:8443/')).toBe('https://example.com:8443');
    expect(loginOrigin('http://localhost:3000/')).toBe('http://localhost:3000');
    expect(loginOrigin('http://example.com/')).toBeNull();
    expect(loginOrigin('javascript:alert(1)')).toBeNull();
  });

  it('reads the CSV Chrome, Edge and Firefox export', () => {
    const chrome = 'name,url,username,password,note\r\nex,https://ex.com/,me@ex.com,"p,a""ss",\r\nbad,,x,y,\r\n';
    expect(parsePasswordCsv(chrome)).toEqual([{ url: 'https://ex.com/', username: 'me@ex.com', password: 'p,a"ss' }]);
    const firefox = '"url","username","password","httpRealm"\n"https://mozilla.org","fox","pw1",""\n';
    expect(parsePasswordCsv(firefox)).toEqual([{ url: 'https://mozilla.org', username: 'fox', password: 'pw1' }]);
    expect(() => parsePasswordCsv('a,b\n1,2')).toThrow(/url/);
  });

  it('stores passwords encrypted and updates instead of duplicating', () => {
    const { db } = tempDb();
    const store = new PasswordStore(db);
    expect(store.save('https://ex.com', 'me', 'hunter2')).toBe('added');
    expect(store.save('https://ex.com', 'me', 'hunter2')).toBe('same');
    expect(store.save('https://ex.com', 'me', 'hunter3')).toBe('updated');
    const raw = db.get<{ secret: Uint8Array }>('SELECT secret FROM logins')!;
    expect(Buffer.from(raw.secret).toString('utf8')).not.toContain('hunter');
    const [login] = store.forOrigin('https://ex.com');
    expect(store.reveal(login.id)).toBe('hunter3');
    expect(store.forOrigin('https://other.com')).toEqual([]);
  });

  it('imports a CSV, skipping non-https sites', () => {
    const store = new PasswordStore(tempDb().db);
    const r = store.importCsv('url,username,password\nhttps://a.com,u1,p1\nhttp://insecure.com,u2,p2\nhttps://a.com,u1,p1\n');
    expect(r).toEqual({ added: 1, updated: 0, skipped: 2 });
  });

  it('remembers sites where saving was declined', () => {
    const store = new PasswordStore(tempDb().db);
    store.setNever('https://a.com', true);
    expect(store.isNever('https://a.com')).toBe(true);
    expect(store.neverList()).toEqual(['https://a.com']);
    store.setNever('https://a.com', false);
    expect(store.isNever('https://a.com')).toBe(false);
  });
});
