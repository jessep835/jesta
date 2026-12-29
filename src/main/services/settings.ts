import { EventEmitter } from 'node:events';
import type { Database } from '../db/database';
import { DEFAULT_SETTINGS } from '../../shared/defaults';
import type { Settings, SettingKey } from '../../shared/types';
import { REGION_CODES } from '../../shared/jesta-search';

type Validator = (v: unknown) => boolean;
const isStr = (v: unknown) => typeof v === 'string';
const isBool = (v: unknown) => typeof v === 'boolean';
const oneOf = (...xs: string[]) => (v: unknown) => typeof v === 'string' && xs.includes(v);
const isNum = (min: number, max: number) => (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const isStrArr = (v: unknown) => Array.isArray(v) && v.length <= 200 && v.every((x) => typeof x === 'string' && x.length < 512);

const VALIDATORS: { [K in SettingKey]: Validator } = {
  'appearance.theme': oneOf('dark', 'light', 'system'),
  'appearance.accent': (v) => typeof v === 'string' && /^([a-z]+|#[0-9a-fA-F]{6})$/.test(v),
  'appearance.sidebar': oneOf('compact', 'expanded'),
  'appearance.density': oneOf('comfortable', 'compact'),
  'appearance.reduceMotion': isBool,
  'sidebar.items': (v) => isStrArr(v) && (v as string[]).every((s) => ['home', 'browser', 'library', 'games', 'movies', 'media', 'workspaces', 'downloads', 'history', 'bookmarks', 'settings'].includes(s)),
  'sidebar.offered': (v) => isStrArr(v),
  'movies.continueWatching': isBool,
  'browser.homepage': (v) => isStr(v) && (v as string).length < 4096,
  'browser.startup': oneOf('restore', 'home', 'homepage'),
  'browser.searchEngine': isStr,
  'browser.customEngines': (v) =>
    Array.isArray(v) && v.length < 50 && v.every((e) => e && typeof e === 'object' && isStr(e.id) && isStr(e.name) && isStr(e.url) && /^https?:\/\//.test(e.url) && e.url.includes('%s')),
  'browser.blockPopups': isBool,
  'browser.doNotTrack': isBool,
  'browser.confirmCloseMultiple': isBool,
  'browser.searchSuggestions': isBool,
  'browser.httpsOnly': isBool,
  'browser.defaultZoom': (v) => typeof v === 'number' && [0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2].includes(v),
  'browser.autoplay': oneOf('allow', 'block'),
  'browser.spellcheck': isBool,
  'search.web.safe': oneOf('strict', 'moderate', 'off'),
  'search.web.region': (v) => typeof v === 'string' && REGION_CODES.has(v),
  'search.web.newTab': isBool,
  'search.web.favicons': isBool,
  'search.web.fullUrls': isBool,
  'search.web.infinite': isBool,
  'search.web.instantAnswers': isBool,
  'search.web.autoloadImages': isBool,
  'search.web.matchTheme': isBool,
  'search.web.localMatches': isBool,
  'downloads.notifyStart': isBool,
  'search.includeFiles': isBool,
  'search.includeHistory': isBool,
  'search.rememberQueries': isBool,
  'search.globalShortcut': (v) => isStr(v) && (v as string).length < 64,
  'library.layout': oneOf('grid', 'list'),
  'library.showHidden': isBool,
  'library.excludePatterns': isStrArr,
  'games.layout': oneOf('grid', 'list'),
  'games.steamEnabled': isBool,
  'games.epicEnabled': isBool,
  'games.gogEnabled': isBool,
  'games.xboxEnabled': isBool,
  'media.volume': isNum(0, 1),
  'media.resume': isBool,
  'downloads.directory': (v) => isStr(v) && (v as string).length < 4096,
  'downloads.askWhere': isBool,
  'privacy.clearOnExit': isBool,
  'privacy.saveHistory': isBool,
  'privacy.blockAds': isBool,
  'games.trackPlaytime': isBool,
  'search.rememberPages': isBool,
  'search.smart': isBool,
  'browser.protectedContent': isBool,
  'passwords.offerSave': isBool,
  'passwords.autofill': isBool,
  'privacy.adblockAllowlist': (v) => isStrArr(v) && (v as string[]).every((h) => /^[a-z0-9.-]{1,253}$/.test(h)),
  'performance.discardAfterMinutes': isNum(0, 1440),
  'performance.indexerThrottle': isBool,
  'home.sections': (v) => !!v && typeof v === 'object' && ['pinned', 'continue', 'workspaces', 'games'].every((k) => typeof (v as Record<string, unknown>)[k] === 'boolean'),
  'home.greeting': isBool,
  'shortcuts.overrides': (v) => !!v && typeof v === 'object' && !Array.isArray(v) && Object.values(v as object).every((x) => typeof x === 'string' && x.length < 64),
  'firstRun.completed': isBool,
  'window.trayEnabled': isBool,
  'updates.auto': isBool,
};

/** Sidebar sections that existed before JESTA started tracking which ones it had offered. */
const LEGACY_SURFACES = ['home', 'browser', 'library', 'games', 'media', 'workspaces', 'downloads', 'history', 'bookmarks'];

export class SettingsStore extends EventEmitter {
  private values: Settings;

  constructor(private db: Database) {
    super();
    this.values = { ...DEFAULT_SETTINGS };
    for (const row of db.all<{ key: string; value: string }>('SELECT key, value FROM settings')) {
      if (!(row.key in VALIDATORS)) continue;
      try {
        const parsed = JSON.parse(row.value);
        if (VALIDATORS[row.key as SettingKey](parsed)) (this.values as unknown as Record<string, unknown>)[row.key] = parsed;
      } catch {
        /* ignore corrupt value; default stays */
      }
    }
    this.offerNewSurfaces(db);
  }

  /**
   * Someone who customised the sidebar before a new section existed should still get it once:
   * it is inserted where the default list has it. Removing it afterwards sticks.
   */
  private offerNewSurfaces(db: Database): void {
    const stored = db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'sidebar.items'");
    const offered = new Set<string>(db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'sidebar.offered'") ? this.values['sidebar.offered'] : stored ? LEGACY_SURFACES : DEFAULT_SETTINGS['sidebar.items']);
    const defaults = DEFAULT_SETTINGS['sidebar.items'];
    const fresh = defaults.filter((s) => !offered.has(s));
    if (!fresh.length && db.get("SELECT 1 FROM settings WHERE key = 'sidebar.offered'")) return;
    if (stored && fresh.length) {
      const items = [...this.values['sidebar.items']];
      for (const s of fresh) {
        if (items.includes(s)) continue;
        const before = defaults.slice(0, defaults.indexOf(s)).reverse().find((p) => items.includes(p));
        items.splice(before ? items.indexOf(before) + 1 : 0, 0, s);
      }
      this.set('sidebar.items', items);
    }
    this.set('sidebar.offered', [...defaults]);
  }

  all(): Settings {
    return structuredClone(this.values);
  }

  get<K extends SettingKey>(key: K): Settings[K] {
    return this.values[key];
  }

  isValid(key: string, value: unknown): key is SettingKey {
    return key in VALIDATORS && VALIDATORS[key as SettingKey](value);
  }

  set<K extends SettingKey>(key: K, value: Settings[K]): void {
    if (!this.isValid(key, value)) throw new Error(`Invalid value for setting ${key}`);
    this.values[key] = structuredClone(value);
    this.db.run('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value));
    this.emit('change', key, value);
  }

  reset(key?: SettingKey): void {
    if (key) {
      this.db.run('DELETE FROM settings WHERE key = ?', key);
      (this.values as unknown as Record<string, unknown>)[key] = structuredClone(DEFAULT_SETTINGS[key]);
      this.emit('change', key, this.values[key]);
    } else {
      const keep = this.values['firstRun.completed'];
      this.db.run('DELETE FROM settings');
      this.values = structuredClone(DEFAULT_SETTINGS);
      this.set('firstRun.completed', keep);
      this.emit('change', '*', null);
    }
  }

  /** Arbitrary internal key/value state (not user settings), e.g. playback state, window bounds. */
  getState<T>(key: string, fallback: T): T {
    const row = this.db.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', `state:${key}`);
    if (!row) return fallback;
    try {
      return JSON.parse(row.value) as T;
    } catch {
      return fallback;
    }
  }

  setState(key: string, value: unknown): void {
    this.db.run('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', `state:${key}`, JSON.stringify(value));
  }
}
