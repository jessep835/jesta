import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useApp, NEW_TAB_URL } from '../stores/app';
import { invoke } from '../lib/api';
import { executeResult, type Modifier } from '../lib/execute';
import { Icon } from '../components/Icon';
import { Kbd, Spinner, useLayer } from '../components/ui';
import { CATEGORY_LABEL, groupResults, ResultRow, useSearch, type Scope } from './Results';
import { displayUrl } from '@shared/omnibox';
import type { LibraryItem, SearchResult } from '@shared/types';
import './palette.css';

const SCOPES: { id: Scope; label: string; icon: string }[] = [
  { id: 'all', label: 'Everything', icon: 'search' },
  { id: 'apps', label: 'Apps', icon: 'app-window' },
  { id: 'games', label: 'Games', icon: 'gamepad-2' },
  { id: 'files', label: 'Files', icon: 'file' },
  { id: 'web', label: 'Web', icon: 'globe' },
  { id: 'media', label: 'Music', icon: 'music' },
];

const SUGGESTED: SearchResult[] = [
  { id: 'cmd:tab.new', category: 'command', title: 'New tab', subtitle: 'Command', icon: { kind: 'lucide', name: 'plus' }, score: 0, action: { type: 'command', commandId: 'tab.new' }, badge: 'Run' },
  { id: 'cmd:nav.library', category: 'command', title: 'Open Library', subtitle: 'Command', icon: { kind: 'lucide', name: 'library' }, score: 0, action: { type: 'command', commandId: 'nav.library' }, badge: 'Run' },
  { id: 'cmd:nav.movies', category: 'command', title: 'Open Movies', subtitle: 'Command', icon: { kind: 'lucide', name: 'clapperboard' }, score: 0, action: { type: 'command', commandId: 'nav.movies' }, badge: 'Run' },
  { id: 'cmd:nav.games', category: 'command', title: 'Open Games', subtitle: 'Command', icon: { kind: 'lucide', name: 'gamepad-2' }, score: 0, action: { type: 'command', commandId: 'nav.games' }, badge: 'Run' },
  { id: 'cmd:workspace.new', category: 'command', title: 'Create workspace', subtitle: 'Command', icon: { kind: 'lucide', name: 'square-plus' }, score: 0, action: { type: 'command', commandId: 'workspace.new' }, badge: 'Run' },
  { id: 'cmd:theme.toggle', category: 'command', title: 'Toggle light / dark theme', subtitle: 'Command', icon: { kind: 'lucide', name: 'sun-moon' }, score: 0, action: { type: 'command', commandId: 'theme.toggle' }, badge: 'Run' },
];

export function CommandPalette() {
  const open = useApp((s) => s.paletteOpen);
  if (!open) return null;
  return <Palette />;
}

