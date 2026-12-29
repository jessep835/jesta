import type { FileCategory, Settings } from './types';

export const ACCENTS: { id: string; name: string; dark: string; light: string }[] = [
  { id: 'amber', name: 'Amber', dark: '#E2A55B', light: '#A86A1E' },
  { id: 'sage', name: 'Sage', dark: '#8FB79A', light: '#3F7A52' },
  { id: 'azure', name: 'Azure', dark: '#7FA8E8', light: '#2F64B5' },
  { id: 'iris', name: 'Iris', dark: '#A39BEF', light: '#5B4FC9' },
  { id: 'rose', name: 'Rose', dark: '#E5909E', light: '#B3435A' },
  { id: 'slate', name: 'Slate', dark: '#B4BCC8', light: '#4A5566' },
];

export const WORKSPACE_COLORS = ['#E2A55B', '#8FB79A', '#7FA8E8', '#A39BEF', '#E5909E', '#6CC4C0', '#D2B48C', '#B4BCC8'];

export const DEFAULT_SETTINGS: Settings = {
  'appearance.theme': 'dark',
  'appearance.accent': 'amber',
  'appearance.sidebar': 'expanded',
  'appearance.density': 'comfortable',
  'appearance.reduceMotion': false,
  'sidebar.items': ['home', 'browser', 'library', 'games', 'movies', 'media', 'workspaces', 'downloads', 'history', 'bookmarks'],
  'sidebar.offered': ['home', 'browser', 'library', 'games', 'movies', 'media', 'workspaces', 'downloads', 'history', 'bookmarks'],
  'movies.continueWatching': true,
  'browser.homepage': 'jesta://home',
  'browser.startup': 'restore',
  'browser.searchEngine': 'jesta',
  'browser.customEngines': [],
  'browser.blockPopups': true,
  'browser.doNotTrack': true,
  'browser.confirmCloseMultiple': true,
  'browser.searchSuggestions': true,
  'browser.httpsOnly': false,
  'browser.defaultZoom': 1,
  'browser.autoplay': 'allow',
  'browser.spellcheck': true,
  'search.web.safe': 'moderate',
  'search.web.region': '',
  'search.web.newTab': false,
  'search.web.favicons': true,
  'search.web.fullUrls': false,
  'search.web.infinite': false,
  'search.web.instantAnswers': true,
  'search.web.autoloadImages': true,
  'search.web.matchTheme': true,
  'search.web.localMatches': true,
  'downloads.notifyStart': true,
  'search.includeFiles': true,
  'search.includeHistory': true,
  'search.rememberQueries': true,
  'search.globalShortcut': 'Ctrl+Alt+J',
  'library.layout': 'grid',
  'library.showHidden': false,
  'library.excludePatterns': ['node_modules', '.git', '$RECYCLE.BIN', 'AppData', '*.tmp', '~$*', '.cache', '__pycache__'],
  'games.layout': 'grid',
  'games.steamEnabled': true,
  'games.epicEnabled': true,
  'games.gogEnabled': true,
  'games.xboxEnabled': true,
  'media.volume': 0.8,
  'media.resume': true,
  'downloads.directory': '',
  'downloads.askWhere': false,
  'privacy.clearOnExit': false,
  'privacy.saveHistory': true,
  'privacy.blockAds': true,
  'games.trackPlaytime': true,
  'search.rememberPages': true,
  'search.smart': false,
  'browser.protectedContent': true,
  'passwords.offerSave': true,
  'passwords.autofill': true,
  'privacy.adblockAllowlist': [],
  'performance.discardAfterMinutes': 45,
  'performance.indexerThrottle': true,
  'home.sections': { pinned: true, continue: true, workspaces: true, games: true },
  'home.greeting': true,
  'shortcuts.overrides': {},
  'firstRun.completed': false,
  'window.trayEnabled': false,
  'updates.auto': true,
};

const EXT_CATEGORIES: Record<string, FileCategory> = {};
const reg = (cat: FileCategory, exts: string) => exts.split(' ').forEach((e) => (EXT_CATEGORIES[e] = cat));
reg('document', 'doc docx odt rtf txt md markdown pages tex epub log');
reg('pdf', 'pdf');
reg('spreadsheet', 'xls xlsx xlsm ods csv tsv numbers');
reg('presentation', 'ppt pptx odp key');
reg('image', 'jpg jpeg png gif webp bmp tif tiff heic heif svg ico avif raw cr2 nef psd');
reg('video', 'mp4 mkv mov avi wmv webm m4v flv mpg mpeg 3gp');
reg('audio', 'mp3 flac wav m4a aac ogg opus wma aiff alac');
reg('archive', 'zip rar 7z tar gz bz2 xz iso cab');
reg('code', 'js ts tsx jsx py java c cpp h hpp cs go rs rb php html css scss json yaml yml toml xml sh ps1 bat sql kt swift lua ipynb');
reg('executable', 'exe msi lnk appx msix url');

export function categoryForExt(ext: string): FileCategory {
  return EXT_CATEGORIES[ext.toLowerCase().replace(/^\./, '')] ?? 'other';
}

export const AUDIO_EXTS = new Set(['mp3', 'flac', 'wav', 'm4a', 'aac', 'ogg', 'opus', 'wma', 'aiff']);
export const PLAYABLE_AUDIO_EXTS = new Set(['mp3', 'flac', 'wav', 'm4a', 'aac', 'ogg', 'opus']);

/** Glob-ish exclusion: supports exact segment names, `*` wildcards on the basename. */
export function compileExcludes(patterns: string[]): (name: string) => boolean {
  const exact = new Set<string>();
  const regexes: RegExp[] = [];
  for (const p of patterns) {
    const t = p.trim();
    if (!t) continue;
    if (t.includes('*') || t.includes('?')) {
      regexes.push(new RegExp('^' + t.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i'));
    } else exact.add(t.toLowerCase());
  }
  return (name: string) => exact.has(name.toLowerCase()) || regexes.some((r) => r.test(name));
}

export function formatBytes(n: number): string {
  if (!n || n < 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v < 10 && i > 0 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

export function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

export function relativeTime(ms: number, now = Date.now()): string {
  if (!ms) return 'Never';
  const d = (now - ms) / 1000;
  if (d < 45) return 'Just now';
  if (d < 3600) return `${Math.round(d / 60)} min ago`;
  if (d < 86400) return `${Math.round(d / 3600)} h ago`;
  if (d < 86400 * 2) return 'Yesterday';
  if (d < 86400 * 7) return `${Math.round(d / 86400)} days ago`;
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: now - ms > 86400 * 300 * 1000 ? 'numeric' : undefined });
}
