import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '../lib/api';
import { Icon } from '../components/Icon';
import { Favicon, Kbd, Thumb } from '../components/ui';
import { fuzzyMatch } from '@shared/fuzzy';
import type { ResultCategory, SearchResult } from '@shared/types';
import './results.css';

export const CATEGORY_LABEL: Record<ResultCategory, string> = {
  top: 'Top result', action: 'Actions', page: 'Pages you’ve read', app: 'Applications', game: 'Games', file: 'Files', folder: 'Folders', web: 'Web', bookmark: 'Bookmarks', history: 'History',
  media: 'Music', movie: 'Movies', workspace: 'Workspaces', command: 'Commands', setting: 'Settings', tab: 'Open tabs',
};

export type Scope = 'all' | 'apps' | 'games' | 'files' | 'web' | 'media';

/** Debounced live search with stale-response protection. Keeps previous results while typing. */
export function useSearch(query: string, scope: Scope, limit = 40) {
  const [results, setResults] = useState<SearchResult[]>([]);
  const [pending, setPending] = useState(false);
  const seq = useRef(0);
  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setResults([]);
      setPending(false);
      return;
    }
    const id = ++seq.current;
    setPending(true);
    let base: SearchResult[] = [];
    let pages: SearchResult[] = [];
    // Pages you've read (by their words, or by meaning with smart search) arrive a moment later.
    const merge = () => {
      if (id !== seq.current) return;
      const pageUrls = new Set(pages.map((p) => p.id.slice(5)));
      const merged = [...base.filter((r) => !(r.id.startsWith('hist:') && pageUrls.has(r.id.slice(5)))), ...pages];
      merged.sort((a, b) => b.score - a.score);
      setResults(merged);
    };
    const t = setTimeout(() => {
      invoke('search:query', { text: q, scope, limit })
        .then((r) => {
          base = r.results;
          merge();
        })
        .catch(() => undefined)
        .finally(() => id === seq.current && setPending(false));
    }, q.length < 2 ? 30 : 55);
    const tp = (scope === 'all' || scope === 'web') && q.length >= 3
      ? setTimeout(() => {
          invoke('search:pages', { text: q })
            .then((r) => {
              pages = r;
              merge();
            })
            .catch(() => undefined);
        }, 160)
      : null;
    return () => {
      clearTimeout(t);
      if (tp) clearTimeout(tp);
    };
  }, [query, scope, limit]);
  return { results, pending };
}

/** Group results: the single best result first, then categories ordered by their best score. */
export function groupResults(results: SearchResult[]): { category: ResultCategory; items: SearchResult[] }[] {
  if (!results.length) return [];
  const [top, ...rest] = results[0].category === 'web' && results[0].score < 10 && results.length > 1 ? [results[1], results[0], ...results.slice(2)] : results;
  const groups = new Map<ResultCategory, SearchResult[]>();
  for (const r of rest) {
    const list = groups.get(r.category) ?? [];
    if (list.length < 6) list.push(r);
    groups.set(r.category, list);
  }
  const ordered = [...groups.entries()].sort((a, b) => {
    if (a[0] === 'web' && a[1][0].score < 10) return 1;
    if (b[0] === 'web' && b[1][0].score < 10) return -1;
    return b[1][0].score - a[1][0].score;
  });
  return [{ category: 'top', items: [top] }, ...ordered.map(([category, items]) => ({ category, items }))];
}

export function ResultIcon({ r, size = 30 }: { r: SearchResult; size?: number }) {
  const i = r.icon;
  if (i.kind === 'favicon') return <span className="res-icon res-icon-fav" style={{ width: size, height: size }}><Favicon src={i.src} url={i.url} size={Math.round(size * 0.55)} /></span>;
  if (i.kind === 'image')
    return (
      <span className={`res-icon res-icon-img ${r.category === 'game' ? 'is-game' : ''} ${r.category === 'media' ? 'is-art' : ''}`} style={{ width: size, height: size }}>
        <Thumb src={i.src} alt={r.title} fallbackIcon={r.category === 'app' ? 'app-window' : r.category === 'media' ? 'music' : 'file-image'} letter={r.category === 'game'} fit={r.category === 'app' ? 'contain' : 'cover'} />
      </span>
    );
  return (
    <span className={`res-icon res-icon-lucide is-${r.category}`} style={{ width: size, height: size }}>
      <Icon name={i.name} size={Math.round(size * 0.52)} />
    </span>
  );
}

export const Highlight = memo(function Highlight({ text, query }: { text: string; query: string }) {
  const positions = useMemo(() => new Set(fuzzyMatch(query, text).positions), [text, query]);
  if (!positions.size) return <>{text}</>;
  const out: React.ReactNode[] = [];
  let buf = '';
  let inMatch = false;
  for (let i = 0; i < text.length; i++) {
    const m = positions.has(i);
    if (m !== inMatch) {
      if (buf) out.push(inMatch ? <mark key={i}>{buf}</mark> : buf);
      buf = '';
      inMatch = m;
    }
    buf += text[i];
  }
  if (buf) out.push(inMatch ? <mark key="end">{buf}</mark> : buf);
  return <>{out}</>;
});

export const ResultRow = memo(function ResultRow({ r, query, selected, onSelect, onHover, compact }: { r: SearchResult; query: string; selected: boolean; onSelect: (e: React.MouseEvent) => void; onHover: () => void; compact?: boolean }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [selected]);
  return (
    <button ref={ref} className={`res-row ${selected ? 'is-selected' : ''} ${compact ? 'is-compact' : ''}`} onClick={onSelect} onPointerMove={onHover} role="option" aria-selected={selected}>
      <ResultIcon r={r} size={compact ? 24 : 30} />
      <span className="res-text">
        <span className="res-title ellipsis">
          <Highlight text={r.title} query={query} />
        </span>
        {r.subtitle && <span className="res-sub ellipsis">{r.subtitle}</span>}
      </span>
      {selected && r.badge && (
        <span className="res-action">
          {r.badge}
          <Kbd keys="↵" />
        </span>
      )}
    </button>
  );
});
