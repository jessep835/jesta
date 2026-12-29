import { openMovie } from './movies';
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
      case 'copy':
        await navigator.clipboard.writeText(a.text);
        app.toast({ kind: 'success', title: `Copied ${a.text}` });
        break;
      case 'play-radio': {
        const stations = await invoke('radio:search', { tag: a.tag });
        if (!stations.length) throw new Error(`No ${a.label} stations are online right now.`);
        await usePlayer.getState().playTracks(stations.slice(0, 30), 0);
        app.toast({ kind: 'info', title: `Playing ${stations[0].title}`, body: `${a.label} radio · next and previous switch stations` });
        break;
      }
      case 'play-search': {
        const tracks = await invoke('music:search', { query: a.query });
        if (!tracks.length) throw new Error(`Nothing called “${a.query}” turned up on Audius.`);
        await usePlayer.getState().playTracks(tracks.slice(0, 20), 0);
        app.toast({ kind: 'info', title: `Playing ${tracks[0].title}`, body: `${tracks[0].artist} · from Audius` });
        break;
      }
      case 'open-movie':
        openMovie(a.movieId, a.play);
        break;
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
