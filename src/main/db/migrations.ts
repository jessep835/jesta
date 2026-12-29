// Ordered schema migrations. Never edit a shipped migration — append a new one.

export interface Migration { version: number; name: string; sql: string }

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial schema',
    sql: `
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'layers',
  position INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  last_active_at INTEGER NOT NULL DEFAULT 0,
  active_tab_id TEXT,
  home_config TEXT
);

CREATE TABLE tab_groups (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL,
  collapsed INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE tabs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  url TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  favicon TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  pinned INTEGER NOT NULL DEFAULT 0,
  group_id TEXT REFERENCES tab_groups(id) ON DELETE SET NULL,
  zoom REAL NOT NULL DEFAULT 1,
  last_accessed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX tabs_ws ON tabs(workspace_id, position);

CREATE TABLE closed_tabs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL,
  url TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  favicon TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  closed_at INTEGER NOT NULL
);

CREATE TABLE pins (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  kind TEXT NOT NULL,
  target TEXT NOT NULL,
  title TEXT NOT NULL,
  icon TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  UNIQUE(scope, kind, target)
);

CREATE TABLE bookmarks (
  id TEXT PRIMARY KEY,
  parent_id TEXT REFERENCES bookmarks(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('folder','bookmark')),
  title TEXT NOT NULL,
  url TEXT,
  favicon TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  favorite INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX bookmarks_url ON bookmarks(url);

CREATE TABLE history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  url TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  favicon TEXT,
  visited_at INTEGER NOT NULL
);
CREATE INDEX history_time ON history(visited_at DESC);
CREATE INDEX history_url ON history(url);

CREATE TABLE downloads (
  id TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  filename TEXT NOT NULL,
  path TEXT NOT NULL DEFAULT '',
  mime TEXT NOT NULL DEFAULT '',
  total_bytes INTEGER NOT NULL DEFAULT 0,
  received_bytes INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER
);

CREATE TABLE index_roots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('files','media')),
  enabled INTEGER NOT NULL DEFAULT 1,
  last_scan_at INTEGER,
  UNIQUE(path, kind)
);

CREATE TABLE items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  source TEXT NOT NULL,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  ext TEXT NOT NULL DEFAULT '',
  category TEXT,
  size INTEGER NOT NULL DEFAULT 0,
  mtime INTEGER NOT NULL DEFAULT 0,
  root_id INTEGER REFERENCES index_roots(id) ON DELETE CASCADE,
  scan_id INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0,
  favorite INTEGER NOT NULL DEFAULT 0,
  launch_count INTEGER NOT NULL DEFAULT 0,
  last_used INTEGER NOT NULL DEFAULT 0,
  added_at INTEGER NOT NULL,
  meta TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX items_kind ON items(kind, hidden);
CREATE INDEX items_root ON items(root_id, scan_id);
CREATE INDEX items_used ON items(last_used DESC);

CREATE VIRTUAL TABLE items_fts USING fts5(name, path, content='items', content_rowid='id', tokenize="unicode61 remove_diacritics 2 tokenchars '_'", prefix='2 3');
CREATE TRIGGER items_ai AFTER INSERT ON items BEGIN
  INSERT INTO items_fts(rowid, name, path) VALUES (new.id, new.name, new.path);
END;
CREATE TRIGGER items_ad AFTER DELETE ON items BEGIN
  INSERT INTO items_fts(items_fts, rowid, name, path) VALUES ('delete', old.id, old.name, old.path);
END;
CREATE TRIGGER items_au AFTER UPDATE OF name, path ON items BEGIN
  INSERT INTO items_fts(items_fts, rowid, name, path) VALUES ('delete', old.id, old.name, old.path);
  INSERT INTO items_fts(rowid, name, path) VALUES (new.id, new.name, new.path);
END;

CREATE TABLE collections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'library',
  created_at INTEGER NOT NULL
);
CREATE TABLE collection_items (
  collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (collection_id, item_id)
);

CREATE TABLE tracks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL UNIQUE,
  root_id INTEGER REFERENCES index_roots(id) ON DELETE CASCADE,
  scan_id INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL,
  artist TEXT NOT NULL DEFAULT '',
  album TEXT NOT NULL DEFAULT '',
  album_artist TEXT NOT NULL DEFAULT '',
  genre TEXT NOT NULL DEFAULT '',
  track_no INTEGER NOT NULL DEFAULT 0,
  disc_no INTEGER NOT NULL DEFAULT 0,
  duration REAL NOT NULL DEFAULT 0,
  year INTEGER NOT NULL DEFAULT 0,
  art_key TEXT,
  size INTEGER NOT NULL DEFAULT 0,
  mtime INTEGER NOT NULL DEFAULT 0,
  favorite INTEGER NOT NULL DEFAULT 0,
  play_count INTEGER NOT NULL DEFAULT 0,
  last_played INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX tracks_album ON tracks(album_artist, album, disc_no, track_no);
CREATE INDEX tracks_artist ON tracks(artist);

CREATE TABLE playlists (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE playlist_tracks (
  playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  PRIMARY KEY (playlist_id, position)
);

CREATE TABLE site_settings (
  origin TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (origin, key)
);

CREATE TABLE search_history (query TEXT PRIMARY KEY, count INTEGER NOT NULL DEFAULT 1, last_used INTEGER NOT NULL);
CREATE TABLE search_picks (query_prefix TEXT NOT NULL, result_id TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 1, last_used INTEGER NOT NULL, PRIMARY KEY (query_prefix, result_id));

CREATE TABLE extensions (id TEXT PRIMARY KEY, path TEXT NOT NULL, name TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1);
`,
  },
  {
    version: 2,
    name: 'saved streams and game launches',
    sql: `
CREATE TABLE saved_streams (
  provider TEXT NOT NULL,
  source_id TEXT NOT NULL,
  data TEXT NOT NULL,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (provider, source_id)
);
`,
  },
  {
    version: 3,
    name: 'saved passwords and play sessions',
    sql: `
CREATE TABLE logins (
  id TEXT PRIMARY KEY,
  origin TEXT NOT NULL,
  username TEXT NOT NULL,
  secret BLOB NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_used INTEGER,
  UNIQUE (origin, username)
);
CREATE TABLE login_never (origin TEXT PRIMARY KEY);

CREATE TABLE play_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER NOT NULL
);
CREATE INDEX play_sessions_item ON play_sessions(item_id, started_at DESC);
`,
  },
  {
    version: 4,
    name: 'workspace auto-open pins',
    sql: `
-- Pins a workspace opens by itself when you switch to it.
ALTER TABLE pins ADD COLUMN autostart INTEGER NOT NULL DEFAULT 0;

`,
  },
  {
    version: 5,
    name: 'remembered pages and smart search',
    sql: `
-- What visited pages say, for searching them later (local only).
CREATE TABLE pages (
  url TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  visited_at INTEGER NOT NULL,
  embedded INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX pages_time ON pages(visited_at DESC);
CREATE VIRTUAL TABLE pages_fts USING fts5(title, body, content='pages', content_rowid='rowid', tokenize='porter unicode61');
CREATE TRIGGER pages_ai AFTER INSERT ON pages BEGIN
  INSERT INTO pages_fts(rowid, title, body) VALUES (new.rowid, new.title, new.body);
END;
CREATE TRIGGER pages_ad AFTER DELETE ON pages BEGIN
  INSERT INTO pages_fts(pages_fts, rowid, title, body) VALUES ('delete', old.rowid, old.title, old.body);
END;
CREATE TRIGGER pages_au AFTER UPDATE ON pages BEGIN
  INSERT INTO pages_fts(pages_fts, rowid, title, body) VALUES ('delete', old.rowid, old.title, old.body);
  INSERT INTO pages_fts(rowid, title, body) VALUES (new.rowid, new.title, new.body);
END;
-- Smart search: one 384-dimension vector per passage of a page.
CREATE TABLE page_vectors (url TEXT NOT NULL, chunk INTEGER NOT NULL, vec BLOB NOT NULL, PRIMARY KEY (url, chunk));
`,
  },
  {
    version: 6,
    name: 'movies',
    sql: `
-- Where you stopped in each film (the catalog itself ships with the app).
CREATE TABLE movie_progress (
  movie_id TEXT PRIMARY KEY,
  part INTEGER NOT NULL DEFAULT 0,
  position REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0,
  finished INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE TABLE movie_list (
  movie_id TEXT PRIMARY KEY,
  added_at INTEGER NOT NULL
);
`,
  },
];
