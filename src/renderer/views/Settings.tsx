import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useApp, accentHex } from '../stores/app';
import { ImportPanel } from '../components/ImportPanel';
import { invoke } from '../lib/api';
import { useLive } from '../lib/hooks';
import { Icon } from '../components/Icon';
import { Button, EmptyState, IconButton, Kbd, Segmented, Select, Switch, TextField } from '../components/ui';
import { ScanBanner } from './Library';
import { ACCENTS, DEFAULT_SETTINGS, relativeTime } from '@shared/defaults';
import { BUILTIN_ENGINES } from '@shared/omnibox';
import { JESTA_ENGINE_ID, REGIONS, SAFE_LABELS } from '@shared/jesta-search';
import { SHORTCUTS, accelFromInput, normaliseAccel } from '@shared/shortcuts';
import type { IndexProgress, SearchEngine, Settings as S, Surface, UpdateStatus } from '@shared/types';
import './settings.css';

const SECTIONS: { id: string; label: string; icon: string }[] = [
  { id: 'appearance', label: 'Appearance', icon: 'palette' },
  { id: 'browser', label: 'Browser', icon: 'globe' },
  { id: 'search', label: 'Search', icon: 'search' },
  { id: 'library', label: 'Library', icon: 'library' },
  { id: 'games', label: 'Games', icon: 'gamepad-2' },
  { id: 'movies', label: 'Movies', icon: 'clapperboard' },
  { id: 'media', label: 'Media', icon: 'music' },
  { id: 'workspaces', label: 'Workspaces', icon: 'layers' },
  { id: 'downloads', label: 'Downloads', icon: 'download' },
  { id: 'shortcuts', label: 'Keyboard shortcuts', icon: 'keyboard' },
  { id: 'passwords', label: 'Passwords', icon: 'key-round' },
  { id: 'privacy', label: 'Privacy', icon: 'shield' },
  { id: 'performance', label: 'Performance', icon: 'gauge' },
  { id: 'advanced', label: 'Advanced', icon: 'wrench' },
];

function useSetting<K extends keyof S>(key: K): [S[K], (v: S[K]) => void] {
  const value = useApp((s) => s.settings[key]);
  const set = useApp((s) => s.setSetting);
  return [value, (v) => void set(key, v)];
}

function Row({ title, desc, children, stack }: { title: string; desc?: ReactNode; children?: ReactNode; stack?: boolean }) {
  return (
    <div className={`set-row ${stack ? 'is-stack' : ''}`}>
      <div className="set-row-text">
        <div className="set-row-title">{title}</div>
        {desc && <div className="set-row-desc">{desc}</div>}
      </div>
      {children && <div className="set-row-control">{children}</div>}
    </div>
  );
}

function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="set-group">
      {title && <h3 className="set-group-title">{title}</h3>}
      <div className="set-card">{children}</div>
    </section>
  );
}

function BoolRow<K extends keyof S>({ k, title, desc }: { k: K; title: string; desc?: ReactNode }) {
  const [v, set] = useSetting(k);
  return (
    <Row title={title} desc={desc}>
      <Switch checked={!!v} onChange={(x) => set(x as S[K])} label={title} />
    </Row>
  );
}

export default function SettingsView() {
  const section = useApp((s) => s.settingsSection);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
  }, [section]);
  const current = SECTIONS.find((s) => s.id === section) ?? SECTIONS[0];
  return (
    <div className="set">
      <nav className="set-nav" aria-label="Settings sections">
        <h1 className="set-nav-title">Settings</h1>
        {SECTIONS.map((s) => (
          <button key={s.id} className={`set-nav-item ${current.id === s.id ? 'is-active' : ''}`} onClick={() => useApp.getState().openSettings(s.id)}>
            <Icon name={s.icon} size={15} />
            <span>{s.label}</span>
          </button>
        ))}
      </nav>
      <div className="surface-scroll" ref={scroller}>
        <div className="set-page">
          <h2 className="set-title">{current.label}</h2>
          {current.id === 'appearance' && <Appearance />}
          {current.id === 'browser' && <Browser />}
          {current.id === 'search' && <SearchSection />}
          {current.id === 'library' && <LibrarySection />}
          {current.id === 'games' && <GamesSection />}
          {current.id === 'movies' && <MoviesSection />}
          {current.id === 'media' && <MediaSection />}
          {current.id === 'workspaces' && <WorkspacesSection />}
          {current.id === 'downloads' && <DownloadsSection />}
          {current.id === 'shortcuts' && <Shortcuts />}
          {current.id === 'passwords' && <Passwords />}
          {current.id === 'privacy' && <Privacy />}
          {current.id === 'performance' && <Performance />}
          {current.id === 'advanced' && <Advanced />}
        </div>
      </div>
    </div>
  );
}

// ── Appearance ────────────────────────────────────────────────────────────
const SURFACE_LABELS: Record<Surface, { label: string; icon: string }> = {
  home: { label: 'Home', icon: 'house' }, browser: { label: 'Browser', icon: 'globe' }, library: { label: 'Library', icon: 'library' }, games: { label: 'Games', icon: 'gamepad-2' }, movies: { label: 'Movies', icon: 'clapperboard' },
  media: { label: 'Media', icon: 'music' }, workspaces: { label: 'Workspaces', icon: 'layers' }, downloads: { label: 'Downloads', icon: 'download' }, history: { label: 'History', icon: 'history' },
  bookmarks: { label: 'Bookmarks', icon: 'bookmark' }, settings: { label: 'Settings', icon: 'settings' },
};
const ALL_ITEMS: Surface[] = ['home', 'browser', 'library', 'games', 'movies', 'media', 'workspaces', 'downloads', 'history', 'bookmarks'];

