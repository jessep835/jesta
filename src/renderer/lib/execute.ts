import { invoke } from './api';
import { runAction } from './actions';
import { useApp } from '../stores/app';
import { usePlayer } from '../stores/player';
import type { SearchResult } from '@shared/types';

export type Modifier = 'none' | 'newTab' | 'reveal' | 'copyPath';

/** Execute a search result. UI-side actions run here; privileged ones are delegated to main by result id and action. */
export async function executeResult(r: SearchResult, query: string, modifier: Modifier = 'none'): Promise<void> {
  const app = useApp.getState();
  const a = r.action;
  try {
    switch (a.type) {
      case 'command':
        runAction(a.commandId);
        break;
      case 'open-setting':
        app.openSettings(a.section);
        break;
      case 'play-track': {
        const [t] = await invoke('media:tracks', { ids: [a.trackId] });
        if (t) {
          const album = await invoke('media:tracks', { album: albumKeyOf(t.albumArtist || t.artist, t.album) });
          const idx = album.findIndex((x) => x.id === t.id);
          if (idx >= 0) usePlayer.getState().playTracks(album, idx);
          else usePlayer.getState().playTracks([t], 0);
        }
        break;
      }
      case 'play-album': {
        const tracks = await invoke('media:tracks', { album: a.albumKey });
        usePlayer.getState().playTracks(tracks, 0);
        app.setSurface('media');
        break;
      }
      default:
        break;
    }
    await invoke('search:execute', { resultId: r.id, action: a as never, query, modifier });
    if (modifier === 'copyPath') app.toast({ kind: 'success', title: 'Path copied' });
  } catch (e) {
    app.toast({ kind: 'error', title: 'Couldn’t complete that', body: (e as Error).message });
  }
}

export function albumKeyOf(albumArtist: string, album: string): string {
  return `${albumArtist.trim().toLowerCase()}\u241F${album.trim().toLowerCase()}`;
}
