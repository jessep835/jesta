// Keyboard shortcut registry. Shortcuts are matched in two places:
//  • the JESTA UI renderer (keydown), and
//  • every web tab via `before-input-event` in the main process,
// so they work consistently regardless of which surface has focus.

import type { ShortcutDef } from './types';

export const SHORTCUTS: ShortcutDef[] = [
  { id: 'palette.open', label: 'Open command palette', group: 'JESTA', default: 'Ctrl+K', allowInInput: true },
  { id: 'palette.openAlt', label: 'Open command palette (alternate)', group: 'JESTA', default: 'Ctrl+Space', allowInInput: true },
  { id: 'tab.new', label: 'New tab', group: 'Browser', default: 'Ctrl+T', allowInInput: true },
  { id: 'tab.close', label: 'Close tab', group: 'Browser', default: 'Ctrl+W', allowInInput: true },
  { id: 'tab.reopen', label: 'Reopen closed tab', group: 'Browser', default: 'Ctrl+Shift+T', allowInInput: true },
  { id: 'tab.next', label: 'Next tab', group: 'Browser', default: 'Ctrl+Tab', allowInInput: true },
  { id: 'tab.prev', label: 'Previous tab', group: 'Browser', default: 'Ctrl+Shift+Tab', allowInInput: true },
  { id: 'tab.nextAlt', label: 'Next tab (alternate)', group: 'Browser', default: 'Ctrl+PageDown', allowInInput: true },
  { id: 'tab.prevAlt', label: 'Previous tab (alternate)', group: 'Browser', default: 'Ctrl+PageUp', allowInInput: true },
  { id: 'tab.duplicate', label: 'Duplicate tab', group: 'Browser', default: 'Ctrl+Shift+K' },
  { id: 'tab.pin', label: 'Pin or unpin tab', group: 'Browser', default: 'Ctrl+Shift+P' },
  { id: 'address.focus', label: 'Focus address bar', group: 'Browser', default: 'Ctrl+L', allowInInput: true },
  { id: 'address.focusAlt', label: 'Focus address bar (alternate)', group: 'Browser', default: 'Alt+D', allowInInput: true },
  { id: 'page.reload', label: 'Reload', group: 'Browser', default: 'Ctrl+R' },
  { id: 'page.reloadF5', label: 'Reload (F5)', group: 'Browser', default: 'F5' },
  { id: 'page.hardReload', label: 'Reload ignoring cache', group: 'Browser', default: 'Ctrl+Shift+R' },
  { id: 'page.back', label: 'Back', group: 'Browser', default: 'Alt+Left' },
  { id: 'page.forward', label: 'Forward', group: 'Browser', default: 'Alt+Right' },
  { id: 'page.find', label: 'Find on page', group: 'Browser', default: 'Ctrl+F', allowInInput: true },
  { id: 'page.zoomIn', label: 'Zoom in', group: 'Browser', default: 'Ctrl+=' },
  { id: 'page.zoomOut', label: 'Zoom out', group: 'Browser', default: 'Ctrl+-' },
  { id: 'page.zoomReset', label: 'Reset zoom', group: 'Browser', default: 'Ctrl+0' },
  { id: 'page.fullscreen', label: 'Toggle fullscreen', group: 'Browser', default: 'F11', allowInInput: true },
  { id: 'page.print', label: 'Print', group: 'Browser', default: 'Ctrl+P' },
  { id: 'page.devtools', label: 'Developer tools', group: 'Browser', default: 'F12', allowInInput: true },
  { id: 'page.reader', label: 'Reader view', group: 'Browser', default: 'Ctrl+Alt+R' },
  { id: 'bookmark.toggle', label: 'Bookmark current page', group: 'Browser', default: 'Ctrl+D' },
  { id: 'window.new', label: 'New window', group: 'Browser', default: 'Ctrl+N', allowInInput: true },
  { id: 'window.private', label: 'New private window', group: 'Browser', default: 'Ctrl+Shift+N', allowInInput: true },
  { id: 'nav.home', label: 'Home', group: 'Navigation', default: 'Alt+Home', allowInInput: true },
  { id: 'nav.library', label: 'Library', group: 'Navigation', default: 'Ctrl+Shift+L', allowInInput: true },
  { id: 'nav.games', label: 'Games', group: 'Navigation', default: 'Ctrl+Shift+G', allowInInput: true },
  { id: 'nav.movies', label: 'Movies', group: 'Navigation', default: 'Ctrl+Shift+F', allowInInput: true },
  { id: 'nav.media', label: 'Media', group: 'Navigation', default: 'Ctrl+Shift+M', allowInInput: true },
  { id: 'nav.downloads', label: 'Downloads', group: 'Navigation', default: 'Ctrl+J', allowInInput: true },
  { id: 'nav.history', label: 'History', group: 'Navigation', default: 'Ctrl+H', allowInInput: true },
  { id: 'nav.bookmarks', label: 'Bookmarks', group: 'Navigation', default: 'Ctrl+Shift+O', allowInInput: true },
  { id: 'nav.settings', label: 'Settings', group: 'Navigation', default: 'Ctrl+,', allowInInput: true },
  { id: 'nav.workspaces', label: 'Workspaces', group: 'Navigation', default: 'Ctrl+Shift+E', allowInInput: true },
  { id: 'sidebar.toggle', label: 'Toggle sidebar width', group: 'JESTA', default: 'Ctrl+B', allowInInput: true },
  { id: 'sidebar.hide', label: 'Show or hide sidebar', group: 'JESTA', default: 'Ctrl+Shift+B', allowInInput: true },
  { id: 'media.toggle', label: 'Play / pause', group: 'Media', default: 'Ctrl+Alt+Space', allowInInput: true },
  { id: 'media.next', label: 'Next track', group: 'Media', default: 'Ctrl+Alt+Right', allowInInput: true },
  { id: 'media.prev', label: 'Previous track', group: 'Media', default: 'Ctrl+Alt+Left', allowInInput: true },
  ...Array.from({ length: 9 }, (_, i): ShortcutDef => ({ id: `tab.select${i + 1}`, label: i === 8 ? 'Select last tab' : `Select tab ${i + 1}`, group: 'Browser', default: `Ctrl+${i + 1}`, allowInInput: true })),
  ...Array.from({ length: 9 }, (_, i): ShortcutDef => ({ id: `workspace.select${i + 1}`, label: `Switch to workspace ${i + 1}`, group: 'Workspaces', default: `Ctrl+Alt+${i + 1}`, allowInInput: true })),
];