function Appearance() {
  const [theme, setTheme] = useSetting('appearance.theme');
  const [accent, setAccent] = useSetting('appearance.accent');
  const [sidebar, setSidebar] = useSetting('appearance.sidebar');
  const [density, setDensity] = useSetting('appearance.density');
  const [items, setItems] = useSetting('sidebar.items');
  const [sections, setSections] = useSetting('home.sections');
  const settings = useApp((s) => s.settings);
  const move = (i: number, d: -1 | 1) => {
    const n = [...items];
    const j = i + d;
    if (j < 0 || j >= n.length) return;
    [n[i], n[j]] = [n[j], n[i]];
    setItems(n);
  };
  const hidden = ALL_ITEMS.filter((x) => !items.includes(x));
  return (
    <>
      <Group>
        <Row title="Theme" desc="System follows your Windows light or dark mode.">
          <Segmented value={theme} onChange={setTheme} options={[{ value: 'dark', label: 'Dark', icon: 'moon' }, { value: 'light', label: 'Light', icon: 'sun' }, { value: 'system', label: 'System', icon: 'monitor' }]} />
        </Row>
        <Row title="Accent colour" desc="Used sparingly for focus, selection and primary actions.">
          <div className="set-accents">
            {ACCENTS.map((a) => (
              <button key={a.id} className={`set-accent ${accent === a.id ? 'is-on' : ''}`} style={{ background: accentHex({ ...settings, 'appearance.accent': a.id }) }} onClick={() => setAccent(a.id)} aria-label={a.name} data-tip={a.name} />
            ))}
          </div>
        </Row>
        <Row title="Density" desc="Compact tightens spacing throughout the interface.">
          <Segmented value={density} onChange={setDensity} options={[{ value: 'comfortable', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }]} />
        </Row>
        <BoolRow k="appearance.reduceMotion" title="Reduce motion" desc="Turns off non-essential animation. Windows’ own setting is always respected." />
      </Group>
      <Group title="Sidebar">
        <Row title="Sidebar style">
          <Segmented value={sidebar} onChange={setSidebar} options={[{ value: 'expanded', label: 'Expanded' }, { value: 'compact', label: 'Compact' }]} />
        </Row>
        <Row title="Sidebar items" desc="Choose and order the destinations shown in the sidebar. Settings is always available." stack>
          <div className="set-list">
            {items.map((s, i) => (
              <div key={s} className="set-list-row">
                <Icon name={SURFACE_LABELS[s].icon} size={15} />
                <span>{SURFACE_LABELS[s].label}</span>
                <IconButton icon="chevron-up" label="Move up" size="xs" disabled={i === 0} onClick={() => move(i, -1)} />
                <IconButton icon="chevron-down" label="Move down" size="xs" disabled={i === items.length - 1} onClick={() => move(i, 1)} />
                <IconButton icon="eye-off" label="Hide" size="xs" disabled={items.length <= 1} onClick={() => setItems(items.filter((x) => x !== s))} />
              </div>
            ))}
            {hidden.map((s) => (
              <div key={s} className="set-list-row is-off">
                <Icon name={SURFACE_LABELS[s].icon} size={15} />
                <span>{SURFACE_LABELS[s].label}</span>
                <Button size="sm" variant="ghost" icon="eye" onClick={() => setItems([...items, s])}>Show</Button>
              </div>
            ))}
          </div>
        </Row>
      </Group>
      <Group title="Home">
        <BoolRow k="home.greeting" title="Show greeting" />
        {(['pinned', 'continue', 'workspaces', 'games'] as const).map((k) => (
          <Row key={k} title={{ pinned: 'Pinned', continue: 'Continue where you left off', workspaces: 'Workspaces', games: 'Recent games' }[k]}>
            <Switch checked={sections[k]} onChange={(v) => setSections({ ...sections, [k]: v })} label={k} />
          </Row>
        ))}
      </Group>
    </>
  );
}

