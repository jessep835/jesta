import { useEffect, useState } from 'react';
import { useApp } from '../stores/app';
import { invoke, on } from '../lib/api';
import { Icon } from '../components/Icon';
import { Button, EmptyState, IconButton, ProgressBar, TextField, useContextMenu } from '../components/ui';
import { CATEGORY_ICON } from '../lib/library';
import { runAction } from '../lib/actions';
import { categoryForExt, formatBytes, relativeTime } from '@shared/defaults';
import type { Download } from '@shared/types';
import './lists.css';

export function useDownloads(): Download[] | undefined {
  const [list, setList] = useState<Download[]>();
  useEffect(() => {
    invoke('downloads:list').then(setList).catch(() => setList([]));
    return on('downloads:changed', setList);
  }, []);
  return list;
}

export default function Downloads() {
  const list = useDownloads();
  const [text, setText] = useState('');
  const dir = useApp((s) => s.settings['downloads.directory']);
  const q = text.trim().toLowerCase();
  const shown = (list ?? []).filter((d) => !q || d.filename.toLowerCase().includes(q) || d.url.toLowerCase().includes(q));
  const active = shown.filter((d) => d.state === 'progressing' || d.state === 'paused');
  const done = shown.filter((d) => !(d.state === 'progressing' || d.state === 'paused'));
  return (
    <div className="surface-scroll">
      <div className="surface-page list-page">
        <div className="surface-header">
          <div>
            <h1 className="surface-title">Downloads</h1>
            <p className="surface-subtitle">Saving to {dir || 'your Downloads folder'}</p>
          </div>
          <div className="surface-actions">
            <TextField icon="search" placeholder="Search downloads" value={text} onChange={(e) => setText(e.target.value)} style={{ width: 220 }} />
            <Button icon="folder-open" onClick={() => runAction('downloads.folder')}>Open folder</Button>
            <Button variant="ghost" disabled={!done.length} onClick={() => invoke('downloads:clear')}>Clear list</Button>
          </div>
        </div>
        {list && !list.length ? (
          <EmptyState icon="download" title="No downloads yet" body="Files you download from the web appear here." />
        ) : list && !shown.length ? (
          <EmptyState icon="search" title="No matching downloads" />
        ) : (
          <>
            {active.length > 0 && (
              <section className="list-section">
                <h3 className="list-day">In progress</h3>
                {active.map((d) => <DownloadRow key={d.id} d={d} />)}
              </section>
            )}
            {done.length > 0 && (
              <section className="list-section">
                {active.length > 0 && <h3 className="list-day">Earlier</h3>}
                {done.map((d) => <DownloadRow key={d.id} d={d} />)}
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function DownloadRow({ d }: { d: Download }) {
  const act = (action: 'open' | 'show' | 'cancel' | 'pause' | 'resume' | 'retry' | 'remove') => invoke('downloads:action', { downloadId: d.id, action });
  const running = d.state === 'progressing';
  const paused = d.state === 'paused';
  const ok = d.state === 'completed' && d.exists;
  const ext = d.filename.split('.').pop()?.toLowerCase() ?? '';
  const pct = d.totalBytes > 0 ? d.receivedBytes / d.totalBytes : undefined;
  let host = '';
  try {
    host = new URL(d.url).hostname;
  } catch {
    /* data: or blob: */
  }
  const status =
    running ? `${formatBytes(d.receivedBytes)}${d.totalBytes ? ` of ${formatBytes(d.totalBytes)}` : ''}${d.speed ? ` · ${formatBytes(d.speed)}/s` : ''}${d.speed && d.totalBytes ? ` · ${eta((d.totalBytes - d.receivedBytes) / d.speed)} left` : ''}`
    : paused ? `Paused · ${formatBytes(d.receivedBytes)}${d.totalBytes ? ` of ${formatBytes(d.totalBytes)}` : ''}`
    : d.state === 'completed' ? (d.exists ? formatBytes(d.totalBytes || d.receivedBytes) : 'File moved or deleted')
    : d.state === 'cancelled' ? 'Cancelled'
    : 'Failed — the connection was interrupted';
  const menu = useContextMenu(() => [
    ...(ok ? [{ id: 'open', label: 'Open', icon: 'external-link', onSelect: () => act('open') }, { id: 'show', label: 'Show in folder', icon: 'folder-open', onSelect: () => act('show') }] : []),
    { id: 'copy', label: 'Copy download link', icon: 'link', onSelect: () => invoke('clipboard:write', { text: d.url }) },
    ...(running ? [{ id: 'cancel', label: 'Cancel', icon: 'x', onSelect: () => act('cancel') }] : []),
    ...(!running && !paused ? [{ id: 'remove', label: 'Remove from list', icon: 'trash-2', onSelect: () => act('remove') }] : []),
  ]);
  return (
    <div className={`list-row dl-row ${!ok && !running && !paused ? 'is-dim' : ''}`} onContextMenu={menu.onContextMenu} onDoubleClick={() => ok && act('open')}>
      <span className="dl-icon">
        <Icon name={CATEGORY_ICON[categoryForExt(ext)] ?? 'file'} size={18} />
      </span>
      <div className="list-row-main">
        <span className="list-row-title ellipsis">{d.filename}</span>
        <span className="list-row-sub ellipsis tnum">
          {status}
          {host && ` · ${host}`}
          {!running && !paused && ` · ${relativeTime(d.endedAt ?? d.startedAt)}`}
        </span>
        {(running || paused) && <div className="dl-progress"><ProgressBar value={pct} indeterminate={running && pct === undefined} /></div>}
      </div>
      <div className="list-row-actions">
        {running && <IconButton icon="pause" label="Pause" size="sm" onClick={() => act('pause')} />}
        {paused && <IconButton icon="play" label="Resume" size="sm" onClick={() => act('resume')} />}
        {(running || paused) && <IconButton icon="x" label="Cancel" size="sm" onClick={() => act('cancel')} />}
        {ok && <IconButton icon="folder-open" label="Show in folder" size="sm" onClick={() => act('show')} />}
        {(d.state === 'interrupted' || d.state === 'cancelled') && <IconButton icon="rotate-cw" label="Retry" size="sm" onClick={() => act('retry')} />}
        {!running && !paused && <IconButton icon="x" label="Remove from list" size="sm" onClick={() => act('remove')} />}
      </div>
      {menu.element}
    </div>
  );
}

function eta(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '—';
  if (sec < 60) return `${Math.ceil(sec)} s`;
  if (sec < 3600) return `${Math.ceil(sec / 60)} min`;
  return `${(sec / 3600).toFixed(1)} h`;
}
