// Central UI state. Durable state (tabs, workspaces, settings…) lives in the main process
// and database; this store mirrors it and holds transient UI state only.

import { create } from 'zustand';
import { invoke, isPrivateWindow } from '../lib/api';
import { DEFAULT_SETTINGS, ACCENTS } from '@shared/defaults';
import type { Settings, SettingKey, Surface, TabState, ToastMessage, WindowTabsState, Workspace, PermissionPrompt, FindResult } from '@shared/types';
import type { PasswordOffer } from '@shared/ipc';
import type { ReaderDoc } from '@shared/ipc';

export const NEW_TAB_URL = 'jesta://home';

interface ConfirmRequest { id: number; title: string; body?: string; confirmLabel?: string; danger?: boolean; resolve: (ok: boolean) => void }
interface PromptRequest { id: number; title: string; label?: string; initial?: string; confirmLabel?: string; resolve: (value: string | null) => void }

export interface AppState {
  ready: boolean;
  settings: Settings;
  tabs: WindowTabsState;
  workspaces: Workspace[];
  surface: Surface;
  settingsSection: string;
  paletteOpen: boolean;
  paletteSeed: string;
  sidebarHidden: boolean;
  fullscreen: boolean;
  layers: number;
  findOpen: boolean;
  findResult: FindResult | null;
  addressFocusToken: number;
  reader: Record<string, ReaderDoc>;
  toasts: ToastMessage[];
  permission: PermissionPrompt | null;
  passwordOffer: PasswordOffer | null;
  confirmReq: ConfirmRequest | null;
  promptReq: PromptRequest | null;
  workspaceSwitcherOpen: boolean;
  /** True while a live web page is displayed in the content area (UI cannot overlap it). */
  webVisible: boolean;

  setSurface(s: Surface): void;
  openSettings(section?: string): void;
  setSetting<K extends SettingKey>(key: K, value: Settings[K]): Promise<void>;
  openPalette(seed?: string): void;
  closePalette(): void;
  pushLayer(): void;
  popLayer(): void;
  toast(t: Omit<ToastMessage, 'id'>): void;
  dismissToast(id: string): void;
  confirm(opts: Omit<ConfirmRequest, 'id' | 'resolve'>): Promise<boolean>;
  prompt(opts: Omit<PromptRequest, 'id' | 'resolve'>): Promise<string | null>;
  activeTab(): TabState | null;
}

const emptyTabs: WindowTabsState = { windowId: 0, private: isPrivateWindow, workspaceId: '', activeTabId: null, tabs: [], groups: [], closedCount: 0 };
let seq = 1;

export const useApp = create<AppState>((set, get) => ({
  ready: false,
  settings: DEFAULT_SETTINGS,
  tabs: emptyTabs,
  workspaces: [],
  surface: 'browser',
  settingsSection: 'appearance',
  paletteOpen: false,
  paletteSeed: '',
  sidebarHidden: false,
  fullscreen: false,
  layers: 0,
  findOpen: false,
  findResult: null,
  addressFocusToken: 0,
  reader: {},
  toasts: [],
  permission: null,
  passwordOffer: null,
  confirmReq: null,
  promptReq: null,
  workspaceSwitcherOpen: false,
  webVisible: false,

  setSurface: (surface) => set({ surface, findOpen: surface === 'browser' ? get().findOpen : false }),
  openSettings: (section = 'appearance') => set({ surface: 'settings', settingsSection: section }),
  async setSetting(key, value) {
    const prev = get().settings;
    set({ settings: { ...prev, [key]: value } });
    try {
      const next = await invoke('settings:set', { key, value: value as never });
      set({ settings: next });
    } catch (e) {
      set({ settings: prev });
      get().toast({ kind: 'error', title: 'Setting not saved', body: (e as Error).message });
    }
  },
  openPalette: (seed = '') => set({ paletteOpen: true, paletteSeed: seed }),
  closePalette: () => set({ paletteOpen: false, paletteSeed: '' }),
  pushLayer: () => set((s) => ({ layers: s.layers + 1 })),
  popLayer: () => set((s) => ({ layers: Math.max(0, s.layers - 1) })),
  toast(t) {
    const id = `t${seq++}`;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { ...t, id }] }));
    setTimeout(() => get().dismissToast(id), t.kind === 'error' ? 6500 : 3800);
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  confirm: (opts) => new Promise((resolve) => set({ confirmReq: { ...opts, id: seq++, resolve } })),
  prompt: (opts) => new Promise((resolve) => set({ promptReq: { ...opts, id: seq++, resolve } })),
  activeTab() {
    const { tabs } = get();
    return tabs.tabs.find((t) => t.id === tabs.activeTabId) ?? null;
  },
}));

export function accentHex(settings: Settings): string {
  const a = settings['appearance.accent'];
  if (a.startsWith('#')) return a;
  const preset = ACCENTS.find((x) => x.id === a) ?? ACCENTS[0];
  return resolvedTheme(settings) === 'light' ? preset.light : preset.dark;
}

export function resolvedTheme(settings: Settings): 'dark' | 'light' {
  const t = settings['appearance.theme'];
  if (t === 'system') return matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  return t;
}

export const isWebUrl = (url: string | undefined | null) => !!url && /^(https?|file|view-source|about|data):/i.test(url) && url !== 'about:blank';