// ── Browser ───────────────────────────────────────────────────────────────
function Browser() {
  const [startup, setStartup] = useSetting('browser.startup');
  const [homepage, setHomepage] = useSetting('browser.homepage');
  const [hp, setHp] = useState(homepage === 'jesta://home' ? '' : homepage);
  return (
    <>
      <Group>
        <Row title="On startup">
          <Select value={startup} onChange={setStartup} width={240} options={[{ value: 'restore', label: 'Restore previous tabs' }, { value: 'home', label: 'Open Home' }, { value: 'homepage', label: 'Restore tabs and open homepage' }]} />
        </Row>
        <Row title="Homepage" desc="Used by the Home button and new windows. Leave empty to use JESTA Home." stack>
          <div className="set-inline">
            <TextField value={hp} onChange={(e) => setHp(e.target.value)} placeholder="JESTA Home" style={{ flex: 1 }} />
            <Button disabled={(hp.trim() || 'jesta://home') === homepage} onClick={() => {
              const v = hp.trim();
              setHomepage(!v ? 'jesta://home' : /^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`);
            }}>Save</Button>
          </div>
        </Row>
      </Group>
      <Group title="Import from another browser">
        <Row title="Bookmarks and history" desc="Copies them from Chrome, Edge, Brave, Vivaldi, Opera or Firefox on this PC. Running it again only adds what’s new." stack>
          <ImportPanel />
        </Row>
      </Group>
      <EnginesGroup />
      <JestaSearchGroup />
      <Group title="Browsing">
        <BoolRow k="browser.searchSuggestions" title="Show search suggestions" desc="Suggests searches as you type in the address bar. What you type is sent to DuckDuckGo to get them. Never in private windows." />
        <BoolRow k="browser.httpsOnly" title="HTTPS-only mode" desc="Always tries a secure connection first. If a site has none, JESTA asks before loading the insecure version. Your own computer and local network are left alone." />
        <ZoomRow />
        <AutoplayRow />
        <DrmRow />
        <BoolRow k="browser.spellcheck" title="Check spelling as you type" desc="New tabs use this; open tabs pick it up when reloaded." />
      </Group>
      <Group title="Tabs and windows">
        <BoolRow k="browser.blockPopups" title="Block pop-ups" desc="Blocks windows that sites open without you clicking. Links you click always open." />
        <BoolRow k="browser.confirmCloseMultiple" title="Confirm before closing a window with several tabs" />
      </Group>
    </>
  );
}

const ZOOMS = [0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];

function ZoomRow() {
  const [z, setZ] = useSetting('browser.defaultZoom');
  return (
    <Row title="Default page zoom" desc="Sites where you’ve chosen a zoom level keep it.">
      <Select value={String(z)} onChange={(v) => setZ(Number(v))} width={120} options={ZOOMS.map((x) => ({ value: String(x), label: `${Math.round(x * 100)}%` }))} />
    </Row>
  );
}

function AutoplayRow() {
  const [a, setA] = useSetting('browser.autoplay');
  return (
    <Row title="Autoplay" desc="Applies to tabs opened after you change it.">
      <Select value={a} onChange={setA} width={240} options={[{ value: 'allow', label: 'Allow sites to play sound' }, { value: 'block', label: 'Wait until I interact with the page' }]} />
    </Row>
  );
}

function JestaSearchGroup() {
  const [engineId, setEngine] = useSetting('browser.searchEngine');
  const [safe, setSafe] = useSetting('search.web.safe');
  const [region, setRegion] = useSetting('search.web.region');
  const on = engineId === JESTA_ENGINE_ID;
  return (
    <Group title="JESTA Search">
      {!on && (
        <Row title="JESTA Search isn’t your default" desc="These settings apply when JESTA Search is your default search engine.">
          <Button onClick={() => setEngine(JESTA_ENGINE_ID)}>Use JESTA Search</Button>
        </Row>
      )}
      <Row title="SafeSearch" desc="Filters adult content from web, image and video results. Strict filters the most.">
        <Segmented value={safe} onChange={setSafe} options={(Object.keys(SAFE_LABELS) as (keyof typeof SAFE_LABELS)[]).map((k) => ({ value: k, label: SAFE_LABELS[k] }))} />
      </Row>
      <Row title="Region" desc="Favours results and news from this country, in its language.">
        <Select value={region} onChange={setRegion} width={200} options={REGIONS.map((x) => ({ value: x.code, label: x.label }))} />
      </Row>
      <BoolRow k="search.web.matchTheme" title="Match JESTA’s look" desc="Results use JESTA’s colours, font, rounded cards and scrollbars, following your theme and accent colour." />
      <BoolRow k="search.web.localMatches" title="Show matches from this PC" desc="The JESTA Search bar lists apps, games, files and bookmarks that match your search. This happens on your computer; nothing is sent anywhere." />
      <BoolRow k="search.web.instantAnswers" title="Instant answers" desc="Shows quick answers such as definitions, calculations and Wikipedia summaries above results." />
      <BoolRow k="search.web.infinite" title="Load more results as you scroll" />
      <BoolRow k="search.web.favicons" title="Show site icons" />
      <BoolRow k="search.web.fullUrls" title="Show full addresses" />
      <BoolRow k="search.web.autoloadImages" title="Load images automatically" />
      <BoolRow k="search.web.newTab" title="Open results in a new tab" />
      <Row title="Where results come from" desc="JESTA Search shows DuckDuckGo’s results. DuckDuckGo says it doesn’t save your searches or build a profile of you. JESTA keeps DuckDuckGo’s name and ads on the page, as DuckDuckGo asks of apps, and adds only a tag (t=jesta) saying the search came from JESTA." />
    </Group>
  );
}

function EnginesGroup() {
  const [engineId, setEngine] = useSetting('browser.searchEngine');
  const [custom, setCustom] = useSetting('browser.customEngines');
  const [draft, setDraft] = useState({ name: '', keyword: '', url: '' });
  const all = [...BUILTIN_ENGINES, ...custom];
  const valid = draft.name.trim() && /^https?:\/\/.+%s/.test(draft.url.trim()) && !all.some((e) => e.keyword && e.keyword === draft.keyword.trim());
  const add = () => {
    const e: SearchEngine = { id: `custom-${Date.now().toString(36)}`, name: draft.name.trim(), url: draft.url.trim(), keyword: draft.keyword.trim() || undefined };
    setCustom([...custom, e]);
    setDraft({ name: '', keyword: '', url: '' });
  };
  return (
    <Group title="Search engine">
      <Row title="Default search engine" desc="Used by the address bar and for web results in the command palette.">
        <Select value={all.some((e) => e.id === engineId) ? engineId : 'jesta'} onChange={setEngine} width={200} options={all.map((e) => ({ value: e.id, label: e.name }))} />
      </Row>
      <Row title="Keyword shortcuts" desc={<>Type a keyword then a space in the address bar to search that engine directly, e.g. <Kbd keys="w" /> then your query for Wikipedia.</>} stack>
        <div className="set-engines">
          {all.map((e) => (
            <div key={e.id} className="set-engine">
              <span className="set-engine-name">{e.name}</span>
              <span className="set-engine-kw">{e.keyword ?? '—'}</span>
              <span className="set-engine-url ellipsis">{e.url}</span>
              {custom.some((c) => c.id === e.id) ? <IconButton icon="trash-2" size="xs" label={`Remove ${e.name}`} onClick={() => {
                setCustom(custom.filter((c) => c.id !== e.id));
                if (engineId === e.id) setEngine('jesta');
              }} /> : <span />}
            </div>
          ))}
        </div>
      </Row>
      <Row title="Add a search engine" desc="Use %s where the search terms go." stack>
        <div className="set-inline">
          <TextField placeholder="Name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} style={{ width: 140 }} />
          <TextField placeholder="Keyword" value={draft.keyword} onChange={(e) => setDraft({ ...draft, keyword: e.target.value.replace(/\s/g, '') })} style={{ width: 100 }} />
          <TextField placeholder="https://example.com/search?q=%s" value={draft.url} onChange={(e) => setDraft({ ...draft, url: e.target.value })} style={{ flex: 1 }} />
          <Button disabled={!valid} onClick={add}>Add</Button>
        </div>
      </Row>
    </Group>
  );
}

// ── Search ────────────────────────────────────────────────────────────────
function SmartSearchGroup() {
  const { data: st, reload } = useLive(() => invoke('smart:status'), ['smart:changed', 'settings:changed', 'history:changed']);
  const [smart] = useSetting('search.smart');
  const mb = (n: number) => `${Math.round(n / 1_000_000)} MB`;
  const status = !st ? '' : st.state === 'downloading' ? `Downloading the model… ${Math.round(st.progress * 100)}%` : st.state === 'error' ? `Couldn’t turn on: ${st.error}` : st.state === 'ready' ? `On. ${st.embedded.toLocaleString()} of ${st.pages.toLocaleString()} pages understood${st.embedded < st.pages ? ' (catching up in the background)' : ''}.` : '';
  return (
    <Group title="Pages you’ve read">
      <BoolRow k="search.rememberPages" title="Remember what pages say" desc="Search finds pages by the words on them, not just their titles. Kept on this PC only and deleted with your history. Never for private windows or pages with a password box." />
      <Row title="Smart search (on-device AI)" desc={<>Finds pages by meaning, so “that article about a collapsed star I read last week” finds the black-hole page. Runs a small language model (all-MiniLM-L6-v2, {mb(23_200_000)}) entirely on this PC: it’s downloaded once from Hugging Face, checked, and nothing you read is ever sent anywhere.{status && <><br />{status}</>}</>}>
        <Switch checked={smart} label="Smart search" onChange={(v) => invoke('settings:set', { key: 'search.smart', value: v }).then(reload)} />
      </Row>
      <Row title="Forget remembered pages" desc={st ? `${st.pages.toLocaleString()} page${st.pages === 1 ? '' : 's'} remembered.` : ''}>
        <Button icon="trash-2" variant="ghost" disabled={!st?.pages} onClick={() => invoke('smart:forget').then(reload)}>Forget</Button>
      </Row>
    </Group>
  );
}

function SearchSection() {
  const [global, setGlobal] = useSetting('search.globalShortcut');
  const overrides = useApp((s) => s.settings['shortcuts.overrides']);
  const palette = overrides['palette.open'] ?? SHORTCUTS.find((s) => s.id === 'palette.open')!.default;
  return (
    <>
      <Group>
        <Row title="Command palette" desc="Search apps, games, files, tabs, bookmarks, history, music, settings and commands from anywhere in JESTA.">
          <Kbd keys={palette} />
          <Button size="sm" variant="ghost" onClick={() => useApp.getState().openSettings('shortcuts')}>Change</Button>
        </Row>
        <Row title="System-wide shortcut" desc="Brings JESTA forward with the palette open, even when another app is focused.">
          <ShortcutRecorder value={global} onChange={setGlobal} allowClear />
        </Row>
      </Group>
      <SmartSearchGroup />
      <Group title="Sources">
        <BoolRow k="search.includeFiles" title="Include indexed files" desc="Files and folders from the folders you index in Library." />
        <BoolRow k="search.includeHistory" title="Include browsing history" />
        <BoolRow k="search.rememberQueries" title="Remember searches" desc="Recent searches appear when the palette opens and improve ranking. Stored only on this computer." />
      </Group>
    </>
  );
}

// ── Library ───────────────────────────────────────────────────────────────
function useProgress(): IndexProgress {
  const [p, setP] = useState<IndexProgress>({ rootId: null, phase: 'idle', scanned: 0, added: 0, currentPath: '' });
  useEffect(() => {
    invoke('library:progress').then(setP).catch(() => undefined);
    return window.jesta.on('library:progress', setP);
  }, []);
  return p;
}

function RootsEditor({ kind }: { kind: 'files' | 'media' }) {
  const { data: roots = [] } = useLive(() => invoke('library:roots'), ['library:changed', 'library:progress', 'media:changed']);
  const list = roots.filter((r) => r.kind === kind);
  const add = async () => {
    const p = await invoke('dialog:pickFolder', { title: kind === 'media' ? 'Choose a music folder' : 'Choose a folder to index' });
    if (p) await invoke('library:addRoot', { path: p, kind }).catch((e) => useApp.getState().toast({ kind: 'error', title: 'Couldn’t add folder', body: (e as Error).message }));
  };
  return (
    <div className="set-roots">
      {list.map((r) => (
        <div key={r.id} className={`set-root ${r.enabled ? '' : 'is-off'}`}>
          <Icon name={r.exists ? 'folder' : 'triangle-alert'} size={16} />
          <div className="set-root-text">
            <span className="ellipsis">{r.path}</span>
            <span className="tnum">
              {!r.exists ? 'Folder not found' : `${r.itemCount.toLocaleString()} ${kind === 'media' ? 'tracks' : 'items'} · ${r.lastScanAt ? `scanned ${relativeTime(r.lastScanAt)}` : 'not scanned yet'}`}
            </span>
          </div>
          <Switch checked={r.enabled} onChange={(v) => invoke('library:setRootEnabled', { rootId: r.id, enabled: v })} label={`Index ${r.path}`} />
          <IconButton icon="refresh-cw" size="sm" label="Rescan now" disabled={!r.enabled} onClick={() => invoke('library:rescan', { rootId: r.id })} />
          <IconButton icon="trash-2" size="sm" label="Stop indexing this folder" onClick={async () => {
            if (await useApp.getState().confirm({ title: 'Stop indexing this folder?', body: `${r.path}\n\nIts entries are removed from JESTA. Your files are not touched.`, confirmLabel: 'Remove folder', danger: true })) invoke('library:removeRoot', { rootId: r.id });
          }} />
        </div>
      ))}
      {!list.length && <p className="set-empty">No folders yet. JESTA never scans your drives without you choosing a folder.</p>}
      <div><Button icon="folder-plus" onClick={add}>Add folder…</Button></div>
    </div>
  );
}

function LibrarySection() {
  const progress = useProgress();
  const [patterns, setPatterns] = useSetting('library.excludePatterns');
  const [draft, setDraft] = useState(patterns.join('\n'));
  useEffect(() => setDraft(patterns.join('\n')), [patterns]);
  const parsed = draft.split('\n').map((x) => x.trim()).filter(Boolean);
  const changed = parsed.join('\n') !== patterns.join('\n');
  const [refreshing, setRefreshing] = useState(false);
  return (
    <>
      {progress.phase !== 'idle' && <div style={{ marginBottom: 16 }}><ScanBanner progress={progress} /></div>}
      <Group title="Indexed folders">
        <Row title="Folders" desc="Files and folders inside these locations become searchable. Changes are picked up automatically while JESTA runs." stack>
          <RootsEditor kind="files" />
        </Row>
        <Row title="Rescan everything" desc="Checks every folder for changes. Unchanged files are skipped quickly.">
          <Button icon="refresh-cw" onClick={() => invoke('library:rescan', {})}>Rescan</Button>
        </Row>
      </Group>
      <Group title="Exclusions">
        <Row title="Skip files and folders matching" desc="One pattern per line. Folder names like node_modules, or wildcards like *.tmp." stack>
          <textarea className="set-textarea" rows={6} value={draft} onChange={(e) => setDraft(e.target.value)} spellCheck={false} />
          <div className="set-inline">
            <Button disabled={!changed} onClick={() => setPatterns(parsed)}>Save exclusions</Button>
            <Button variant="ghost" onClick={() => setPatterns(DEFAULT_SETTINGS['library.excludePatterns'])}>Restore defaults</Button>
          </div>
        </Row>
      </Group>
      <Group title="Applications">
        <Row title="Installed applications" desc="Found from the Start Menu and installed Microsoft Store apps.">
          <Button icon="refresh-cw" loading={refreshing} onClick={async () => {
            setRefreshing(true);
            try {
              const n = await invoke('apps:refresh');
              useApp.getState().toast({ kind: 'success', title: `Found ${n} applications` });
            } finally {
              setRefreshing(false);
            }
          }}>Scan again</Button>
        </Row>
        <BoolRow k="library.showHidden" title="Show items removed from the library" desc="Items you removed stay hidden from Library and search unless this is on." />
      </Group>
    </>
  );
}

// ── Games ─────────────────────────────────────────────────────────────────
function MoviesSection() {
  const { data: catalog } = useLive(() => invoke('movies:catalog'), []);
  const { data: state } = useLive(() => invoke('movies:state'), ['movies:changed']);
  const watched = Object.keys(state?.progress ?? {}).length;
  return (
    <>
      <Group title="Watching">
        <BoolRow k="movies.continueWatching" title="Remember where I stopped" desc="Shows Continue watching and resumes films where you left off. Kept on this PC; private windows never record anything." />
        <Row title="Watch history" desc={watched ? `${watched} film${watched === 1 ? '' : 's'} started or watched.` : 'Nothing watched yet.'}>
          <Button disabled={!watched} icon="trash-2" onClick={() => invoke('movies:forget', {})}>Clear</Button>
        </Row>
      </Group>
      <Group title="Where the films come from">
        <Row
          stack
          title={catalog ? `${catalog.films.length.toLocaleString()} free films` : 'Film catalog'}
          desc={
            <>
              Every film is legally free to watch: Wikidata records it as public domain in the United States, or it was released {catalog?.cutoffYear ?? 1930} or earlier. Video streams from the Internet Archive, a non-profit library. Summaries and posters come from Wikipedia. No account, no ads, and nothing about you is sent beyond the normal requests for the video.
              {catalog?.generated && ` Catalog checked ${new Date(catalog.generated).toLocaleDateString()}; it is updated with JESTA.`}
            </>
          }
        />
      </Group>
    </>
  );
}

function GamesSection() {
  const { data: steam, reload } = useLive(() => invoke('games:steamStatus'), ['library:changed']);
  const [enabled] = useSetting('games.steamEnabled');
  return (
    <>
      <Group title="Other launchers">
        <BoolRow k="games.epicEnabled" title="Find Epic Games games" desc="Reads the Epic Games launcher’s install records and artwork cache. JESTA never signs in to Epic." />
        <BoolRow k="games.gogEnabled" title="Find GOG games" desc="Reads the install records GOG Galaxy leaves in Windows." />
        <BoolRow k="games.xboxEnabled" title="Find Xbox app and Microsoft Store games" desc="Lists games in XboxGames folders, plus Minecraft and Roblox from the Microsoft Store. JESTA never signs in to Xbox or Microsoft." />
        <BoolRow k="games.trackPlaytime" title="Track play time" desc="Notices when a game in your library is running, even if you started it from Steam or a shortcut, and records how long you played. Checks the list of running programs every 30 seconds; kept on this PC." />
      </Group>
      <Group title="Steam">
        <BoolRow k="games.steamEnabled" title="Find Steam games" desc="Reads Steam’s local library files to list installed games. JESTA never signs in to Steam." />
        {enabled && (
          <Row title="Status" desc={!steam ? 'Checking…' : steam.installed ? `Steam found at ${steam.path}` : 'Steam isn’t installed on this computer, or its folder couldn’t be found.'}>
            <Button icon="refresh-cw" onClick={() => invoke('games:refresh').then(reload)}>Refresh</Button>
          </Row>
        )}
        {enabled && steam?.installed && (
          <Row title="Libraries" desc={`${steam.gameCount} installed game${steam.gameCount === 1 ? '' : 's'}`} stack>
            <div className="set-roots">
              {steam.libraries.map((l) => (
                <div key={l} className="set-root"><Icon name="hard-drive" size={16} /><div className="set-root-text"><span className="ellipsis">{l}</span></div></div>
              ))}
            </div>
          </Row>
        )}
        {steam?.error && <Row title="Last error" desc={steam.error} />}
      </Group>
      <Group title="Other games">
        <Row title="Add games manually" desc="Any executable or shortcut can be added from the Games view, with launch arguments and custom artwork.">
          <Button onClick={() => useApp.getState().setSurface('games')}>Open Games</Button>
        </Row>
      </Group>
    </>
  );
}

// ── Media ─────────────────────────────────────────────────────────────────
function MediaSection() {
  return (
    <>
      <Group title="Music folders">
        <Row title="Folders" desc="JESTA reads tags and embedded artwork from audio files in these folders." stack>
          <RootsEditor kind="media" />
        </Row>
      </Group>
      <Group title="Playback">
        <BoolRow k="media.resume" title="Restore the queue on startup" desc="Remembers what you were listening to and where you stopped. Playback never starts on its own." />
      </Group>
    </>
  );
}

// ── Workspaces ────────────────────────────────────────────────────────────
function WorkspacesSection() {
  const workspaces = useApp((s) => s.workspaces);
  const activeId = useApp((s) => s.tabs.workspaceId);
  return (
    <Group>
      <Row title="Your workspaces" desc="Workspaces keep separate tabs and pins. Switch with Ctrl+Alt+1–9, or from the sidebar." stack>
        <div className="set-roots">
          {workspaces.map((w) => (
            <div key={w.id} className="set-root">
              <span className="set-ws-dot" style={{ background: w.color }} />
              <Icon name={w.icon} size={15} />
              <div className="set-root-text">
                <span>{w.name}{w.id === activeId ? ' · current' : ''}</span>
                <span className="tnum">{w.tabCount} tab{w.tabCount === 1 ? '' : 's'}</span>
              </div>
            </div>
          ))}
        </div>
      </Row>
      <Row title="Manage workspaces" desc="Rename, recolour, reorder, duplicate or delete.">
        <Button onClick={() => useApp.getState().setSurface('workspaces')}>Open Workspaces</Button>
      </Row>
    </Group>
  );
}

// ── Downloads ─────────────────────────────────────────────────────────────
function DownloadsSection() {
  const [dir, setDir] = useSetting('downloads.directory');
  const { data: info } = useLive(() => invoke('app:info'), []);
  return (
    <Group>
      <Row title="Save files to" desc={dir || `${info?.defaultDownloads ?? 'Downloads'} (default)`}>
        <Button icon="folder-open" onClick={async () => {
          const p = await invoke('dialog:pickFolder', { title: 'Choose where downloads are saved' });
          if (p) setDir(p);
        }}>Change…</Button>
        {dir && <Button variant="ghost" onClick={() => setDir('')}>Use default</Button>}
      </Row>
      <BoolRow k="downloads.askWhere" title="Ask where to save each file" />
      <BoolRow k="downloads.notifyStart" title="Show a notice when a download starts" desc="A notice always appears when a download finishes." />
      <Row title="Downloads folder" desc="Open the folder where files are saved.">
        <Button icon="folder-open" onClick={() => invoke('downloads:openFolder')}>Open folder</Button>
      </Row>
    </Group>
  );
}

// ── Shortcuts ─────────────────────────────────────────────────────────────
export function ShortcutRecorder({ value, onChange, allowClear, conflict }: { value: string; onChange: (v: string) => void; allowClear?: boolean; conflict?: string | null }) {
  const [rec, setRec] = useState(false);
  useEffect(() => {
    if (!rec) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === 'Escape') return setRec(false);
      const accel = accelFromInput({ key: e.key, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, meta: e.metaKey });
      if (!accel) return;
      const hasMod = /^(Ctrl|Alt|Shift)\+/.test(accel) || /^F\d{1,2}$/.test(accel);
      if (!hasMod) return;
      onChange(normaliseAccel(accel));
      setRec(false);
    };
    const onBlur = () => setRec(false);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [rec, onChange]);
  return (
    <div className="set-recorder">
      <button className={`set-rec ${rec ? 'is-rec' : ''} ${conflict ? 'is-conflict' : ''}`} onClick={() => setRec(!rec)} data-tip={conflict ? `Also used by: ${conflict}` : 'Click, then press the new keys'}>
        {rec ? <span className="set-rec-hint">Press keys… (Esc to cancel)</span> : value ? <Kbd keys={value} /> : <span className="set-rec-hint">Not set</span>}
      </button>
      {allowClear && value && !rec && <IconButton icon="x" size="xs" label="Clear shortcut" onClick={() => onChange('')} />}
    </div>
  );
}

function Shortcuts() {
  const [overrides, setOverrides] = useSetting('shortcuts.overrides');
  const [filter, setFilter] = useState('');
  const effective = useMemo(() => new Map(SHORTCUTS.map((s) => [s.id, overrides[s.id] ?? s.default])), [overrides]);
  const conflicts = useMemo(() => {
    const by = new Map<string, string[]>();
    for (const s of SHORTCUTS) {
      const a = effective.get(s.id);
      if (!a) continue;
      const k = normaliseAccel(a);
      by.set(k, [...(by.get(k) ?? []), s.id]);
    }
    return by;
  }, [effective]);
  const groups = ['JESTA', 'Browser', 'Navigation', 'Workspaces', 'Media'] as const;
  const q = filter.trim().toLowerCase();
  const customised = Object.keys(overrides).length;
  return (
    <>
      <div className="set-inline" style={{ marginBottom: 16 }}>
        <TextField icon="search" placeholder="Filter shortcuts" value={filter} onChange={(e) => setFilter(e.target.value)} style={{ flex: 1, maxWidth: 320 }} />
        <div style={{ flex: 1 }} />
        <Button variant="ghost" disabled={!customised} onClick={() => setOverrides({})}>Reset all{customised ? ` (${customised})` : ''}</Button>
      </div>
      {groups.map((g) => {
        const list = SHORTCUTS.filter((s) => s.group === g && (!q || s.label.toLowerCase().includes(q) || (effective.get(s.id) ?? '').toLowerCase().includes(q)));
        if (!list.length) return null;
        return (
          <Group key={g} title={g}>
            {list.map((s) => {
              const accel = effective.get(s.id) ?? '';
              const others = accel ? (conflicts.get(normaliseAccel(accel)) ?? []).filter((x) => x !== s.id) : [];
              const conflictLabel = others.length ? others.map((o) => SHORTCUTS.find((x) => x.id === o)?.label).join(', ') : null;
              return (
                <Row key={s.id} title={s.label} desc={conflictLabel ? <span className="set-warn">Conflicts with {conflictLabel}</span> : overrides[s.id] !== undefined ? `Default: ${s.default}` : undefined}>
                  <ShortcutRecorder value={accel} conflict={conflictLabel} allowClear onChange={(v) => {
                    const next = { ...overrides };
                    if (v === s.default) delete next[s.id];
                    else next[s.id] = v;
                    setOverrides(next);
                  }} />
                  {overrides[s.id] !== undefined && <IconButton icon="rotate-ccw" size="xs" label="Restore default" onClick={() => {
                    const next = { ...overrides };
                    delete next[s.id];
                    setOverrides(next);
                  }} />}
                </Row>
              );
            })}
          </Group>
        );
      })}
    </>
  );
}

function DrmRow() {
  const { data: st } = useLive(() => invoke('drm:status'), ['drm:changed', 'settings:changed']);
  const [on] = useSetting('browser.protectedContent');
  const desc = !st ? '' : !st.supported ? 'This build of JESTA has no Widevine support.' : !on ? 'Netflix, Spotify, Disney+ and other DRM-protected sites won’t play.' : st.state === 'ready' ? `Lets Netflix, Spotify, Disney+ and others play. Widevine ${st.version ?? ''} is installed.` : st.state === 'installing' ? 'Downloading Google’s Widevine module (first run only)…' : st.state === 'error' ? `Widevine couldn’t be installed: ${st.error}` : '';
  return <BoolRow k="browser.protectedContent" title="Play protected content" desc={desc} />;
}

// ── Privacy ───────────────────────────────────────────────────────────────
function AdblockGroup() {
  const { data: status, reload } = useLive(() => invoke('adblock:status'), ['settings:changed']);
  const [allow, setAllow] = useSetting('privacy.adblockAllowlist');
  const [busy, setBusy] = useState(false);
  return (
    <Group title="Ads and trackers">
      <BoolRow k="privacy.blockAds" title="Block ads and trackers" desc="Uses the same open filter lists as uBlock Origin and Ghostery (EasyList, EasyPrivacy and others). Pages load faster and fewer companies follow you around the web." />
      <Row title="Filter lists" desc={!status ? 'Checking…' : !status.ready ? 'Downloading the filter lists…' : `Updated ${status.listsUpdated ? relativeTime(status.listsUpdated) : 'never'} · ${status.totalBlocked.toLocaleString()} blocked since JESTA started`}>
        <Button icon="refresh-cw" loading={busy} onClick={async () => {
          setBusy(true);
          try {
            await invoke('adblock:refresh');
            reload();
          } catch (e) {
            useApp.getState().toast({ kind: 'error', title: 'Couldn’t update filter lists', body: (e as Error).message });
          } finally {
            setBusy(false);
          }
        }}>Update now</Button>
      </Row>
      <Row title="Sites where ads are allowed" desc="Turn blocking off for a site from the shield button in the address bar." stack>
        {allow.length ? (
          <div className="set-roots">
            {allow.map((site) => (
              <div key={site} className="set-root">
                <Icon name="globe" size={16} />
                <div className="set-root-text"><span className="ellipsis">{site}</span></div>
                <IconButton icon="x" size="sm" label={`Block ads on ${site} again`} onClick={() => setAllow(allow.filter((x) => x !== site))} />
              </div>
            ))}
          </div>
        ) : <p className="set-empty">None. Ads and trackers are blocked everywhere.</p>}
      </Row>
    </Group>
  );
}

function Passwords() {
  const { data: status } = useLive(() => invoke('passwords:status'), ['passwords:changed']);
  const { data: logins = [] } = useLive(() => invoke('passwords:list'), ['passwords:changed']);
  const { data: never = [] } = useLive(() => invoke('passwords:never'), ['passwords:changed']);
  const [q, setQ] = useState('');
  const [shown, setShown] = useState<Record<string, string>>({});
  const toast = useApp((s) => s.toast);
  const host = (o: string) => o.replace(/^https?:\/\//, '');
  const list = logins.filter((l) => !q || `${l.origin} ${l.username}`.toLowerCase().includes(q.toLowerCase()));
  const copy = async (id: string) => {
    const p = await invoke('passwords:reveal', { id });
    await navigator.clipboard.writeText(p);
    toast({ kind: 'success', title: 'Password copied' });
  };
  return (
    <>
      <Group title="Saving and filling">
        <BoolRow k="passwords.offerSave" title="Offer to save passwords" desc="After you sign in, JESTA asks whether to keep the password. On sign-up forms it can suggest a strong one. Never in private windows." />
        <BoolRow k="passwords.autofill" title="Fill in saved passwords" desc="Click a sign-in field to pick a saved account. Passwords are only given to the exact site they were saved on." />
        {status && !status.available && <p className="set-empty">Windows encryption isn’t available on this account, so JESTA won’t store passwords.</p>}
      </Group>
      <Group title={`Saved passwords${logins.length ? ` (${logins.length})` : ''}`}>
        <Row title="Import from another browser" desc="Chrome and Edge lock their saved passwords to themselves, so export them first: in Chrome open chrome://password-manager/settings (Edge: edge://wallet/passwords) and choose Export passwords. Then pick that CSV here, and delete the CSV afterwards — it isn’t encrypted.">
          <Button icon="upload" onClick={async () => {
            try {
              const r = await invoke('passwords:importCsv');
              if (r) toast({ kind: 'success', title: `Imported ${r.added} password${r.added === 1 ? '' : 's'}`, body: [r.updated && `${r.updated} updated`, r.skipped && `${r.skipped} skipped (already saved, or not an https site)`].filter(Boolean).join(' · ') || undefined });
            } catch (e) {
              toast({ kind: 'error', title: 'Couldn’t import passwords', body: (e as Error).message });
            }
          }}>Import CSV…</Button>
        </Row>
        {logins.length > 6 && <Row title="Search" stack><TextField icon="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search sites and usernames" /></Row>}
        {list.length ? (
          <div className="pw-list">
            {list.map((l) => (
              <div key={l.id} className="pw-row">
                <Icon name="globe" size={16} />
                <div className="pw-text">
                  <strong className="ellipsis">{host(l.origin)}</strong>
                  <span className="ellipsis">{l.username || '(no username)'}</span>
                </div>
                <code className="pw-secret">{shown[l.id] ?? '••••••••••'}</code>
                <IconButton icon={shown[l.id] ? 'eye-off' : 'eye'} size="sm" label={shown[l.id] ? 'Hide password' : 'Show password'} onClick={async () => {
                  if (shown[l.id]) return setShown(({ [l.id]: _, ...rest }) => rest);
                  const p = await invoke('passwords:reveal', { id: l.id });
                  setShown((s) => ({ ...s, [l.id]: p }));
                }} />
                <IconButton icon="copy" size="sm" label="Copy password" onClick={() => copy(l.id)} />
                <IconButton icon="trash-2" size="sm" label={`Delete password for ${host(l.origin)}`} onClick={() => invoke('passwords:remove', { id: l.id })} />
              </div>
            ))}
          </div>
        ) : <p className="set-empty">{logins.length ? 'No matches.' : 'No saved passwords yet.'}</p>}
      </Group>
      {never.length > 0 && (
        <Group title="Never saved on these sites">
          <div className="set-roots">
            {never.map((o) => (
              <div key={o} className="set-root">
                <Icon name="globe" size={16} />
                <div className="set-root-text"><span className="ellipsis">{host(o)}</span></div>
                <IconButton icon="x" size="sm" label={`Offer to save passwords on ${host(o)} again`} onClick={() => invoke('passwords:allowSaving', { origin: o })} />
              </div>
            ))}
          </div>
        </Group>
      )}
    </>
  );
}

function Privacy() {
  const [what, setWhat] = useState({ cache: true, cookies: false, history: false, downloads: false });
  const [busy, setBusy] = useState(false);
  const { data: perms = [], reload } = useLive(() => invoke('permissions:list'), []);
  const byOrigin = useMemo(() => {
    const m = new Map<string, typeof perms>();
    for (const p of perms) m.set(p.origin, [...(m.get(p.origin) ?? []), p]);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [perms]);
  return (
    <>
      <Group>
        <BoolRow k="privacy.saveHistory" title="Save browsing history" desc="Private windows never save history, cookies or downloads." />
      </Group>
      <AdblockGroup />
      <Group title="Tracking">
        <BoolRow k="browser.doNotTrack" title="Send “Do Not Track” and Global Privacy Control" desc="Asks sites not to track you. Sites decide whether to honour it." />
        <BoolRow k="privacy.clearOnExit" title="Clear history, cookies and site data when JESTA closes" />
      </Group>
      <Group title="Clear browsing data">
        <Row title="Choose what to clear" stack>
          <div className="set-checks">
            {([['cache', 'Cached images and files'], ['cookies', 'Cookies and site data (signs you out of most sites)'], ['history', 'Browsing history, search history and closed tabs'], ['downloads', 'Download list (files stay on disk)']] as const).map(([k, l]) => (
              <label key={k} className="set-check">
                <input type="checkbox" checked={what[k]} onChange={(e) => setWhat({ ...what, [k]: e.target.checked })} />
                <span>{l}</span>
              </label>
            ))}
          </div>
          <div>
            <Button variant="danger" loading={busy} disabled={!Object.values(what).some(Boolean)} onClick={async () => {
              if (!(await useApp.getState().confirm({ title: 'Clear browsing data?', body: 'This can’t be undone.', confirmLabel: 'Clear data', danger: true }))) return;
              setBusy(true);
              try {
                await invoke('privacy:clearData', what);
              } finally {
                setBusy(false);
              }
            }}>Clear data</Button>
          </div>
        </Row>
      </Group>
      <Group title="Site permissions">
        {!byOrigin.length ? (
          <Row title="No saved permissions" desc="When you allow or block a site’s request and choose to remember it, it appears here." />
        ) : (
          byOrigin.map(([origin, list]) => (
            <Row key={origin} title={origin} desc={list.map((p) => `${p.permission}: ${p.value === 'allow' ? 'Allowed' : 'Blocked'}`).join(' · ')}>
              <Button size="sm" variant="ghost" onClick={() => invoke('permissions:clear', { origin }).then(reload)}>Reset</Button>
            </Row>
          ))
        )}
      </Group>
    </>
  );
}

// ── Performance ───────────────────────────────────────────────────────────
function Performance() {
  const [mins, setMins] = useSetting('performance.discardAfterMinutes');
  return (
    <Group>
      <Row title="Free memory from inactive tabs" desc="Background tabs are unloaded after this long and reload instantly when you return. Pinned, playing and private tabs are kept.">
        <Select value={String(mins)} onChange={(v) => setMins(Number(v))} width={160} options={[{ value: '0', label: 'Never' }, { value: '15', label: 'After 15 minutes' }, { value: '30', label: 'After 30 minutes' }, { value: '45', label: 'After 45 minutes' }, { value: '60', label: 'After 1 hour' }, { value: '120', label: 'After 2 hours' }, { value: '240', label: 'After 4 hours' }]} />
      </Row>
      <BoolRow k="performance.indexerThrottle" title="Index gently in the background" desc="Paces file indexing to keep your computer responsive. Turn off for faster first scans." />
    </Group>
  );
}

// ── Advanced ──────────────────────────────────────────────────────────────
function updateText(u: UpdateStatus): string {
  switch (u.state) {
    case 'unsupported': return 'Automatic updates work in the installed version of JESTA. This copy isn’t installed, so it can’t update itself.';
    case 'checking': return 'Checking for updates…';
    case 'downloading': return `Downloading JESTA ${u.version ?? ''}${u.percent ? ` · ${u.percent}%` : ''}`;
    case 'ready': return `JESTA ${u.version ?? ''} is ready. Restart to finish updating.`;
    case 'up-to-date': return `You’re up to date${u.lastChecked ? ` · checked ${relativeTime(u.lastChecked)}` : ''}.`;
    case 'error': return u.message ?? 'The update check failed.';
    default: return 'JESTA checks for updates when it starts and every few hours.';
  }
}

function UpdatesGroup() {
  const { data: status, reload } = useLive(() => invoke('updates:status'), ['updates:status']);
  const busy = status?.state === 'checking' || status?.state === 'downloading';
  const unsupported = !status || status.state === 'unsupported';
  return (
    <Group title="Updates">
      <Row title="Software update" desc={status ? updateText(status) : 'Loading…'}>
        {status?.state === 'ready' ? (
          <Button variant="primary" icon="rotate-cw" onClick={() => invoke('updates:install')}>Restart to update</Button>
        ) : (
          <Button icon="refresh-cw" disabled={busy || unsupported} onClick={() => invoke('updates:check').then(reload)}>
            {busy ? 'Checking…' : 'Check now'}
          </Button>
        )}
      </Row>
      <BoolRow k="updates.auto" title="Update automatically" desc="Download new versions in the background and install them when you restart." />
    </Group>
  );
}

function Advanced() {
  const { data: exts = [], reload } = useLive(() => invoke('extensions:list'), []);
  const { data: info } = useLive(() => invoke('app:info'), []);
  return (
    <>
      <Group title="Extensions">
        <Row title="Unpacked extensions" desc="JESTA runs on Electron, which supports a limited subset of Chrome extension APIs (content scripts, some storage and messaging). Many store extensions won’t work." stack>
          {exts.length ? (
            <div className="set-roots">
              {exts.map((e) => (
                <div key={e.id} className="set-root">
                  <Icon name="puzzle" size={16} />
                  <div className="set-root-text">
                    <span>{e.name} {e.version && <span className="tnum">· {e.version}</span>}</span>
                    <span className="ellipsis">{e.enabled ? e.path : 'Failed to load'}</span>
                  </div>
                  <IconButton icon="trash-2" size="sm" label={`Remove ${e.name}`} onClick={() => invoke('extensions:remove', { extensionId: e.id }).then(reload)} />
                </div>
              ))}
            </div>
          ) : <p className="set-empty">No extensions loaded.</p>}
          <div><Button icon="folder-plus" onClick={() => invoke('extensions:load').then(reload)}>Load unpacked…</Button></div>
        </Row>
      </Group>
      <Group title="System">
        <BoolRow k="window.trayEnabled" title="Keep running in the notification area" desc="JESTA stays available from the tray and the system-wide shortcut after you close its windows." />
        <Row title="Welcome tour" desc="Show the first-run setup again.">
          <Button onClick={() => useApp.getState().setSetting('firstRun.completed', false)}>Show again</Button>
        </Row>
        <Row title="Reset all settings" desc="Restores every setting to its default. Your tabs, workspaces, library and bookmarks are kept.">
          <Button variant="danger" onClick={async () => {
            if (await useApp.getState().confirm({ title: 'Reset all settings?', body: 'Every preference returns to its default.', confirmLabel: 'Reset', danger: true })) {
              const s = await invoke('settings:reset', {});
              useApp.setState({ settings: { ...s, 'firstRun.completed': true } });
              await invoke('settings:set', { key: 'firstRun.completed', value: true });
            }
          }}>Reset</Button>
        </Row>
      </Group>
      <UpdatesGroup />
      <Group title="About">
        {info ? (
          <>
            <Row title="JESTA" desc={`Version ${info.version}`} />
            <Row title="Engine" desc={`Electron ${info.electron} · Chromium ${info.chrome} · Node ${info.node}`} />
            <Row title="Profile folder" desc={info.userData}>
              <Button size="sm" variant="ghost" icon="copy" onClick={() => invoke('clipboard:write', { text: info.userData })}>Copy path</Button>
            </Row>
          </>
        ) : <EmptyState compact icon="info" title="Loading…" />}
      </Group>
    </>
  );
}
