-- colokey101 Cloudflare D1 (SQLite) şeması

CREATE TABLE IF NOT EXISTS users (
  username_key TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  player_id TEXT NOT NULL UNIQUE,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS matches (
  match_id TEXT PRIMARY KEY,
  played_at TEXT NOT NULL,
  record_hash TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  uploaded_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_matches_played_at ON matches (played_at DESC);
CREATE INDEX IF NOT EXISTS idx_matches_created_at ON matches (created_at);
