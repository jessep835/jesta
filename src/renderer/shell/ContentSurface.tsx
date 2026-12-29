import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { SearchBar } from './SearchBar';
import { parseResultsUrl } from '@shared/jesta-search';
import { useApp, NEW_TAB_URL, isWebUrl } from '../stores/app';
import { invoke } from '../lib/api';
import { runAction } from '../lib/actions';
import { Icon } from '../components/Icon';
import { Button, IconButton, Spinner, Switch, TextField } from '../components/ui';
import { sanitizeHtml } from '../lib/sanitize';
import type { Surface, TabState } from '@shared/types';
import type { ReaderDoc } from '@shared/ipc';

const Home = lazy(() => import('../views/Home'));
const Library = lazy(() => import('../views/Library'));
const Games = lazy(() => import('../views/Games'));
const Movies = lazy(() => import('../views/Movies'));
const Media = lazy(() => import('../views/Media'));
const Workspaces = lazy(() => import('../views/Workspaces'));
const Downloads = lazy(() => import('../views/Downloads'));
const History = lazy(() => import('../views/History'));
const Bookmarks = lazy(() => import('../views/Bookmarks'));
const SettingsView = lazy(() => import('../views/Settings'));

const VIEWS: Partial<Record<Surface, React.LazyExoticComponent<React.ComponentType<{ asNewTab?: boolean }>>>> = {
  home: Home, library: Library, games: Games, movies: Movies, media: Media, workspaces: Workspaces, downloads: Downloads, history: History, bookmarks: Bookmarks, settings: SettingsView,
};

export function ContentSurface() {
  const surface = useApp((s) => s.surface);
  const tab = useApp((s) => s.tabs.tabs.find((t) => t.id === s.tabs.activeTabId) ?? null);
  const layers = useApp((s) => s.layers);
  const reader = useApp((s) => (tab ? s.reader[tab.id] : undefined));
  const findOpen = useApp((s) => s.findOpen);
  const permission = useApp((s) => s.permission);
  const passwordOffer = useApp((s) => s.passwordOffer);
  const searchEngine = useApp((s) => s.settings['browser.searchEngine']);
  const onResults = surface === 'browser' && !!tab && searchEngine === 'jesta' && !!parseResultsUrl(tab.url);
  const viewport = useRef<HTMLDivElement>(null);
  const [snapshot, setSnapshot] = useState<string | null>(null);

  const webTab = surface === 'browser' && !!tab && isWebUrl(tab.url) && !tab.error && !tab.crashed && !reader;
  const wantVisible = webTab && layers === 0;

  // Report the viewport rectangle so the main process can position the native web view exactly.
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el) return;
    let raf = 0;
    const send = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const r = el.getBoundingClientRect();
        invoke('tabs:setBounds', { bounds: { x: r.left, y: r.top, width: r.width, height: r.height } }).catch(() => undefined);
      });
    };
    send();
    const ro = new ResizeObserver(send);
    ro.observe(el);
    window.addEventListener('resize', send);
    const sheet = el.closest('.app');
    sheet?.addEventListener('transitionend', send);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', send);
      sheet?.removeEventListener('transitionend', send);
      cancelAnimationFrame(raf);
    };
  }, [findOpen, permission, surface, onResults]);

  // Visibility: when UI layers open over a live page, freeze it as a snapshot and hide the native view.
  useEffect(() => {
    let cancelled = false;
    if (wantVisible) {
      invoke('tabs:setVisible', { visible: true }).then(() => {
        if (!cancelled) requestAnimationFrame(() => setSnapshot(null));
      });
      useApp.setState({ webVisible: true });
    } else if (webTab && layers > 0) {
      invoke('tabs:captureActive').then((jpg) => {
        if (cancelled) return;
        setSnapshot(jpg ? `data:image/jpeg;base64,${jpg}` : null);
        invoke('tabs:setVisible', { visible: false });
        useApp.setState({ webVisible: false });
      });
    } else {
      setSnapshot(null);
      invoke('tabs:setVisible', { visible: false });
      useApp.setState({ webVisible: false });
    }
    return () => {
      cancelled = true;
    };
  }, [wantVisible, webTab, layers, tab?.id]);

  const View = VIEWS[surface];
  let body: React.ReactNode = null;
  if (surface === 'browser') {
    if (!tab || tab.url === NEW_TAB_URL) body = <Home asNewTab />;
    else if (tab.crashed) body = <WebState tab={tab} kind="crash" />;
    else if (tab.error) body = <WebState tab={tab} kind="error" />;
    else if (reader) body = <ReaderView doc={reader} tabId={tab.id} />;
    else if (snapshot && layers > 0)
      body = (
        <>
          <img className="viewport-snapshot" src={snapshot} alt="" />
          <div className="viewport-snapshot-dim" />
        </>
      );
  } else if (View) body = <View />;

  return (
    <main className="content">
      <div className="sheet">
        {surface === 'browser' && permission && <PermissionBar />}
        {surface === 'browser' && passwordOffer && passwordOffer.tabId === tab?.id && <PasswordBar />}
        {surface === 'browser' && findOpen && webTab && <FindBar />}
        {surface === 'browser' && webTab && searchEngine === 'jesta' && parseResultsUrl(tab!.url) && <SearchBar tab={tab!} />}
        <div className="viewport" ref={viewport}>
          <Suspense fallback={<div className="webstate"><Spinner size={20} /></div>}>{body}</Suspense>
        </div>
      </div>
    </main>
  );
}

