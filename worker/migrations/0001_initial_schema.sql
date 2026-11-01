-- ReviewScan D1 schema (SQLite). Mirrors the V2 PostgreSQL model with
-- additional optional feedback fields (phone, topics).
-- All timestamps are UTC text: 'YYYY-MM-DD HH:MM:SS' (sortable).

CREATE TABLE businesses (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  slug              TEXT    NOT NULL UNIQUE CHECK (length(slug) BETWEEN 2 AND 80),
  name              TEXT    NOT NULL CHECK (length(name) BETWEEN 2 AND 120),
  industry          TEXT    NOT NULL DEFAULT 'general',
  location          TEXT    NOT NULL DEFAULT '',
  website           TEXT    NOT NULL DEFAULT '',
  google_review_url TEXT    NOT NULL DEFAULT '',
  owner_email       TEXT    NOT NULL DEFAULT '',
  logo_url          TEXT    NOT NULL DEFAULT '',
  accent            TEXT    NOT NULL DEFAULT '#5036F5',
  welcome_message   TEXT    NOT NULL DEFAULT '',
  active            INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at        TEXT    NOT NULL,
  updated_at        TEXT    NOT NULL
);
CREATE INDEX ix_businesses_active ON businesses (active);
CREATE INDEX ix_businesses_name ON businesses (name COLLATE NOCASE);

CREATE TABLE review_suggestions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses (id) ON DELETE CASCADE,
  title       TEXT    NOT NULL,
  category    TEXT    NOT NULL DEFAULT 'General',
  text        TEXT    NOT NULL,
  position    INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT    NOT NULL
);
CREATE INDEX ix_suggestions_business ON review_suggestions (business_id, position);

CREATE TABLE users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  name          TEXT    NOT NULL DEFAULT '',
  password_hash TEXT    NOT NULL,
  role          TEXT    NOT NULL DEFAULT 'owner' CHECK (role IN ('admin', 'owner')),
  active        INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  last_login_at TEXT,
  created_at    TEXT    NOT NULL
);

CREATE TABLE business_members (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  business_id INTEGER NOT NULL REFERENCES businesses (id) ON DELETE CASCADE,
  created_at  TEXT    NOT NULL,
  UNIQUE (user_id, business_id)
);
CREATE INDEX ix_members_business ON business_members (business_id);

CREATE TABLE login_sessions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash TEXT    NOT NULL UNIQUE,
  csrf_token TEXT    NOT NULL,
  expires_at TEXT    NOT NULL,
  created_at TEXT    NOT NULL
);
CREATE INDEX ix_sessions_user ON login_sessions (user_id);
CREATE INDEX ix_sessions_expires ON login_sessions (expires_at);

CREATE TABLE login_attempts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  ip_hash    TEXT NOT NULL,
  email_hash TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX ix_attempts_ip ON login_attempts (ip_hash, created_at);
CREATE INDEX ix_attempts_email ON login_attempts (email_hash, created_at);

CREATE TABLE feedback (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id           INTEGER NOT NULL REFERENCES businesses (id) ON DELETE CASCADE,
  rating                INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  message               TEXT    NOT NULL,
  name                  TEXT    NOT NULL DEFAULT '',
  email                 TEXT    NOT NULL DEFAULT '',
  phone                 TEXT    NOT NULL DEFAULT '',
  topics                TEXT    NOT NULL DEFAULT '',
  ip_hash               TEXT    NOT NULL,
  read_at               TEXT,
  email_status          TEXT    NOT NULL DEFAULT 'pending'
                          CHECK (email_status IN ('pending', 'sending', 'sent', 'failed')),
  email_attempts        INTEGER NOT NULL DEFAULT 0,
  email_error           TEXT    NOT NULL DEFAULT '',
  email_error_permanent INTEGER NOT NULL DEFAULT 0,
  email_claimed_at      TEXT,
  email_last_attempt_at TEXT,
  email_sent_at         TEXT,
  created_at            TEXT    NOT NULL
);
CREATE INDEX ix_feedback_business_created ON feedback (business_id, created_at);
CREATE INDEX ix_feedback_status ON feedback (email_status, created_at);
CREATE INDEX ix_feedback_ip ON feedback (business_id, ip_hash, created_at);
CREATE INDEX ix_feedback_unread ON feedback (business_id, read_at);

CREATE TABLE audit_logs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id    INTEGER REFERENCES users (id) ON DELETE SET NULL,
  actor_email TEXT    NOT NULL DEFAULT '',
  action      TEXT    NOT NULL,
  target_type TEXT    NOT NULL DEFAULT '',
  target_id   INTEGER,
  detail      TEXT    NOT NULL DEFAULT '',
  created_at  TEXT    NOT NULL
);
CREATE INDEX ix_audit_created ON audit_logs (created_at);
CREATE INDEX ix_audit_action ON audit_logs (action);
