import { invoke } from './api';
import { useApp } from '../stores/app';
import { usePlayer } from '../stores/player';
import type { Pin } from '@shared/types';

/** Open a pinned destination according to its kind. */
export async function openPin(pin: Pin): Promise<void> {
  const app = useApp.getState();
  try {
    switch (pin.kind) {
      case 'web': {
        const existing = app.tabs.tabs.find((t) => t.url === pin.target);
        if (existing) await invoke('tabs:activate', { tabId: existing.id });
        else {
          const active = app.activeTab();
          if (active && active.url === 'jesta://home') await invoke('tabs:navigate', { tabId: active.id, input: pin.target });
          else await invoke('tabs:create', { url: pin.target });
        }
        app.setSurface('browser');
        break;
      }
      case 'app':
      case 'game':
      case 'file':
      case 'folder':
        await invoke('library:open', { itemId: Number(pin.target) });
        break;
      case 'workspace':
        await invoke('workspaces:activate', { workspaceId: pin.target });
        app.setSurface('browser');
        break;
      case 'media': {
        if (pin.target.startsWith('saved:')) {
          // saved:<provider>:<sourceId> — a station or track from Media → Saved.
          const [, provider, ...rest] = pin.target.split(':');
          const sourceId = rest.join(':');
          const t = (await invoke('music:saved')).find((x) => x.remote?.provider === provider && x.remote.sourceId === sourceId);
          if (!t) throw new Error(`“${pin.title}” is no longer in Media → Saved.`);
          await usePlayer.getState().playTracks([t], 0);
          break;
        }
        const [kind, ref] = pin.target.split(':', 2);
        const tracks = kind === 'playlist' ? await invoke('media:tracks', { playlistId: Number(ref) }) : kind === 'album' ? await invoke('media:tracks', { album: pin.target.slice(6) }) : await invoke('media:tracks', { ids: [Number(ref)] });
        if (tracks.length) usePlayer.getState().playTracks(tracks, 0);
        break;
      }
    }
  } catch (e) {
    app.toast({ kind: 'error', title: 'Couldn’t open pin', body: (e as Error).message });
  }
}

const autostarted = new Set<string>();

/**
 * Open what a workspace is set to open by itself (apps, games, files, folders and one music
 * pin), once per JESTA session per window, the first time the window shows that workspace.
 */
export async function runWorkspaceAutostart(workspaceId: string): Promise<void> {
  if (!workspaceId || autostarted.has(workspaceId)) return;
  autostarted.add(workspaceId);
  const pins = (await invoke('pins:list', { scope: workspaceId })).filter((p) => p.autostart && p.kind !== 'web' && p.kind !== 'workspace');
  if (!pins.length) return;
  for (const p of pins.filter((x) => x.kind !== 'media')) await openPin(p);
  const music = pins.find((x) => x.kind === 'media');
  if (music && !usePlayer.getState().playing) await openPin(music);
  const ws = useApp.getState().workspaces.find((w) => w.id === workspaceId);
  useApp.getState().toast({ kind: 'info', title: `Opened ${pins.length} item${pins.length === 1 ? '' : 's'} for ${ws?.name ?? 'this workspace'}`, body: pins.map((p) => p.title).join(' · ') });
}
