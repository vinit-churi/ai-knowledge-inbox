import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

export type Db = Database.Database;

/**
 * Items, chunks, vectors and the keyword index all live in one SQLite file, so a chunk's text
 * and its embedding are written in the same transaction and deleting an item removes
 * everything derived from it (foreign-key cascade + triggers).
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS items (
  id            TEXT PRIMARY KEY,
  type          TEXT NOT NULL CHECK (type IN ('note', 'url')),
  title         TEXT NOT NULL,
  source_url    TEXT,
  content       TEXT,                 -- cleaned text; NULL for a URL that has not been fetched yet
  dedupe_key    TEXT NOT NULL UNIQUE, -- 'note:<sha256 of content>' or 'url:<normalised url>'
  status        TEXT NOT NULL CHECK (status IN ('pending', 'ready', 'failed')),
  error_code    TEXT,
  error_message TEXT,
  truncated     INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS items_created_idx ON items (created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS chunks (
  id              INTEGER PRIMARY KEY,
  item_id         TEXT NOT NULL REFERENCES items (id) ON DELETE CASCADE,
  chunk_index     INTEGER NOT NULL,
  char_start      INTEGER NOT NULL,   -- offsets into items.content
  char_end        INTEGER NOT NULL,
  text            TEXT NOT NULL,
  embedding       BLOB NOT NULL,      -- float32 little-endian, unit length
  embedding_model TEXT NOT NULL,      -- vectors from different models are not comparable
  embedding_dim   INTEGER NOT NULL,
  UNIQUE (item_id, chunk_index)
);

-- Keyword index over chunk text (SQLite FTS5), kept in sync by triggers so it can never drift.
CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5 (
  text, content = 'chunks', content_rowid = 'id', tokenize = 'porter unicode61'
);
CREATE TRIGGER IF NOT EXISTS chunks_fts_insert AFTER INSERT ON chunks BEGIN
  INSERT INTO chunks_fts (rowid, text) VALUES (new.id, new.text);
END;
CREATE TRIGGER IF NOT EXISTS chunks_fts_delete AFTER DELETE ON chunks BEGIN
  INSERT INTO chunks_fts (chunks_fts, rowid, text) VALUES ('delete', old.id, old.text);
END;
`;

export function openDatabase(databasePath: string): Db {
  if (databasePath !== ":memory:") {
    fs.mkdirSync(path.dirname(path.resolve(databasePath)), { recursive: true });
  }
  const db = new Database(databasePath);
  db.pragma("journal_mode = WAL"); // readers do not block the single writer
  db.pragma("foreign_keys = ON"); // off by default in SQLite; the cascade depends on it
  db.exec(SCHEMA);
  return db;
}