export interface KeyInput {
  key: string;
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  meta: boolean;
}

const KEY_ALIASES: Record<string, string> = {
  ' ': 'Space',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  Esc: 'Escape',
  '+': '=',
  '_': '-',
};

/** Convert a key event into a canonical accelerator string such as "Ctrl+Shift+T". */
export function accelFromInput(input: KeyInput): string | null {
  let key = input.key;
  if (!key || ['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'OS'].includes(key)) return null;
  key = KEY_ALIASES[key] ?? key;
  if (key.length === 1) key = key.toUpperCase();
  // shifted digits on US layouts
  const shiftedDigits: Record<string, string> = { '!': '1', '@': '2', '#': '3', '$': '4', '%': '5', '^': '6', '&': '7', '*': '8', '(': '9', ')': '0' };
  if (input.shift && shiftedDigits[key]) key = shiftedDigits[key];
  if (key === '<') key = ',';
  const parts: string[] = [];
  if (input.ctrl || input.meta) parts.push('Ctrl');
  if (input.alt) parts.push('Alt');
  if (input.shift) parts.push('Shift');
  parts.push(key);
  return normaliseAccel(parts.join('+'));
}

/** Canonical ordering: Ctrl, Alt, Shift, Key. */
export function normaliseAccel(accel: string): string {
  const parts = accel.split('+').map((p) => p.trim()).filter(Boolean);
  if (accel.endsWith('++')) parts.push('=');
  const mods = new Set<string>();
  let key = '';
  for (const p of parts) {
    const l = p.toLowerCase();
    if (l === 'ctrl' || l === 'control' || l === 'cmd' || l === 'commandorcontrol' || l === 'cmdorctrl') mods.add('Ctrl');
    else if (l === 'alt' || l === 'option') mods.add('Alt');
    else if (l === 'shift') mods.add('Shift');
    else key = p.length === 1 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1);
  }
  if (key === 'Plus') key = '=';
  return [...(['Ctrl', 'Alt', 'Shift'] as const).filter((m) => mods.has(m)), key].join('+');
}

export function resolveShortcuts(overrides: Record<string, string>): Map<string, string> {
  // accelerator → action id
  const map = new Map<string, string>();
  for (const def of SHORTCUTS) {
    const accel = overrides[def.id] ?? def.default;
    if (!accel) continue;
    map.set(normaliseAccel(accel), def.id);
  }
  return map;
}

export function shortcutFor(id: string, overrides: Record<string, string>): string | undefined {
  const def = SHORTCUTS.find((s) => s.id === id);
  if (!def) return undefined;
  return overrides[id] ?? def.default;
}

/** Shortcuts that must not be swallowed when a page has focus, because pages commonly rely on them. */
export const PAGE_PASSTHROUGH = new Set(['Ctrl+Space', 'Alt+Left', 'Alt+Right']);
