import { describe, expect, it } from 'vitest';
import { SHORTCUTS, accelFromInput, normaliseAccel, resolveShortcuts, shortcutFor } from '../src/shared/shortcuts';

describe('shortcuts', () => {
  it('normalises modifier order and aliases', () => {
    expect(normaliseAccel('shift+ctrl+t')).toBe('Ctrl+Shift+T');
    expect(normaliseAccel('CmdOrCtrl+Plus')).toBe('Ctrl+=');
    expect(normaliseAccel('Alt+Control+j')).toBe('Ctrl+Alt+J');
  });
  it('builds accelerators from key events', () => {
    expect(accelFromInput({ key: 't', ctrl: true, shift: true, alt: false, meta: false })).toBe('Ctrl+Shift+T');
    expect(accelFromInput({ key: 'ArrowLeft', ctrl: false, shift: false, alt: true, meta: false })).toBe('Alt+Left');
    expect(accelFromInput({ key: '!', ctrl: true, shift: true, alt: false, meta: false })).toBe('Ctrl+Shift+1');
    expect(accelFromInput({ key: 'Control', ctrl: true, shift: false, alt: false, meta: false })).toBeNull();
  });
  it('has unique ids and unique default accelerators', () => {
    const ids = SHORTCUTS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    const accels = SHORTCUTS.map((s) => normaliseAccel(s.default));
    expect(new Set(accels).size).toBe(accels.length);
  });
  it('applies user overrides', () => {
    const map = resolveShortcuts({ 'tab.new': 'Ctrl+Alt+T' });
    expect(map.get('Ctrl+Alt+T')).toBe('tab.new');
    expect(map.get('Ctrl+T')).toBeUndefined();
    expect(shortcutFor('tab.new', {})).toBe('Ctrl+T');
    expect(shortcutFor('missing', {})).toBeUndefined();
  });
});
