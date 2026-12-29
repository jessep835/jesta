// Universal search. Gathers candidates from every local source, scores them with the
// shared fuzzy matcher, blends in usage (frecency) and learned selections, and returns
// a ranked, categorised list. Everything runs locally; nothing leaves the machine.

import { evalMath, formatNumber, parseIntent } from '../../shared/intents';
import type { Movie } from '../../shared/types';
import type { Database } from '../db/database';
import type { LibraryStore } from './library';
import type { MediaStore } from './media';
import type { BookmarkStore } from './bookmarks';
import type { HistoryStore } from './history';
import type { WorkspaceStore } from './workspaces';
import type { SettingsStore } from './settings';
import { bestFieldMatch, frecency, fuzzyMatch, rank } from '../../shared/fuzzy';
import { BUILTIN_ENGINES, classifyInput, displayUrl } from '../../shared/omnibox';
import { relativeTime } from '../../shared/defaults';
import type { LibraryItem, SearchResponse, SearchResult, SearchEngine, TabState, FileCategory } from '../../shared/types';

export interface CommandDef { id: string; title: string; keywords: string; icon: string; shortcut?: string }

export const COMMANDS: CommandDef[] = [
  { id: 'tab.new', title: 'New tab', keywords: 'open browser page', icon: 'plus' },
  { id: 'window.new', title: 'New window', keywords: 'open', icon: 'app-window' },
  { id: 'window.private', title: 'New private window', keywords: 'incognito private browsing', icon: 'venetian-mask' },
  { id: 'tab.reopen', title: 'Reopen closed tab', keywords: 'restore undo', icon: 'rotate-ccw' },
  { id: 'bookmark.toggle', title: 'Bookmark current page', keywords: 'save favourite star', icon: 'star' },
  { id: 'page.reader', title: 'Reader view', keywords: 'read article simplify', icon: 'book-open' },
  { id: 'page.find', title: 'Find on page', keywords: 'search text', icon: 'text-search' },
  { id: 'page.print', title: 'Print page', keywords: 'pdf', icon: 'printer' },
  { id: 'page.devtools', title: 'Developer tools', keywords: 'inspect console debug', icon: 'code' },
  { id: 'nav.home', title: 'Go to Home', keywords: 'start', icon: 'house' },
  { id: 'nav.library', title: 'Open Library', keywords: 'files apps catalogue', icon: 'library' },
  { id: 'nav.games', title: 'Open Games', keywords: 'steam play launcher', icon: 'gamepad-2' },
  { id: 'nav.media', title: 'Open Media', keywords: 'music player songs albums', icon: 'music' },
  { id: 'nav.workspaces', title: 'Manage workspaces', keywords: 'spaces environments', icon: 'layers' },
  { id: 'nav.downloads', title: 'Open Downloads', keywords: 'files transfers', icon: 'download' },
  { id: 'nav.history', title: 'Open History', keywords: 'visited pages', icon: 'history' },
  { id: 'nav.bookmarks', title: 'Open Bookmarks', keywords: 'favourites saved', icon: 'bookmark' },
  { id: 'nav.settings', title: 'Open Settings', keywords: 'preferences options configure', icon: 'settings' },
  { id: 'workspace.new', title: 'Create workspace', keywords: 'new space environment', icon: 'square-plus' },
  { id: 'theme.toggle', title: 'Toggle light / dark theme', keywords: 'appearance mode night', icon: 'sun-moon' },
  { id: 'sidebar.toggle', title: 'Toggle sidebar width', keywords: 'compact expand', icon: 'panel-left' },
  { id: 'media.toggle', title: 'Play / pause music', keywords: 'media resume stop pause', icon: 'play' },
  { id: 'media.next', title: 'Next track', keywords: 'skip music', icon: 'skip-forward' },
  { id: 'media.prev', title: 'Previous track', keywords: 'back music', icon: 'skip-back' },
  { id: 'library.rescan', title: 'Rescan library folders', keywords: 'index refresh files', icon: 'refresh-cw' },
  { id: 'games.refresh', title: 'Refresh game library', keywords: 'steam detect', icon: 'refresh-cw' },
  { id: 'apps.refresh', title: 'Refresh installed applications', keywords: 'programs detect', icon: 'refresh-cw' },
  { id: 'history.clear', title: 'Clear browsing history', keywords: 'privacy delete', icon: 'trash-2' },
  { id: 'downloads.folder', title: 'Open downloads folder', keywords: 'explorer', icon: 'folder-down' },
];