function Palette() {
  const seed = useApp((s) => s.paletteSeed);
  const close = useApp((s) => s.closePalette);
  const tabs = useApp((s) => s.tabs.tabs);
  const [query, setQuery] = useState(seed);
  const [scope, setScope] = useState<Scope>('all');
  const [sel, setSel] = useState(0);
  const [recentQueries, setRecentQueries] = useState<string[]>([]);
  const [recentItems, setRecentItems] = useState<LibraryItem[]>([]);
  const input = useRef<HTMLInputElement>(null);
  useLayer(true);

  const { results, pending } = useSearch(query, scope, 50);

  useEffect(() => {
    input.current?.focus();
    invoke('search:recent').then(setRecentQueries).catch(() => undefined);
    invoke('library:query', { sort: 'recent', limit: 6, kinds: ['app', 'game', 'file', 'folder'] })
      .then((p) => setRecentItems(p.items.filter((i) => i.lastUsed > 0)))
      .catch(() => undefined);
  }, []);

  // Escape must close the palette even if focus has drifted outside it
  // (e.g. a click on the page behind); inside it, onKey below handles keys.
  useEffect(() => {
    const onWindowKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (e.target instanceof Element && e.target.closest('.palette')) return;
      e.preventDefault();
      close();
    };
    window.addEventListener('keydown', onWindowKey);
    return () => window.removeEventListener('keydown', onWindowKey);
  }, [close]);

  // Results shown when the query is empty: recent items, open tabs and suggestions.
  const idle = useMemo((): { category: string; items: SearchResult[] }[] => {
    const groups: { category: string; items: SearchResult[] }[] = [];
    if (recentItems.length)
      groups.push({
        category: 'Recent',
        items: recentItems.map((it) => ({
          id: `item:${it.id}`,
          category: it.kind === 'game' ? 'game' : it.kind === 'folder' ? 'folder' : it.kind === 'file' ? 'file' : 'app',
          title: it.name,
          subtitle: it.kind === 'game' ? 'Game' : it.kind === 'app' ? 'Application' : it.path,
          icon: it.kind === 'app' ? { kind: 'image', src: `jesta-media://icon/${it.id}` } : it.kind === 'game' ? { kind: 'image', src: `jesta-media://game/${it.id}/icon` } : { kind: 'lucide', name: it.kind === 'folder' ? 'folder' : 'file' },
          score: 0,
          action: { type: 'launch-item', itemId: it.id },
          badge: it.kind === 'game' ? 'Play' : 'Open',
        })),
      });
    const openTabs = tabs.filter((t) => t.url && t.url !== NEW_TAB_URL).slice(0, 5);
    if (openTabs.length)
      groups.push({
        category: 'Open tabs',
        items: openTabs.map((t) => ({ id: `tab:${t.id}`, category: 'tab', title: t.title || displayUrl(t.url), subtitle: displayUrl(t.url), icon: { kind: 'favicon', src: t.favicon, url: t.url }, score: 0, action: { type: 'activate-tab', tabId: t.id }, badge: 'Switch' })),
      });
    groups.push({ category: 'Suggestions', items: SUGGESTED });
    return groups;
  }, [recentItems, tabs]);

  const grouped = useMemo(() => (query.trim() ? groupResults(results).map((g) => ({ category: CATEGORY_LABEL[g.category], items: g.items })) : idle), [query, results, idle]);
  const flat = useMemo(() => grouped.flatMap((g) => g.items), [grouped]);

  useEffect(() => setSel(0), [results, scope, query]);

  const run = (r: SearchResult | undefined, modifier: Modifier) => {
    if (!r) return;
    close();
    executeResult(r, query, modifier);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (query) setQuery('');
      else close();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSel((s) => Math.min(flat.length - 1, s + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSel((s) => Math.max(0, s - 1));
    } else if (e.key === 'PageDown') {
      e.preventDefault();
      setSel((s) => Math.min(flat.length - 1, s + 6));
    } else if (e.key === 'PageUp') {
      e.preventDefault();
      setSel((s) => Math.max(0, s - 6));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      run(flat[sel], e.ctrlKey ? 'newTab' : e.altKey ? 'reveal' : e.shiftKey && e.ctrlKey ? 'copyPath' : 'none');
    } else if (e.key === 'Tab') {
      e.preventDefault();
      const i = SCOPES.findIndex((s) => s.id === scope);
      setScope(SCOPES[(i + (e.shiftKey ? SCOPES.length - 1 : 1)) % SCOPES.length].id);
    } else if (e.key === 'c' && e.ctrlKey && e.shiftKey) {
      e.preventDefault();
      run(flat[sel], 'copyPath');
    }
  };

  const selected = flat[sel];
  let index = -1;
  return createPortal(
    <div className="palette-scrim" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="palette" role="dialog" aria-label="Command palette" onKeyDown={onKey}>
        <div className="palette-input-row">
          <Icon name="search" size={18} className="palette-search-icon" />
          <input
            ref={input}
            className="palette-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search apps, games, files, music, the web — or type a command"
            spellCheck={false}
            aria-autocomplete="list"
          />
          {pending && <Spinner size={14} />}
          <Kbd keys="Esc" />
        </div>
        <div className="palette-scopes" role="tablist">
          {SCOPES.map((s) => (
            <button key={s.id} role="tab" aria-selected={scope === s.id} className={`palette-scope ${scope === s.id ? 'is-active' : ''}`} onClick={() => {
              setScope(s.id);
              input.current?.focus();
            }}>
              <Icon name={s.icon} size={13} />
              {s.label}
            </button>
          ))}
          <span className="palette-scope-hint">
            <Kbd keys="Tab" /> to switch
          </span>
        </div>
        <div className="palette-results" role="listbox">
          {!query.trim() && recentQueries.length > 0 && (
            <div className="palette-recent">
              {recentQueries.slice(0, 6).map((q) => (
                <button key={q} className="palette-chip" onClick={() => setQuery(q)}>
                  <Icon name="history" size={12} />
                  {q}
                </button>
              ))}
            </div>
          )}
          {grouped.map((g) => (
            <div key={g.category} className="palette-group">
              <div className="res-group-label">{g.category}</div>
              {g.items.map((r) => {
                index++;
                const i = index;
                return <ResultRow key={`${g.category}:${r.id}`} r={r} query={query} selected={i === sel} onHover={() => setSel(i)} onSelect={(e) => run(r, e.ctrlKey ? 'newTab' : e.altKey ? 'reveal' : 'none')} />;
              })}
            </div>
          ))}
          {query.trim() && !pending && flat.length === 0 && <div className="palette-empty">No matches for “{query}”.</div>}
        </div>
        <div className="palette-foot">
          <span><Kbd keys="↑" /><Kbd keys="↓" /> navigate</span>
          <span><Kbd keys="↵" /> {selected?.badge ?? 'open'}</span>
          {selected && (selected.category === 'web' || selected.category === 'bookmark' || selected.category === 'history') && <span><Kbd keys="Ctrl+↵" /> new tab</span>}
          {selected?.alt?.some((a) => a.id === 'reveal') && <span><Kbd keys="Alt+↵" /> show in folder</span>}
          {selected?.alt?.some((a) => a.id === 'copy-path') && <span><Kbd keys="Ctrl+Shift+C" /> copy path</span>}
          <span className="palette-foot-brand">JESTA</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
