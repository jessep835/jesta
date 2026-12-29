import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useApp, accentHex } from '../stores/app';
import { invoke } from '../lib/api';
import { useLayer, Button, Kbd, Segmented, Switch } from '../components/ui';
import { Icon } from '../components/Icon';
import { BrandMark } from '../components/Brand';
import { ImportPanel } from '../components/ImportPanel';
import { ACCENTS } from '@shared/defaults';
import './firstrun.css';

interface Suggest { path: string; label: string; kind: 'files' | 'media'; on: boolean }

const STEPS = ['Welcome', 'Look', 'Import', 'Library', 'Keys'] as const;

export function FirstRun() {
  const [step, setStep] = useState(0);
  const settings = useApp((s) => s.settings);
  const setSetting = useApp((s) => s.setSetting);
  const [suggest, setSuggest] = useState<Suggest[]>([]);
  const [extra, setExtra] = useState<Suggest[]>([]);
  const [busy, setBusy] = useState(false);
  useLayer(true);

  useEffect(() => {
    invoke('app:info').then((info) => {
      const sep = info.home.includes('\\') ? '\\' : '/';
      setSuggest([
        { path: `${info.home}${sep}Documents`, label: 'Documents', kind: 'files', on: true },
        { path: `${info.home}${sep}Desktop`, label: 'Desktop', kind: 'files', on: true },
        { path: `${info.home}${sep}Downloads`, label: 'Downloads', kind: 'files', on: false },
        { path: `${info.home}${sep}Pictures`, label: 'Pictures', kind: 'files', on: false },
        { path: `${info.home}${sep}Music`, label: 'Music', kind: 'media', on: true },
      ]);
    });
  }, []);

  const finish = async (indexFolders: boolean) => {
    setBusy(true);
    try {
      if (indexFolders) {
        const existing = await invoke('library:roots');
        const have = new Set(existing.map((r) => `${r.kind}:${r.path.toLowerCase()}`));
        for (const s of [...suggest, ...extra].filter((x) => x.on && !have.has(`${x.kind}:${x.path.toLowerCase()}`))) {
          // Folders that don't exist on this computer are skipped quietly.
          await invoke('library:addRoot', { path: s.path, kind: s.kind }).catch(() => undefined);
        }
      }
      await setSetting('firstRun.completed', true);
    } finally {
      setBusy(false);
    }
  };

  const addFolder = async (kind: 'files' | 'media') => {
    const p = await invoke('dialog:pickFolder', { title: kind === 'media' ? 'Choose a music folder' : 'Choose a folder to index' });
    if (p) setExtra((x) => [...x, { path: p, label: p.split(/[\\/]/).pop() || p, kind, on: true }]);
  };

  const palette = settings['shortcuts.overrides']['palette.open'] ?? 'Ctrl+K';
  const all = [...suggest, ...extra];

  return createPortal(
    <div className="fr-scrim">
      <div className="fr" role="dialog" aria-modal aria-label="Welcome to JESTA">
        <div className="fr-steps" aria-hidden>
          {STEPS.map((s, i) => <span key={s} className={`fr-step ${i === step ? 'is-on' : i < step ? 'is-done' : ''}`} />)}
        </div>

        {step === 0 && (
          <div className="fr-body fr-welcome">
            <BrandMark size={44} />
            <h1>Welcome to JESTA</h1>
            <p>A browser, a launcher and a home for your apps, games, files and music — in one place, running entirely on this computer.</p>
            <ul className="fr-points">
              <li><Icon name="globe" size={16} /> A full Chromium browser with workspaces that keep their own tabs.</li>
              <li><Icon name="search" size={16} /> One search for apps, games, files, tabs, bookmarks, history and music.</li>
              <li><Icon name="shield" size={16} /> Nothing is sent to a cloud service. You choose which folders are indexed.</li>
            </ul>
          </div>
        )}

        {step === 1 && (
          <div className="fr-body">
            <h2>Make it yours</h2>
            <p className="fr-sub">You can change these any time in Settings → Appearance.</p>
            <div className="fr-field">
              <span>Theme</span>
              <Segmented value={settings['appearance.theme']} onChange={(v) => setSetting('appearance.theme', v)} options={[{ value: 'dark', label: 'Dark', icon: 'moon' }, { value: 'light', label: 'Light', icon: 'sun' }, { value: 'system', label: 'System', icon: 'monitor' }]} />
            </div>
            <div className="fr-field">
              <span>Accent</span>
              <div className="fr-accents">
                {ACCENTS.map((a) => (
                  <button key={a.id} className={`fr-accent ${settings['appearance.accent'] === a.id ? 'is-on' : ''}`} style={{ background: accentHex({ ...settings, 'appearance.accent': a.id }) }} aria-label={a.name} data-tip={a.name} onClick={() => setSetting('appearance.accent', a.id)} />
                ))}
              </div>
            </div>
            <div className="fr-field">
              <span>Sidebar</span>
              <Segmented value={settings['appearance.sidebar']} onChange={(v) => setSetting('appearance.sidebar', v)} options={[{ value: 'expanded', label: 'Expanded' }, { value: 'compact', label: 'Compact' }]} />
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="fr-body">
            <h2>Bring your stuff with you</h2>
            <p className="fr-sub">Import bookmarks and history from the browsers on this PC. You can do this later in Settings → Browser.</p>
            <ImportPanel compact />
          </div>
        )}

        {step === 3 && (
          <div className="fr-body">
            <h2>What should JESTA index?</h2>
            <p className="fr-sub">Installed apps and Steam games are found automatically. Files are only indexed in folders you choose here or later in Settings → Library.</p>
            <div className="fr-folders">
              {all.map((s, i) => (
                <div key={`${s.kind}-${s.path}`} className={`fr-folder ${s.on ? 'is-on' : ''}`}>
                  <Icon name={s.kind === 'media' ? 'music' : 'folder'} size={16} />
                  <div className="fr-folder-text">
                    <strong>{s.label}{s.kind === 'media' ? ' (music)' : ''}</strong>
                    <span className="ellipsis">{s.path}</span>
                  </div>
                  <Switch checked={s.on} label={`Index ${s.label}`} onChange={(on) => {
                    if (i < suggest.length) setSuggest(suggest.map((x, j) => (j === i ? { ...x, on } : x)));
                    else setExtra(extra.map((x, j) => (j === i - suggest.length ? { ...x, on } : x)));
                  }} />
                </div>
              ))}
            </div>
            <div className="fr-row">
              <Button size="sm" icon="folder-plus" onClick={() => addFolder('files')}>Add folder…</Button>
              <Button size="sm" icon="music" onClick={() => addFolder('media')}>Add music folder…</Button>
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="fr-body">
            <h2>A few keys worth knowing</h2>
            <p className="fr-sub">Every shortcut can be changed in Settings → Keyboard shortcuts.</p>
            <div className="fr-keys">
              {[
                [palette, 'Search everything'],
                [settings['search.globalShortcut'] || 'Not set', 'Open JESTA from anywhere in Windows'],
                ['Ctrl+T', 'New tab'],
                ['Ctrl+L', 'Address bar'],
                ['Ctrl+Shift+T', 'Reopen closed tab'],
                ['Ctrl+Alt+1', 'Switch to workspace 1'],
                ['Ctrl+B', 'Toggle sidebar'],
              ].map(([k, l]) => (
                <div key={l} className="fr-key"><span>{l}</span><Kbd keys={k} /></div>
              ))}
            </div>
          </div>
        )}

        <div className="fr-foot">
          {step === 0 ? <Button variant="ghost" onClick={() => finish(false)} disabled={busy}>Skip setup</Button> : <Button variant="ghost" onClick={() => setStep(step - 1)}>Back</Button>}
          <div style={{ flex: 1 }} />
          {step < STEPS.length - 1 ? (
            <Button variant="primary" iconRight="arrow-right" onClick={() => setStep(step + 1)}>{step === 0 ? 'Get started' : 'Continue'}</Button>
          ) : (
            <Button variant="primary" loading={busy} onClick={() => finish(true)}>Start using JESTA</Button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