export const SETTING_SECTIONS: { id: string; title: string; keywords: string }[] = [
  { id: 'appearance', title: 'Appearance', keywords: 'theme dark light accent colour sidebar density motion' },
  { id: 'browser', title: 'Browser', keywords: 'homepage startup search engine popups tabs' },
  { id: 'search', title: 'Search', keywords: 'command palette shortcut files history' },
  { id: 'library', title: 'Library', keywords: 'index folders scanning exclusions' },
  { id: 'games', title: 'Games', keywords: 'steam launcher' },
  { id: 'movies', title: 'Movies', keywords: 'films watch cinema tv' },
  { id: 'media', title: 'Media', keywords: 'music folders volume playback' },
  { id: 'workspaces', title: 'Workspaces', keywords: 'spaces' },
  { id: 'downloads', title: 'Downloads', keywords: 'location folder ask' },
  { id: 'shortcuts', title: 'Keyboard shortcuts', keywords: 'keys hotkeys bindings' },
  { id: 'privacy', title: 'Privacy', keywords: 'cookies clear data permissions history tracking' },
  { id: 'performance', title: 'Performance', keywords: 'memory tabs discard indexing' },
  { id: 'advanced', title: 'Advanced', keywords: 'extensions reset data developer' },
];

const WEIGHT = { command: 1.0, app: 1.18, game: 1.16, workspace: 1.1, tab: 1.06, bookmark: 1.02, folder: 0.97, file: 0.9, history: 0.86, media: 0.92, setting: 0.9 } as const;

const CATEGORY_ICON: Record<FileCategory, string> = {
  document: 'file-text', pdf: 'file-text', image: 'file-image', video: 'file-video', audio: 'file-audio', archive: 'file-archive',
  code: 'file-code', spreadsheet: 'file-spreadsheet', presentation: 'presentation', executable: 'app-window', other: 'file',
};

export interface SearchDeps {
  db: Database;
  library: LibraryStore;
  media: MediaStore;
  bookmarks: BookmarkStore;
  history: HistoryStore;
  workspaces: WorkspaceStore;
  settings: SettingsStore;
  openTabs: () => TabState[];
  /** The free film catalog, when available. */
  movies?: () => Movie[];
}

export function itemIcon(item: LibraryItem): SearchResult['icon'] {
  if (item.kind === 'app' || item.kind === 'shortcut') return { kind: 'image', src: `jesta-media://icon/${item.id}` };
  if (item.kind === 'game') return { kind: 'image', src: `jesta-media://game/${item.id}/icon` };
  if (item.kind === 'folder') return { kind: 'lucide', name: 'folder' };
  if (item.kind === 'web') return { kind: 'lucide', name: 'globe' };
  if (item.category === 'image') return { kind: 'image', src: `jesta-media://thumb/${item.id}` };
  return { kind: 'lucide', name: CATEGORY_ICON[item.category ?? 'other'] };
}

export class SearchService {
  private appCache: LibraryItem[] | null = null;

  constructor(private d: SearchDeps) {}

  invalidate(): void {
    this.appCache = null;
  }

  engines(): SearchEngine[] {
    return [...BUILTIN_ENGINES, ...this.d.settings.get('browser.customEngines')];
  }

  private launchables(): LibraryItem[] {
    if (!this.appCache) this.appCache = this.d.library.allOfKinds(['app', 'game', 'shortcut', 'web']);
    return this.appCache;
  }

  private pickBoosts(q: string): Map<string, number> {
    const prefix = q.trim().toLowerCase().slice(0, 3);
    if (!prefix) return new Map();
    const rows = this.d.db.all<{ result_id: string; count: number; last_used: number; query_prefix: string }>(
      'SELECT result_id, count, last_used, query_prefix FROM search_picks WHERE ? LIKE query_prefix || \'%\' OR query_prefix LIKE ? || \'%\'',
      q.trim().toLowerCase(),
      prefix,
    );
    const out = new Map<string, number>();
    for (const r of rows) {
      const exact = q.trim().toLowerCase().startsWith(r.query_prefix);
      const b = frecency(r.count, r.last_used) * (exact ? 90 : 35);
      out.set(r.result_id, Math.max(out.get(r.result_id) ?? 0, b));
    }
    return out;
  }

