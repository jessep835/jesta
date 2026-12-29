import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useApp, NEW_TAB_URL, isWebUrl } from '../stores/app';
import { invoke, on } from '../lib/api';
import { runAction } from '../lib/actions';
import { executeResult } from '../lib/execute';
import { Icon } from '../components/Icon';
import { Button, IconButton, Popover, Switch, useLayer } from '../components/ui';
import { useSearch, ResultRow } from './Results';
import { displayUrl } from '@shared/omnibox';
import { parseResultsUrl } from '@shared/jesta-search';
import type { Bookmark, Download, SearchResult } from '@shared/types';
import type { SiteInfo } from '@shared/ipc';

export function Toolbar() {
  const tab = useApp((s) => s.tabs.tabs.find((t) => t.id === s.tabs.activeTabId) ?? null);
  const surface = useApp((s) => s.surface);
  const reader = useApp((s) => (tab ? s.reader[tab.id] : undefined));
  const onBrowser = surface === 'browser';
  const isWeb = onBrowser && isWebUrl(tab?.url);

  return (
    <div className="toolbar">
      <div className="toolbar-nav">
        <IconButton icon="arrow-left" label="Back" shortcut="Alt+Left" disabled={!tab?.canGoBack || !onBrowser} onClick={() => runAction('page.back')} tipPlacement="bottom" />
        <IconButton icon="arrow-right" label="Forward" shortcut="Alt+Right" disabled={!tab?.canGoForward || !onBrowser} onClick={() => runAction('page.forward')} />
        {tab?.loading && isWeb ? (
          <IconButton icon="x" label="Stop" shortcut="Esc" onClick={() => runAction('page.stop')} />
        ) : (
          <IconButton icon="rotate-cw" label="Reload" shortcut="Ctrl+R" disabled={!isWeb} onClick={() => runAction('page.reload')} />
        )}
      </div>
      <Omnibox />
      <div className="toolbar-actions">
        <NoticeSlot />
        {isWeb && (
          <IconButton icon="book-open" label={reader ? 'Exit reader view' : 'Reader view'} shortcut="Ctrl+Alt+R" active={!!reader} onClick={() => runAction('page.reader')} />
        )}
        <DownloadsButton />
        <IconButton icon="ellipsis-vertical" label="Menu" onClick={(e) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          invoke('menu:browser', { x: r.right - 260, y: r.bottom + 4 });
        }} />
      </div>
      {tab?.loading && isWeb && <div className="toolbar-progress" />}
    </div>
  );
}

