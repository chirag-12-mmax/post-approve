CREATE TABLE users (
  id TEXT PRIMARY KEY,
  google_sub TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  plan TEXT NOT NULL DEFAULT 'free',
  created_at INTEGER NOT NULL
);
-- Only a hash of the cookie is stored, so a leaked database cannot be used to sign in.
CREATE TABLE sessions (
  id_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);
-- One row per sign-in or connect attempt; deleted when used.
CREATE TABLE oauth_states (
  state_hash TEXT PRIMARY KEY,
  purpose TEXT NOT NULL,
  user_id TEXT,
  verifier TEXT NOT NULL,
  next TEXT NOT NULL DEFAULT '/dashboard',
  expires_at INTEGER NOT NULL
);
-- A connected social account. Tokens are AES-GCM encrypted with TOKEN_KEY.
CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  network TEXT NOT NULL,
  remote_id TEXT NOT NULL,
  -- The person's id at the network, used for its "delete my data" requests.
  owner_id TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  token TEXT NOT NULL,
  refresh_token TEXT,
  token_expires_at INTEGER,
  status TEXT NOT NULL DEFAULT 'connected' CHECK (status IN ('connected','reconnect')),
  created_at INTEGER NOT NULL,
  UNIQUE (user_id, network, remote_id)
);
CREATE INDEX accounts_owner ON accounts(network, owner_id);
CREATE TABLE media (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('image','video')),
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  key TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);
CREATE TABLE posts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  link TEXT NOT NULL DEFAULT '',
  created_via TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX posts_user ON posts(user_id, created_at DESC);
-- One post on one account. This is the unit a person approves.
CREATE TABLE targets (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  network TEXT NOT NULL,
  account_name TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL,
  media_id TEXT REFERENCES media(id),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','publishing','published','failed','unknown','rejected')),
  -- Goes up on every edit. Approval names the version the person saw, so a later edit can never slip through.
  version INTEGER NOT NULL DEFAULT 1,
  approved_at INTEGER,
  run_at INTEGER,
  lease_until INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  step TEXT NOT NULL DEFAULT '{}',
  remote_id TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL,
  UNIQUE (post_id, account_id)
);
CREATE INDEX targets_due ON targets(status, run_at);
CREATE TABLE audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  at INTEGER NOT NULL
);
CREATE INDEX audit_user ON audit(user_id, at);