  /** Remember which result the user picked for a query so it ranks higher next time. */
  recordPick(query: string, resultId: string): void {
    const q = query.trim().toLowerCase();
    if (!q) return;
    const now = Date.now();
    for (const len of [Math.min(q.length, 2), Math.min(q.length, 4), q.length]) {
      this.d.db.run(
        'INSERT INTO search_picks(query_prefix, result_id, count, last_used) VALUES (?,?,1,?) ON CONFLICT(query_prefix, result_id) DO UPDATE SET count = count + 1, last_used = excluded.last_used',
        q.slice(0, len), resultId, now,
      );
    }
    if (this.d.settings.get('search.rememberQueries') && query.trim().length > 1) {
      this.d.db.run('INSERT INTO search_history(query, count, last_used) VALUES (?,1,?) ON CONFLICT(query) DO UPDATE SET count = count + 1, last_used = excluded.last_used', query.trim(), now);
    }
  }

  recentQueries(limit = 8): string[] {
    return this.d.db.all<{ query: string }>('SELECT query FROM search_history ORDER BY last_used DESC LIMIT ?', limit).map((r) => r.query);
  }

  /** Plain-English requests, answered first. Everything here is local and deterministic. */
  private bestFilm(what: string): { f: Movie; m: number } | null {
    let best: { f: Movie; m: number } | null = null;
    for (const f of this.d.movies?.() ?? []) {
      const m = fuzzyMatch(what, f.title).score + Math.min(40, f.popularity / 4);
      if (m > (best?.m ?? 0)) best = { f, m };
    }
    return best && best.m >= 600 ? best : null;
  }

  private actions(q: string, out: SearchResult[]): void {
    const n = evalMath(q);
    if (n !== null) {
      const shown = formatNumber(n);
      out.push({ id: 'calc', category: 'action', title: `= ${shown}`, subtitle: `${q.trim()} · Enter copies the answer`, icon: { kind: 'lucide', name: 'calculator' }, action: { type: 'copy', text: shown.replace(/,/g, '') }, score: 9000, badge: 'Copy' });
      return;
    }
    const intent = parseIntent(q);
    if (!intent) return;
    const games = this.launchables().filter((it) => it.kind === 'game');
    if (intent.kind === 'resume-game') {
      const last = games.filter((g) => g.lastUsed).sort((a, b) => (b.lastUsed ?? 0) - (a.lastUsed ?? 0))[0];
      if (last) out.push({ id: `resume:${last.id}`, category: 'action', title: `Resume ${last.name}`, subtitle: `Last played ${relativeTime(last.lastUsed!)}`, icon: itemIcon(last), action: { type: 'launch-item', itemId: last.id }, score: 9000, badge: 'Play' });
    } else if (intent.kind === 'mood') {
      out.push({ id: `mood:${intent.tag}`, category: 'action', title: `Play ${intent.label} radio`, subtitle: 'Live stations from Radio Browser', icon: { kind: 'lucide', name: 'radio' }, action: { type: 'play-radio', tag: intent.tag, label: intent.label }, score: 9000, badge: 'Play' });
    } else if (intent.kind === 'media') {
      const c = COMMANDS.find((x) => x.id === intent.command)!;
      out.push({ id: `cmd:${c.id}`, category: 'action', title: c.title, subtitle: 'Music', icon: { kind: 'lucide', name: c.icon }, action: { type: 'command', commandId: c.id }, score: 9000, badge: 'Run' });
    } else if (intent.kind === 'watch') {
      const film = this.bestFilm(intent.what);
      if (film) out.push({ id: `movie:${film.f.id}`, category: 'action', title: `Watch ${film.f.title}`, subtitle: `${[film.f.year, film.f.directors[0]].filter(Boolean).join(' · ')} · free in JESTA Movies`, icon: film.f.poster ? { kind: 'image', src: film.f.poster } : { kind: 'lucide', name: 'clapperboard' }, action: { type: 'open-movie', movieId: film.f.id, play: true }, score: 9200, badge: 'Watch' });
    } else if (intent.kind === 'play') {
      const film = this.bestFilm(intent.what);
      if (film && film.m >= 850) out.push({ id: `movie:${film.f.id}`, category: 'action', title: `Watch ${film.f.title}`, subtitle: `${film.f.year ?? ''} film · free in JESTA Movies`, icon: film.f.poster ? { kind: 'image', src: film.f.poster } : { kind: 'lucide', name: 'clapperboard' }, action: { type: 'open-movie', movieId: film.f.id, play: true }, score: 8600, badge: 'Watch' });
      let best: { it: (typeof games)[number]; m: number } | null = null;
      for (const it of games) {
        const m = fuzzyMatch(intent.what, it.name).score;
        if (m > (best?.m ?? 0)) best = { it, m };
      }
      if (best && best.m >= 600) out.push({ id: `item:${best.it.id}`, category: 'action', title: `Play ${best.it.name}`, subtitle: best.it.source === 'steam' ? 'Steam game' : 'Game', icon: itemIcon(best.it), action: { type: 'launch-item', itemId: best.it.id }, score: 9200, badge: 'Play' });
      const track = this.d.media.tracks({ text: intent.what }).find((t) => bestFieldMatch(intent.what, [[t.title, 1], [t.artist, 0.8], [t.album, 0.7]]) >= 500);
      if (track) out.push({ id: `track:${track.id}`, category: 'action', title: `Play ${track.title}`, subtitle: `${track.artist} · from your music`, icon: track.artKey ? { kind: 'image', src: `jesta-media://art/${track.artKey}` } : { kind: 'lucide', name: 'music' }, action: { type: 'play-track', trackId: track.id }, score: 8800, badge: 'Play' });
      out.push({ id: `play:${intent.what}`, category: 'action', title: `Play “${intent.what}”`, subtitle: 'Finds it on Audius (free music) and plays the best match', icon: { kind: 'lucide', name: 'circle-play' }, action: { type: 'play-search', query: intent.what }, score: 8000, badge: 'Play' });
    }
  }