function Omnibox() {
  const tab = useApp((s) => s.tabs.tabs.find((t) => t.id === s.tabs.activeTabId) ?? null);
  const surface = useApp((s) => s.surface);
  const focusToken = useApp((s) => s.addressFocusToken);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState(false);
  const [value, setValue] = useState('');
  const [typed, setTyped] = useState(false);
  const [sel, setSel] = useState(-1);
  const onBrowser = surface === 'browser';
  const url = tab?.url ?? '';
  const isInternal = !url || url === NEW_TAB_URL;
  const { results: local } = useSearch(typed ? value : '', 'all', 8);
  const suggestions = useWebSuggestions(typed ? value : '');
  const results = useMemo(() => mergeSuggestions(local, suggestions, value), [local, suggestions, value]);
  const showSuggest = focused && typed && value.trim().length > 0 && results.length > 0;
  useLayer(showSuggest);

  const searchEngine = useApp((s) => s.settings['browser.searchEngine']);
  const results_ = searchEngine === 'jesta' && onBrowser ? parseResultsUrl(url) : null;
  const shownValue = isInternal || !onBrowser ? '' : results_ ? results_.query : url;
  useEffect(() => {
    if (!focused) {
      setValue(shownValue);
      setTyped(false);
    }
  }, [url, focused, isInternal, onBrowser, shownValue]);

  useEffect(() => {
    if (!focusToken) return;
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.select();
    });
  }, [focusToken]);

  // New tabs focus the address bar automatically.
  useEffect(() => {
    if (onBrowser && tab && tab.url === NEW_TAB_URL && document.activeElement?.tagName !== 'INPUT') input.current?.focus();
  }, [tab?.id, onBrowser]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = (modifier: 'none' | 'newTab') => {
    const q = value.trim();
    if (!q) return;
    const chosen: SearchResult | undefined = sel >= 0 ? results[sel] : undefined;
    input.current?.blur();
    if (chosen) {
      executeResult(chosen, q, modifier);
      return;
    }
    const active = useApp.getState().activeTab();
    if (modifier === 'newTab' || !active || (surface !== 'browser' && active.url !== NEW_TAB_URL)) invoke('tabs:navigate', { input: q, newTab: true });
    else invoke('tabs:navigate', { tabId: active.id, input: q });
    useApp.getState().setSurface('browser');
  };

  const display = useMemo(() => {
    if (!onBrowser || isInternal) return null;
    if (results_) return { host: 'JESTA Search', rest: ` · ${results_.query}` };
    const d = displayUrl(url);
    const slash = d.indexOf('/');
    return slash > 0 ? { host: d.slice(0, slash), rest: d.slice(slash) } : { host: d, rest: '' };
  }, [url, onBrowser, isInternal, results_?.query]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div ref={box} className={`omnibox ${focused ? 'is-focused' : ''}`}>
      {onBrowser && !isInternal ? <SiteButton /> : <span className="icon-btn icon-btn-sm" style={{ color: 'var(--text-3)' }}><Icon name="search" size={15} /></span>}
      {!focused && display ? (
        <div className="omnibox-display" onClick={() => input.current?.focus()}>
          <span className="host">{display.host}</span>
          {display.rest}
        </div>
      ) : null}
      <input
        ref={input}
        className="omnibox-input"
        style={!focused && display ? { position: 'absolute', opacity: 0, pointerEvents: 'none', width: 0 } : undefined}
        value={value}
        placeholder={onBrowser ? 'Search or enter address' : 'Search the web, your computer, or enter an address'}
        spellCheck={false}
        onFocus={(e) => {
          setFocused(true);
          setSel(-1);
          requestAnimationFrame(() => e.target.select());
        }}
        onBlur={() => setTimeout(() => setFocused(false), 120)}
        onChange={(e) => {
          setValue(e.target.value);
          setTyped(true);
          setSel(-1);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            submit(e.altKey || e.ctrlKey ? 'newTab' : 'none');
          } else if (e.key === 'Escape') {
            if (typed) {
              setValue(shownValue);
              setTyped(false);
            } else input.current?.blur();
          } else if (e.key === 'ArrowDown' && showSuggest) {
            e.preventDefault();
            setSel((s) => Math.min(results.length - 1, s + 1));
          } else if (e.key === 'ArrowUp' && showSuggest) {
            e.preventDefault();
            setSel((s) => Math.max(-1, s - 1));
          }
        }}
      />
      {onBrowser && tab && Math.abs(tab.zoom - 1) > 0.01 && (
        <button className="omnibox-zoom tnum" data-tip="Reset zoom" onClick={() => runAction('page.zoomReset')}>
          {Math.round(tab.zoom * 100)}%
        </button>
      )}
      {onBrowser && tab && isWebUrl(tab.url) && <BookmarkStar url={tab.url} />}
      {showSuggest && (
        <div className="suggest" role="listbox" onMouseDown={(e) => e.preventDefault()}>
          {results.map((r, i) => (
            <ResultRow key={r.id} r={r} query={value} selected={i === sel} compact onHover={() => setSel(i)} onSelect={(e) => {
              input.current?.blur();
              executeResult(r, value, e.ctrlKey ? 'newTab' : 'none');
            }} />
          ))}
        </div>
      )}
    </div>
  );
}

