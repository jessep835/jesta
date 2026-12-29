import { useEffect, useState } from 'react';
import type { ImportSourceInfo } from '@shared/ipc';
import { invoke } from '../lib/api';
import { useApp } from '../stores/app';
import { Button, Switch } from './ui';
import { Icon } from './Icon';


/** Lists other browsers' profiles found on this PC and imports bookmarks and history on request. */
export function ImportPanel({ compact = false }: { compact?: boolean }) {
  const [sources, setSources] = useState<ImportSourceInfo[] | null>(null);
  const [opts, setOpts] = useState({ bookmarks: true, history: true });
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<Record<string, string>>({});
  const toast = useApp((s) => s.toast);

  useEffect(() => {
    invoke('import:sources').then(setSources).catch(() => setSources([]));
  }, []);

  const run = async (s: ImportSourceInfo) => {
    setBusy(s.id);
    try {
      const r = await invoke('import:run', { sourceId: s.id, ...opts });
      const parts = [opts.bookmarks && `${r.bookmarks.toLocaleString()} bookmark${r.bookmarks === 1 ? '' : 's'}`, opts.history && `${r.history.toLocaleString()} history entr${r.history === 1 ? 'y' : 'ies'}`].filter(Boolean);
      setDone((d) => ({ ...d, [s.id]: parts.length ? `Imported ${parts.join(' and ')}` : 'Nothing new to import' }));
    } catch (e) {
      toast({ kind: 'error', title: `Couldn’t import from ${s.browserName}`, body: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };

  if (!sources) return <p className="set-empty">Looking for other browsers…</p>;
  if (!sources.length) return <p className="set-empty">No other browsers found on this PC. You can still import a bookmarks HTML file from the Bookmarks page.</p>;
  return (
    <div className="imp">
      <div className="imp-opts">
        <label><Switch checked={opts.bookmarks} label="Import bookmarks" onChange={(v) => setOpts({ ...opts, bookmarks: v })} /> Bookmarks</label>
        <label><Switch checked={opts.history} label="Import history" onChange={(v) => setOpts({ ...opts, history: v })} /> History</label>
      </div>
      <div className={`imp-list ${compact ? 'is-compact' : ''}`}>
        {sources.map((s) => (
          <div key={s.id} className="imp-row">
            <Icon name="globe" size={18} />
            <div className="imp-text">
              <strong>{s.browserName}</strong>
              <span className="ellipsis">{done[s.id] ?? s.profileName}</span>
            </div>
            {done[s.id] ? <Icon name="check" size={16} className="imp-done" /> : (
              <Button size="sm" loading={busy === s.id} disabled={!!busy || (!opts.bookmarks && !opts.history)} onClick={() => run(s)}>Import</Button>
            )}
          </div>
        ))}
      </div>
      <p className="imp-note">Read directly from this PC. Nothing is uploaded. Saved passwords can be imported in Settings → Passwords.</p>
    </div>
  );
}
