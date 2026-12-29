import { describe, expect, it } from 'vitest';
import { SettingsStore } from '../src/main/services/settings';
import { tempDb } from './helpers';

describe('new sidebar sections', () => {
  it('appears once for someone with a customised sidebar, and removing it sticks', () => {
    const { db } = tempDb();
    db.run("INSERT INTO settings(key, value) VALUES ('sidebar.items', ?)", JSON.stringify(['home', 'games', 'browser']));
    const s1 = new SettingsStore(db);
    expect(s1.get('sidebar.items')).toEqual(['home', 'games', 'movies', 'browser']);
    s1.set('sidebar.items', ['home', 'games', 'browser']);
    expect(new SettingsStore(db).get('sidebar.items')).toEqual(['home', 'games', 'browser']);
  });

  it('leaves a fresh install on the defaults', () => {
    const s = new SettingsStore(tempDb().db);
    expect(s.get('sidebar.items')).toContain('movies');
  });
});