/** Search suggestions from the web, fetched shortly after typing pauses. */
function useWebSuggestions(text: string): string[] {
  const [list, setList] = useState<string[]>([]);
  useEffect(() => {
    const q = text.trim();
    if (q.length < 2 || /^[a-z][a-z0-9+.-]*:\/\//i.test(q)) return setList([]);
    let live = true;
    const t = setTimeout(() => {
      invoke('search:webSuggest', { text: q }).then((r) => live && setList(r)).catch(() => undefined);
    }, 140);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [text]);
  return list;
}

/** Put web suggestions right after the "Search the web" row, as extra searches. */
function mergeSuggestions(results: SearchResult[], suggestions: string[], typed: string): SearchResult[] {
  const web = results.find((r) => r.action.type === 'search-web');
  if (!suggestions.length || !web || web.action.type !== 'search-web') return results;
  const engineId = web.action.engineId;
  const seen = new Set(results.map((r) => r.title.toLowerCase()));
  const extra: SearchResult[] = suggestions
    .filter((s) => !seen.has(s.toLowerCase()) && s.toLowerCase() !== typed.trim().toLowerCase())
    .slice(0, 4)
    .map((s) => ({ id: `suggest:${s}`, category: 'web', title: s, subtitle: web.subtitle, icon: { kind: 'lucide', name: 'search' }, score: web.score, action: { type: 'search-web', query: s, engineId } }));
  const i = results.indexOf(web);
  return [...results.slice(0, i + 1), ...extra, ...results.slice(i + 1)].slice(0, 12);
}

function BookmarkStar({ url }: { url: string }) {
  const [marked, setMarked] = useState(false);
  useEffect(() => {
    const check = () => invoke('bookmarks:list').then((list: Bookmark[]) => setMarked(list.some((b) => b.url === url))).catch(() => undefined);
    check();
    return on('bookmarks:changed', check);
  }, [url]);
  return (
    <IconButton
      icon="star"
      size="sm"
      label={marked ? 'Remove bookmark' : 'Bookmark this page'}
      shortcut="Ctrl+D"
      active={marked}
      className={marked ? 'is-starred' : ''}
      onClick={() => runAction('bookmark.toggle')}
      style={marked ? { color: 'var(--accent)' } : undefined}
    />
  );
}

function SiteButton() {
  const tab = useApp((s) => s.tabs.tabs.find((t) => t.id === s.tabs.activeTabId) ?? null);
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<SiteInfo | null>(null);
  useEffect(() => {
    if (open) invoke('tabs:siteInfo', {}).then(setInfo).catch(() => setInfo(null));
  }, [open]);
  if (!tab) return null;
  const sec = tab.security;
  const icon = sec === 'secure' ? 'lock' : sec === 'insecure' ? 'shield-alert' : sec === 'local' ? 'hard-drive' : 'info';
  return (
    <>
      <span className="site-btn">
        <IconButton ref={btn} icon={icon} size="sm" label={`${sec === 'secure' ? 'Connection is secure' : sec === 'insecure' ? 'Not secure' : 'Site information'}${tab.blocked ? ` · ${tab.blocked} ads and trackers blocked` : ''}`} className={`omnibox-security is-${sec}`} onClick={() => setOpen((o) => !o)} />
        {tab.blocked > 0 && <span className="site-blocked tnum" aria-hidden>{tab.blocked > 99 ? '99+' : tab.blocked}</span>}
      </span>
      <Popover anchor={btn.current} open={open} onClose={() => setOpen(false)} width={320}>
        <div className="siteinfo">
          <div className="siteinfo-head">
            <Icon name={icon} size={18} className={`omnibox-security is-${sec}`} />
            <div>
              <div className="siteinfo-origin">{info?.origin ?? displayUrl(tab.url)}</div>
              <div className="siteinfo-sub">
                {sec === 'secure' ? 'Your connection to this site is encrypted (HTTPS).' : sec === 'insecure' ? 'Information you send to this site could be read by others. Avoid entering passwords or payment details.' : sec === 'local' ? 'This is a local page or file.' : 'Browser page'}
              </div>
            </div>
          </div>
          {info && (
            <>
              <div className="siteinfo-sep" />
              <div className="siteinfo-row">
                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Icon name="shield-check" size={14} /> Block ads and trackers</span>
                <Switch
                  checked={info.adblockOn && !info.adblockAllowed}
                  disabled={!info.adblockOn}
                  label={`Block ads and trackers on ${info.site}`}
                  onChange={(on) => invoke('adblock:setAllowed', { site: info.site, allowed: !on }).then(() => invoke('tabs:siteInfo', {}).then(setInfo))}
                />
              </div>
              <div className="siteinfo-note muted">
                {!info.adblockOn ? 'Ad blocking is off in Settings → Privacy.' : info.adblockAllowed ? `Ads are allowed on ${info.site}.` : `${tab.blocked} blocked on this page`}
              </div>
              <div className="siteinfo-row">
                <span>Cookies</span>
                <span className="muted tnum">{info.cookies} in use</span>
              </div>
              <div className="siteinfo-row">
                <span>Zoom</span>
                <span className="muted tnum">{Math.round(info.zoom * 100)}%</span>
              </div>
              {info.permissions.length > 0 && <div className="siteinfo-sep" />}
              {info.permissions.map((p) => (
                <div className="siteinfo-row" key={p.permission}>
                  <span>{p.permission.replace(/^media:/, '').replace('+', ' & ')}</span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span className="muted">{p.value === 'allow' ? 'Allowed' : 'Blocked'}</span>
                    <IconButton icon="rotate-ccw" size="xs" label="Reset permission" onClick={() => invoke('permissions:clear', { origin: p.origin, permission: p.permission }).then(() => invoke('tabs:siteInfo', {}).then(setInfo))} />
                  </span>
                </div>
              ))}
              <div className="siteinfo-sep" />
              <div style={{ display: 'flex', gap: 6 }}>
                <Button size="sm" variant="subtle" icon="pin" onClick={() => {
                  invoke('pins:add', { scope: useApp.getState().tabs.workspaceId, kind: 'web', target: tab.url, title: tab.title || displayUrl(tab.url), icon: tab.favicon });
                  setOpen(false);
                }}>Pin to workspace</Button>
                <Button size="sm" variant="ghost" icon="settings-2" onClick={() => {
                  useApp.getState().openSettings('privacy');
                  setOpen(false);
                }}>Site settings</Button>
              </div>
            </>
          )}
        </div>
      </Popover>
    </>
  );
}

function DownloadsButton() {
  const [list, setList] = useState<Download[]>([]);
  useEffect(() => {
    invoke('downloads:list').then(setList).catch(() => undefined);
    return on('downloads:changed', setList);
  }, []);
  const active = list.filter((d) => d.state === 'progressing');
  const total = active.reduce((n, d) => n + d.totalBytes, 0);
  const got = active.reduce((n, d) => n + d.receivedBytes, 0);
  const pct = total ? got / total : 0;
  const r = 11;
  const c = 2 * Math.PI * r;
  return (
    <span className="dl-btn">
      <IconButton icon="download" label={active.length ? `Downloading ${active.length} file${active.length === 1 ? '' : 's'}` : 'Downloads'} shortcut="Ctrl+J" active={active.length > 0} onClick={() => useApp.getState().setSurface('downloads')} />
      {active.length > 0 && (
        <svg className="dl-ring" viewBox="0 0 24 24">
          <circle cx="12" cy="12" r={r} fill="none" stroke="var(--accent-line)" strokeWidth="1.5" />
          <circle cx="12" cy="12" r={r} fill="none" stroke="var(--accent)" strokeWidth="1.5" strokeDasharray={c} strokeDashoffset={c * (1 - (total ? pct : 0.25))} transform="rotate(-90 12 12)" strokeLinecap="round" style={{ transition: 'stroke-dashoffset 200ms' }} />
        </svg>
      )}
    </span>
  );
}

/** Toasts render here while a live web page occupies the content area (nothing can overlap a web view). */
function NoticeSlot() {
  return <span id="toolbar-notice" style={{ display: 'contents' }} />;
}

export function ToolbarNotice({ children }: { children: React.ReactNode }) {
  const el = document.getElementById('toolbar-notice');
  return el ? createPortal(children, el) : null;
}