  query(text: string, scope: 'all' | 'apps' | 'games' | 'files' | 'web' | 'media' = 'all', limit = 40): SearchResponse {
    const t0 = performance.now();
    const q = text.trim();
    if (!q) return { query: text, results: [], tookMs: 0 };
    const boosts = this.pickBoosts(q);
    const out: SearchResult[] = [];
    const want = (s: typeof scope) => scope === 'all' || scope === s;
    const push = (r: Omit<SearchResult, 'score'>, match: number, weight: number, f = 0, boost = 0) => {
      const score = rank({ match, weight, frecency: f, boost: boost + (boosts.get(r.id) ?? 0) });
      if (score > 0) out.push({ ...r, score });
    };

    // Things to do: sums, "resume", "play something chill", "pause", "play <name>"
    if (scope === 'all') this.actions(q, out);

    // Applications, games, user shortcuts
    if (want('apps') || want('games')) {
      for (const it of this.launchables()) {
        if (it.kind === 'game' ? !want('games') : !want('apps')) continue;
        const m = bestFieldMatch(q, [[it.name, 1], [typeof it.meta.folder === 'string' ? it.meta.folder : null, 0.45]]);
        if (!m) continue;
        const isGame = it.kind === 'game';
        push(
          {
            id: `item:${it.id}`,
            category: isGame ? 'game' : 'app',
            title: it.name,
            subtitle: isGame ? (it.source === 'steam' ? 'Steam game' : 'Game') : it.source === 'uwp' ? 'Microsoft Store app' : it.kind === 'web' ? displayUrl(it.path) : 'Application',
            icon: itemIcon(it),
            action: { type: 'launch-item', itemId: it.id },
            alt: it.source === 'uwp' ? undefined : [{ id: 'reveal', label: 'Show in folder' }],
            badge: isGame ? 'Play' : 'Open',
          },
          m, isGame ? WEIGHT.game : WEIGHT.app, frecency(it.launchCount, it.lastUsed), it.favorite ? 25 : 0,
        );
      }
    }

    // Files and folders (FTS candidates, then fuzzy re-scoring on the name)
    if (want('files') && this.d.settings.get('search.includeFiles')) {
      for (const it of this.d.library.searchCandidates(q, ['file', 'folder'], 120)) {
        const m = bestFieldMatch(q, [[it.name, 1], [it.path, 0.55]]);
        if (!m) continue;
        push(
          {
            id: `item:${it.id}`,
            category: it.kind === 'folder' ? 'folder' : 'file',
            title: it.name,
            subtitle: it.path,
            icon: itemIcon(it),
            action: { type: 'launch-item', itemId: it.id },
            alt: [{ id: 'reveal', label: 'Show in folder' }, { id: 'copy-path', label: 'Copy path' }],
            badge: it.kind === 'folder' ? 'Open folder' : 'Open',
          },
          m, it.kind === 'folder' ? WEIGHT.folder : WEIGHT.file, frecency(it.launchCount, it.lastUsed) + recencyOfMtime(it.mtime), it.favorite ? 20 : 0,
        );
      }
    }

    // Web: bookmarks, history, open tabs
    if (want('web')) {
      const bookmarked = new Set<string>();
      for (const b of this.d.bookmarks.list()) {
        if (b.kind !== 'bookmark' || !b.url) continue;
        const m = bestFieldMatch(q, [[b.title, 1], [displayUrl(b.url), 0.8]]);
        if (!m) continue;
        bookmarked.add(b.url);
        push(
          { id: `bm:${b.id}`, category: 'bookmark', title: b.title, subtitle: displayUrl(b.url), icon: { kind: 'favicon', src: b.favicon, url: b.url }, action: { type: 'navigate', url: b.url }, alt: [{ id: 'open-new-tab', label: 'Open in new tab' }], badge: 'Visit' },
          m, WEIGHT.bookmark, 0, b.favorite ? 30 : 10,
        );
      }
      for (const tab of this.d.openTabs()) {
        if (!tab.url || tab.url.startsWith('jesta:')) continue;
        const m = bestFieldMatch(q, [[tab.title, 1], [displayUrl(tab.url), 0.75]]);
        if (!m) continue;
        push({ id: `tab:${tab.id}`, category: 'tab', title: tab.title || displayUrl(tab.url), subtitle: `Open tab · ${displayUrl(tab.url)}`, icon: { kind: 'favicon', src: tab.favicon, url: tab.url }, action: { type: 'activate-tab', tabId: tab.id }, badge: 'Switch' }, m, WEIGHT.tab);
      }
      if (this.d.settings.get('search.includeHistory')) {
        for (const h of this.d.history.urlStats(q, 60)) {
          if (bookmarked.has(h.url)) continue;
          const m = bestFieldMatch(q, [[h.title, 1], [displayUrl(h.url), 0.85]]);
          if (!m) continue;
          push(
            { id: `hist:${h.url}`, category: 'history', title: h.title || displayUrl(h.url), subtitle: displayUrl(h.url), icon: { kind: 'favicon', src: h.favicon, url: h.url }, action: { type: 'navigate', url: h.url }, alt: [{ id: 'open-new-tab', label: 'Open in new tab' }], badge: 'Visit' },
            m, WEIGHT.history, frecency(h.visits, h.lastVisit),
          );
        }
      }
    }

    // Media
    if (want('media') && q.length >= 3) {
      let n = 0;
      for (const f of this.d.movies?.() ?? []) {
        const m = bestFieldMatch(q, [[f.title, 1], [f.directors.join(' '), 0.7]]);
        if (m < 600) continue;
        push({ id: `movie:${f.id}`, category: 'movie', title: f.title, subtitle: [f.year, f.directors[0], 'free film'].filter(Boolean).join(' · '), icon: f.poster ? { kind: 'image', src: f.poster } : { kind: 'lucide', name: 'clapperboard' }, action: { type: 'open-movie', movieId: f.id, play: false }, badge: 'Details' }, m, WEIGHT.media, 0, Math.min(10, f.popularity / 10));
        if (++n >= 8) break;
      }
    }
    if (want('media')) {
      const tracks = this.d.media.tracks({ text: q }).slice(0, 60);
      for (const tr of tracks) {
        const m = bestFieldMatch(q, [[tr.title, 1], [tr.artist, 0.8], [tr.album, 0.7]]);
        if (!m) continue;
        push(
          { id: `track:${tr.id}`, category: 'media', title: tr.title, subtitle: `${tr.artist} · ${tr.album}`, icon: tr.artKey ? { kind: 'image', src: `jesta-media://art/${tr.artKey}` } : { kind: 'lucide', name: 'music' }, action: { type: 'play-track', trackId: tr.id }, badge: 'Play' },
          m, WEIGHT.media, frecency(tr.playCount, tr.lastPlayed), tr.favorite ? 15 : 0,
        );
      }
      for (const al of this.d.media.albums()) {
        const m = bestFieldMatch(q, [[al.name, 1], [al.artist, 0.75]]);
        if (m < 500) continue;
        push({ id: `album:${al.key}`, category: 'media', title: al.name, subtitle: `Album · ${al.artist} · ${al.trackCount} tracks`, icon: al.artKey ? { kind: 'image', src: `jesta-media://art/${al.artKey}` } : { kind: 'lucide', name: 'disc-3' }, action: { type: 'play-album', albumKey: al.key }, badge: 'Play album' }, m, WEIGHT.media + 0.04);
      }
    }

    // JESTA: workspaces, commands, settings
    if (scope === 'all') {
      for (const w of this.d.workspaces.list()) {
        const m = fuzzyMatch(q, w.name).score;
        if (!m) continue;
        push({ id: `ws:${w.id}`, category: 'workspace', title: w.name, subtitle: `Workspace · ${w.tabCount} tab${w.tabCount === 1 ? '' : 's'}`, icon: { kind: 'lucide', name: w.icon || 'layers' }, action: { type: 'activate-workspace', workspaceId: w.id }, badge: 'Switch' }, m, WEIGHT.workspace, w.lastActiveAt ? frecency(3, w.lastActiveAt) : 0);
      }
      for (const c of COMMANDS) {
        const m = Math.max(fuzzyMatch(q, c.title).score, Math.round(fuzzyMatch(q, c.keywords).score * 0.7));
        if (m < 200) continue;
        push({ id: `cmd:${c.id}`, category: 'command', title: c.title, subtitle: 'Command', icon: { kind: 'lucide', name: c.icon }, action: { type: 'command', commandId: c.id }, badge: 'Run' }, m, WEIGHT.command);
      }
      for (const s of SETTING_SECTIONS) {
        const m = Math.max(fuzzyMatch(q, s.title).score, Math.round(fuzzyMatch(q, s.keywords).score * 0.75));
        if (m < 300) continue;
        push({ id: `set:${s.id}`, category: 'setting', title: `${s.title} settings`, subtitle: 'Settings', icon: { kind: 'lucide', name: 'settings-2' }, action: { type: 'open-setting', section: s.id }, badge: 'Open' }, m, WEIGHT.setting);
      }
    }

    out.sort((a, b) => b.score - a.score);
    const dedup: SearchResult[] = [];
    const seen = new Set<string>();
    for (const r of out) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      dedup.push(r);
      if (dedup.length >= limit) break;
    }

