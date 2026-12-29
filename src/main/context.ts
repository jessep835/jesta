// The application context: every long-lived service, created once at startup.

import type { StreamingService } from './services/streaming';
import type { GameActivity } from './services/game-activity';
import type { AdBlocker } from './services/adblock';
import type { PlayStore } from './services/playtime';
import type { Movies } from './movies/movies';
import type { PageMemory } from './services/page-memory';
import type { Embedder } from './ml/embedder';
import type { PasswordStore } from './services/passwords';
import type { Session } from 'electron';
import type { Database } from './db/database';
import type { SettingsStore } from './services/settings';
import type { WorkspaceStore } from './services/workspaces';
import type { PinStore } from './services/pins';
import type { BookmarkStore } from './services/bookmarks';
import type { HistoryStore } from './services/history';
import type { LibraryStore } from './services/library';
import type { MediaStore } from './services/media';
import type { SearchService } from './services/search';
import type { Indexer } from './services/indexer';
import type { Events, EventName } from '../shared/ipc';

export interface AppContext {
  db: Database;
  settings: SettingsStore;
  workspaces: WorkspaceStore;
  pins: PinStore;
  bookmarks: BookmarkStore;
  passwords: PasswordStore;
  history: HistoryStore;
  library: LibraryStore;
  media: MediaStore;
  streaming: StreamingService;
  games: GameActivity;
  adblock: AdBlocker;
  playtime: PlayStore;
  movies: Movies;
  pageMemory: PageMemory;
  embedder: Embedder;
  /** HTTPS-only mode: hosts upgraded this session, and hosts the user chose to load over HTTP. */
  https: { upgraded: Set<string>; allowed: Set<string> };
  search: SearchService;
  indexer: Indexer;
  paths: { userData: string; cache: string; art: string; icons: string; thumbs: string; covers: string };
  webSession: Session;
  privateSession: Session;
  /** Send an event to every JESTA window. */
  broadcast<E extends EventName>(event: E, payload: Events[E]): void;
}
