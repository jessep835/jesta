import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../stores/app';
import { invoke, on } from '../lib/api';
import { useDebounced } from '../lib/hooks';
import { Button, EmptyState, Favicon, IconButton, Menu, Spinner, TextField, useContextMenu } from '../components/ui';
import { displayUrl } from '@shared/omnibox';
import type { HistoryEntry } from '@shared/types';
import './lists.css';

const PAGE = 200;

function dayLabel(ms: number): string {
  const d = new Date(ms);
  const today = new Date();
  const y = new Date();
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}

export default function History() {
  const [text, setText] = useState('');
  const q = useDebounced(text, 150);
  const [items, setItems] = useState<HistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(true);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [clearMenu, setClearMenu] = useState<HTMLElement | null>(null);
  const saveHistory = useApp((s) => s.settings['privacy.saveHistory']);
  const seq = useRef(0);

  const load = useCallback(async (reset: boolean, before?: number) => {
    const id = ++seq.current;
    setLoading(true);
    const page = await invoke('history:query', { text: q || undefined, before, limit: PAGE });
    if (id !== seq.current) return;
    setItems((prev) => (reset ? page : [...prev, ...page]));
    setMore(page.length === PAGE);
    setLoading(false);
  }, [q]);

  useEffect(() => {
    setSelected(new Set());
    load(true);
  }, [load]);
  useEffect(() => on('history:changed', () => load(true)), [load]);

  const groups = useMemo(() => {
    const out: { day: string; items: HistoryEntry[] }[] = [];
    for (const it of items) {
      const day = dayLabel(it.visitedAt);
      if (out[out.length - 1]?.day !== day) out.push({ day, items: [] });
      out[out.length - 1].items.push(it);
    }
    return out;
  }, [items]);

  const toggle = (id: number) => setSelected((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });

  const clear = async (sinceMs: number | undefined, label: string) => {
    const ok = await useApp.getState().confirm({ title: `Clear history from ${label}?`, body: 'Visited pages in this range will be removed from history and search. Bookmarks, downloads and cookies are not affected.', confirmLabel: 'Clear history', danger: true });
    if (ok) {
      await invoke('history:clear', { sinceMs });
      useApp.getState().toast({ kind: 'success', title: 'History cleared' });
    }
  };

  const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (more && !loading && el.scrollTop + el.clientHeight > el.scrollHeight - 600 && items.length) load(false, items[items.length - 1].visitedAt);
  };

  return (
    <div className="surface-scroll" onScroll={onScroll}>
      <div className="surface-page list-page">
        <div className="surface-header">
          <div>
            <h1 className="surface-title">History</h1>
            <p className="surface-subtitle">{saveHistory ? 'Pages you’ve visited in normal windows. Private windows are never recorded.' : 'History recording is turned off in Settings → Privacy.'}</p>
          </div>
          <div className="surface-actions">
            <TextField icon="search" placeholder="Search history" value={text} onChange={(e) => setText(e.target.value)} style={{ width: 240 }} autoFocus />
            <Button variant="ghost" iconRight="chevron-down" onClick={(e) => setClearMenu(e.currentTarget)}>Clear…</Button>
          </div>
        </div>
        {selected.size > 0 && (
          <div className="list-selbar">
            <span className="tnum">{selected.size} selected</span>
            <Button size="sm" variant="danger" icon="trash-2" onClick={() => invoke('history:remove', { ids: [...selected] }).then(() => setSelected(new Set()))}>Remove</Button>
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Cancel</Button>
          </div>
        )}
        {!loading && !items.length ? (
          <EmptyState icon="history" title={q ? 'No matching pages' : 'No history yet'} body={q ? undefined : 'Pages you visit will appear here.'} />
        ) : (
          groups.map((g) => (
            <section key={g.day + g.items[0].id} className="list-section">
              <h3 className="list-day">{g.day}</h3>
              {g.items.map((h) => <HistoryRow key={h.id} h={h} selected={selected.has(h.id)} onToggle={() => toggle(h.id)} selecting={selected.size > 0} />)}
            </section>
          ))
        )}
        {loading && <div className="list-loading"><Spinner /></div>}
      </div>
      <Menu anchor={clearMenu} open={!!clearMenu} onClose={() => setClearMenu(null)} placement="bottom-end" items={[
        { id: 'h', label: 'Last hour', onSelect: () => clear(Date.now() - 3600_000, 'the last hour') },
        { id: 'd', label: 'Last 24 hours', onSelect: () => clear(Date.now() - 86400_000, 'the last 24 hours') },
        { id: 'w', label: 'Last 7 days', onSelect: () => clear(Date.now() - 7 * 86400_000, 'the last 7 days') },
        { id: 's', label: '', separator: true },
        { id: 'a', label: 'All time', danger: true, onSelect: () => clear(undefined, 'all time') },
      ]} />
    </div>
  );
}

function HistoryRow({ h, selected, onToggle, selecting }: { h: HistoryEntry; selected: boolean; onToggle: () => void; selecting: boolean }) {
  const open = (newTab: boolean) => {
    if (newTab) invoke('tabs:create', { url: h.url, background: true });
    else invoke('tabs:navigate', { input: h.url }).then(() => useApp.getState().setSurface('browser'));
  };
  const menu = useContextMenu(() => [
    { id: 'open', label: 'Open', icon: 'external-link', onSelect: () => open(false) },
    { id: 'tab', label: 'Open in new tab', icon: 'square-plus', onSelect: () => open(true) },
    { id: 'copy', label: 'Copy link', icon: 'link', onSelect: () => invoke('clipboard:write', { text: h.url }) },
    { id: 'sel', label: selected ? 'Deselect' : 'Select', icon: 'check', onSelect: onToggle },
    { id: 's', label: '', separator: true },
    { id: 'rm', label: 'Remove from history', icon: 'trash-2', danger: true, onSelect: () => invoke('history:remove', { ids: [h.id] }) },
  ]);
  return (
    <div className={`list-row ${selected ? 'is-selected' : ''}`} onContextMenu={menu.onContextMenu}>
      <input type="checkbox" className={`list-check ${selecting ? 'is-visible' : ''}`} checked={selected} onChange={onToggle} aria-label={`Select ${h.title || h.url}`} />
      <span className="list-time tnum">{new Date(h.visitedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</span>
      <Favicon src={h.favicon} url={h.url} size={16} />
      <button className="list-row-main list-row-link" onClick={(e) => (selecting ? onToggle() : open(e.ctrlKey || e.button === 1))} onAuxClick={(e) => e.button === 1 && open(true)}>
        <span className="list-row-title ellipsis">{h.title || displayUrl(h.url)}</span>
        <span className="list-row-sub ellipsis">{displayUrl(h.url)}</span>
      </button>
      <div className="list-row-actions">
        <IconButton icon="x" label="Remove from history" size="sm" onClick={() => invoke('history:remove', { ids: [h.id] })} />
      </div>
      {menu.element}
    </div>
  );
}
