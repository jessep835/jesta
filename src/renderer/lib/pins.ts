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