function FindBar() {
  const result = useApp((s) => s.findResult);
  const tabId = useApp((s) => s.tabs.activeTabId);
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    const focus = () => {
      input.current?.focus();
      input.current?.select();
    };
    window.addEventListener('jesta:focus-find', focus);
    return () => window.removeEventListener('jesta:focus-find', focus);
  }, []);
  useEffect(() => {
    const t = setTimeout(() => invoke('tabs:find', { text }), 80);
    return () => clearTimeout(t);
  }, [text]);
  const close = () => {
    invoke('tabs:stopFind');
    useApp.setState({ findOpen: false, findResult: null });
  };
  useEffect(() => close, [tabId]);
  const matches = result && result.tabId === tabId ? result : null;
  return (
    <div className="strip" role="search">
      <Icon name="text-search" size={15} style={{ color: 'var(--text-3)' }} />
      <span className="strip-text">Find on page</span>
      <TextField
        ref={input}
        className="find-input"
        fieldSize="sm"
        value={text}
        placeholder="Find…"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') invoke('tabs:find', { text, forward: !e.shiftKey, findNext: true });
          if (e.key === 'Escape') close();
        }}
        trailing={<span className="find-count tnum">{text ? (matches ? `${matches.active} of ${matches.matches}` : '') : ''}</span>}
      />
      <IconButton icon="chevron-up" label="Previous match" size="sm" shortcut="Shift+Enter" disabled={!text} onClick={() => invoke('tabs:find', { text, forward: false, findNext: true })} />
      <IconButton icon="chevron-down" label="Next match" size="sm" shortcut="Enter" disabled={!text} onClick={() => invoke('tabs:find', { text, forward: true, findNext: true })} />
      <IconButton icon="x" label="Close find bar" size="sm" shortcut="Esc" onClick={close} />
    </div>
  );
}

function PasswordBar() {
  const p = useApp((s) => s.passwordOffer)!;
  const respond = (action: 'save' | 'never' | 'dismiss') => {
    invoke('passwords:respond', { tabId: p.tabId, action }).catch(() => undefined);
    useApp.setState({ passwordOffer: null });
    if (action === 'save') useApp.getState().toast({ kind: 'success', title: p.update ? 'Password updated' : 'Password saved', body: 'Encrypted on this PC. Manage it in Settings → Passwords.' });
  };
  let host = p.origin;
  try {
    host = new URL(p.origin).host;
  } catch {
    /* keep */
  }
  return (
    <div className="strip" role="alertdialog" aria-label="Save password">
      <Icon name="key-round" size={16} style={{ color: 'var(--accent-text)' }} />
      <span className="strip-text">
        {p.update ? 'Update the saved password' : 'Save your password'} for <strong>{p.username || 'this account'}</strong> on <strong>{host}</strong>?
      </span>
      {!p.update && <Button size="sm" variant="ghost" onClick={() => respond('never')}>Never for this site</Button>}
      <Button size="sm" variant="ghost" onClick={() => respond('dismiss')}>Not now</Button>
      <Button size="sm" variant="primary" onClick={() => respond('save')}>{p.update ? 'Update' : 'Save'}</Button>
    </div>
  );
}

function PermissionBar() {
  const p = useApp((s) => s.permission)!;
  const [remember, setRemember] = useState(true);
  const respond = (allow: boolean) => {
    invoke('permissions:respond', { requestId: p.requestId, allow, remember });
    useApp.setState({ permission: null });
  };
  let host = p.origin;
  try {
    host = new URL(p.origin).host;
  } catch {
    /* keep */
  }
  return (
    <div className="strip" role="alertdialog" aria-label="Permission request">
      <Icon name="shield" size={16} style={{ color: 'var(--accent-text)' }} />
      <span className="strip-text">
        <strong>{host}</strong> wants to use your {p.permission}.
      </span>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--fs-sm)', color: 'var(--text-2)' }}>
        <Switch checked={remember} onChange={setRemember} label="Remember this decision" /> Remember
      </label>
      <Button size="sm" variant="ghost" onClick={() => respond(false)}>
        Block
      </Button>
      <Button size="sm" variant="primary" onClick={() => respond(true)}>
        Allow
      </Button>
    </div>
  );
}

