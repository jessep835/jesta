// The JESTA Search bar, shown above JESTA Search results pages: matches from this PC,
// SafeSearch and time filters, and quick access to search settings.

import { useEffect, useState } from 'react';
import { useApp } from '../stores/app';
import { invoke } from '../lib/api';
import { executeResult } from '../lib/execute';
import { Icon } from '../components/Icon';
import { IconButton, Segmented } from '../components/ui';
import { ResultIcon } from './Results';
import { parseResultsUrl, withFilters, SAFE_LABELS, type SafeSearch } from '@shared/jesta-search';
import type { SearchResult, TabState } from '@shared/types';

const LOCAL = new Set(['app', 'game', 'file', 'folder', 'bookmark', 'media', 'workspace']);

function useLocalMatches(query: string, enabled: boolean): SearchResult[] {
  const [list, setList] = useState<SearchResult[]>([]);
  useEffect(() => {
    if (!enabled || !query.trim()) return setList([]);
    let live = true;
    invoke('search:query', { text: query, scope: 'all', limit: 24 })
      .then((r) => {
        if (!live) return;
        // One chip per name: a game and its Start-menu shortcut are the same thing to the user.
        const seen = new Set<string>();
        setList(r.results.filter((x) => LOCAL.has(x.category) && x.score >= 0.5 && !seen.has(x.title.toLowerCase()) && seen.add(x.title.toLowerCase())).slice(0, 4));
      })
      .catch(() => live && setList([]));
    return () => {
      live = false;
    };
  }, [query, enabled]);
  return list;
}

export function SearchBar({ tab }: { tab: TabState }) {
  const parsed = parseResultsUrl(tab.url);
  const settings = useApp((s) => s.settings);
  const setSetting = useApp((s) => s.setSetting);
  const local = useLocalMatches(parsed?.query ?? '', settings['search.web.localMatches'] && !tab.private);
  if (!parsed) return null;
  const safe: SafeSearch = parsed.safe ?? settings['search.web.safe'];
  const go = (url: string) => invoke('tabs:navigate', { tabId: tab.id, input: url });

  return (
    <div className="jsearch-bar" role="toolbar" aria-label="JESTA Search">
      <div className="jsearch-brand" data-tip="Web results come from DuckDuckGo, styled by JESTA">
        <span className="jsearch-mark"><Icon name="search" size={13} /></span>
        <span className="jsearch-name">JESTA Search</span>
        <span className="jsearch-src">via DuckDuckGo</span>
      </div>

      {local.length > 0 && (
        <div className="jsearch-local" aria-label="On this PC">
          <span className="jsearch-label">On this PC</span>
          {local.map((r) => (
            <button key={r.id} className="jsearch-chip" onClick={() => executeResult(r, parsed.query, 'none')} data-tip={r.subtitle || r.title}>
              <ResultIcon r={r} size={18} />
              <span className="ellipsis">{r.title}</span>
            </button>
          ))}
        </div>
      )}

      <div className="jsearch-spacer" />

      <div className="jsearch-filters">
        <span className="jsearch-label">SafeSearch</span>
        <Segmented
          size="sm"
          value={safe}
          onChange={(v: SafeSearch) => {
            setSetting('search.web.safe', v);
            go(withFilters(tab.url, { safe: v }));
          }}
          options={(Object.keys(SAFE_LABELS) as SafeSearch[]).map((k) => ({ value: k, label: SAFE_LABELS[k] }))}
        />
        <IconButton icon="settings" size="sm" label="Search settings" onClick={() => useApp.getState().openSettings('browser')} />
      </div>
    </div>
  );
}
