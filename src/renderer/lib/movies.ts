// Opening a film from outside the Movies view (search, Home). The view may not be mounted
// yet, so the request waits here and is also announced for a view that is already open.
import { useApp } from '../stores/app';

export const pendingMovie: { id: string | null; play: boolean } = { id: null, play: false };

export function openMovie(id: string, play: boolean): void {
  pendingMovie.id = id;
  pendingMovie.play = play;
  useApp.getState().setSurface('movies');
  window.dispatchEvent(new CustomEvent('jesta:open-movie'));
}