const ERRORS: Record<number, { title: string; body: string }> = {
  [-105]: { title: 'This site can’t be found', body: 'The address could not be resolved. Check the spelling, or your internet connection.' },
  [-106]: { title: 'You’re offline', body: 'JESTA can’t reach the internet. Check your network connection.' },
  [-102]: { title: 'Connection refused', body: 'The server refused the connection. It may be down or not accepting requests on this port.' },
  [-118]: { title: 'Connection timed out', body: 'The server took too long to respond.' },
  [-109]: { title: 'Address unreachable', body: 'The address could not be reached.' },
  [-200]: { title: 'Your connection isn’t private', body: 'The site’s security certificate is not trusted. Someone could be trying to intercept your information.' },
  [-201]: { title: 'Certificate date invalid', body: 'The site’s security certificate has expired or is not yet valid.' },
  [-202]: { title: 'Certificate authority invalid', body: 'The site’s certificate was issued by an untrusted authority.' },
  [-1000]: { title: 'Page unresponsive', body: 'This page has stopped responding. You can wait, or reload it.' },
};

function WebState({ tab, kind }: { tab: TabState; kind: 'error' | 'crash' }) {
  const e = tab.error;
  const info = kind === 'crash'
    ? { title: 'This page crashed', body: 'Something went wrong while displaying this page. Reloading usually fixes it.' }
    : e?.httpFallback
      ? { title: 'This site doesn’t offer a secure connection', body: 'HTTPS-only mode is on, so JESTA tried a secure (HTTPS) connection and it failed. Anyone on your network could see or change what you send to the HTTP version of this site.' }
      : null;
  const info2 = info ?? ERRORS[e?.code ?? 0] ?? { title: 'This page couldn’t load', body: e?.description || 'An unexpected network error occurred.' };
  return (
    <div className="webstate">
      <div className="webstate-card">
        <div className="webstate-icon">
          <Icon name={kind === 'crash' ? 'triangle-alert' : e?.code && e.code <= -200 && e.code > -300 ? 'shield-alert' : 'globe'} size={20} />
        </div>
        <h2>{info2.title}</h2>
        <p>{info2.body}</p>
        {e && (
          <code>
            {e.description || 'ERROR'} ({e.code}) · {e.url}
          </code>
        )}
        <div className="webstate-actions">
          <Button variant="primary" icon="rotate-cw" onClick={() => runAction('page.reload')}>
            Try again
          </Button>
          {e?.httpFallback && (
            <Button variant="secondary" icon="lock-open" onClick={() => invoke('tabs:allowHttp', { tabId: tab.id })}>
              Continue to HTTP site
            </Button>
          )}
          {tab.canGoBack && (
            <Button variant="secondary" icon="arrow-left" onClick={() => runAction('page.back')}>
              Go back
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function ReaderView({ doc, tabId }: { doc: ReaderDoc; tabId: string }) {
  const [size, setSize] = useState(18);
  const html = sanitizeHtml(doc.html);
  const exit = () => {
    const { [tabId]: _, ...rest } = useApp.getState().reader;
    useApp.setState({ reader: rest });
  };
  return (
    <div className="surface-scroll reader" onClick={(e) => {
      const a = (e.target as HTMLElement).closest('a');
      if (a?.href) {
        e.preventDefault();
        exit();
        invoke('tabs:navigate', { tabId, input: a.href });
      }
    }}>
      <div className="reader-bar">
        <span className="reader-site">{doc.siteName}</span>
        <span style={{ flex: 1 }} />
        <IconButton icon="minus" label="Smaller text" size="sm" onClick={() => setSize((s) => Math.max(14, s - 1))} />
        <IconButton icon="plus" label="Larger text" size="sm" onClick={() => setSize((s) => Math.min(26, s + 1))} />
        <Button size="sm" variant="subtle" icon="x" onClick={exit}>
          Exit reader
        </Button>
      </div>
      <article className="reader-article" style={{ fontSize: size }}>
        <h1>{doc.title}</h1>
        {doc.byline && <p className="reader-byline">{doc.byline}</p>}
        <div dangerouslySetInnerHTML={{ __html: html }} />
      </article>
    </div>
  );
}