    // Web fallbacks always available at the end (or the top if the input is clearly a URL)
    if (want('web') || scope === 'all') {
      const engines = this.engines();
      const cls = classifyInput(q, engines, this.d.settings.get('browser.searchEngine'));
      if (cls.kind === 'url') {
        dedup.unshift({ id: `url:${cls.url}`, category: 'web', title: displayUrl(cls.url), subtitle: 'Open website', icon: { kind: 'favicon', src: null, url: cls.url }, action: { type: 'navigate', url: cls.url }, score: 5000, alt: [{ id: 'open-new-tab', label: 'Open in new tab' }], badge: 'Go' });
      } else {
        dedup.push({ id: `web:${cls.engine.id}`, category: 'web', title: cls.query, subtitle: cls.engine.id === 'jesta' ? 'JESTA Search' : `Search ${cls.engine.name}`, icon: { kind: 'lucide', name: 'search' }, action: { type: 'search-web', query: cls.query, engineId: cls.engine.id }, score: 1, alt: [{ id: 'open-new-tab', label: 'Search in new tab' }], badge: 'Search' });
      }
    }
    return { query: text, results: dedup, tookMs: Math.round(performance.now() - t0) };
  }
}

function recencyOfMtime(mtime: number): number {
  if (!mtime) return 0;
  const days = (Date.now() - mtime) / 86_400_000;
  return days < 2 ? 0.8 : days < 14 ? 0.4 : days < 60 ? 0.15 : 0;
}
