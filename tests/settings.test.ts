import { describe, expect, it, vi } from 'vitest';
import { SettingsStore } from '../src/main/services/settings';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';
import { reopen, tempDb } from './helpers';

describe('SettingsStore', () => {
  it('starts from defaults', () => {
    const { db } = tempDb();
    expect(new SettingsStore(db).all()).toEqual(DEFAULT_SETTINGS);
  });

  it('persists values across restarts', () => {
    const { db, file } = tempDb();
    const s = new SettingsStore(db);
    s.set('appearance.theme', 'light');
    s.set('browser.customEngines', [{ id: 'c1', name: 'Docs', url: 'https://docs.example/?q=%s', keyword: 'd' }]);
    s.set('shortcuts.overrides', { 'tab.new': 'Ctrl+Alt+T' });
    db.close();
    const again = new SettingsStore(reopen(file));
    expect(again.get('appearance.theme')).toBe('light');
    expect(again.get('browser.customEngines')[0].keyword).toBe('d');
    expect(again.get('shortcuts.overrides')).toEqual({ 'tab.new': 'Ctrl+Alt+T' });
  });

  it('rejects invalid values and unknown keys', () => {
    const { db } = tempDb();
    const s = new SettingsStore(db);
    expect(() => s.set('appearance.theme', 'neon' as never)).toThrow();
    expect(() => s.set('media.volume', 3)).toThrow();
    expect(() => s.set('performance.discardAfterMinutes', -1)).toThrow();
    expect(() => s.set('sidebar.items', ['home', 'evil'] as never)).toThrow();
    expect(s.isValid('nope', true)).toBe(false);
    expect(s.get('appearance.theme')).toBe('dark');
  });

  it('ignores corrupt or invalid stored values', () => {
    const { db, file } = tempDb();
    db.run("INSERT INTO settings(key, value) VALUES ('appearance.theme', '\"neon\"'), ('media.volume', 'not json'), ('unknown.key', '1')");
    db.close();
    const s = new SettingsStore(reopen(file));
    expect(s.get('appearance.theme')).toBe('dark');
    expect(s.get('media.volume')).toBe(DEFAULT_SETTINGS['media.volume']);
  });

  it('emits changes and resets while keeping first-run state', () => {
    const { db } = tempDb();
    const s = new SettingsStore(db);
    const spy = vi.fn();
    s.on('change', spy);
    s.set('firstRun.completed', true);
    s.set('appearance.accent', 'sage');
    expect(spy).toHaveBeenCalledWith('appearance.accent', 'sage');
    s.reset('appearance.accent');
    expect(s.get('appearance.accent')).toBe('amber');
    s.set('appearance.density', 'compact');
    s.reset();
    expect(s.get('appearance.density')).toBe('comfortable');
    expect(s.get('firstRun.completed')).toBe(true);
  });

  it('keeps internal state separate from user settings', () => {
    const { db } = tempDb();
    const s = new SettingsStore(db);
    s.setState('playback', { index: 2 });
    expect(s.getState('playback', null)).toEqual({ index: 2 });
    expect(s.getState('missing', 'fallback')).toBe('fallback');
    expect(Object.keys(s.all())).not.toContain('state:playback');
  });
});
