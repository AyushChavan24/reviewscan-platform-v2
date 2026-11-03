-- AI review assistant: per-business limits, minimal duplicate records, and usage.
-- Raw customer comments and generated review text are deliberately not stored.

ALTER TABLE businesses ADD COLUMN monthly_ai_allowance INTEGER NOT NULL DEFAULT 150
  CHECK (monthly_ai_allowance BETWEEN 0 AND 10000);
ALTER TABLE businesses ADD COLUMN archived_at TEXT;

CREATE TABLE review_drafts (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id      INTEGER NOT NULL REFERENCES businesses (id) ON DELETE CASCADE,
  normalized_hash  TEXT NOT NULL,
  fingerprint      TEXT NOT NULL,
  model_identifier TEXT NOT NULL,
  metadata         TEXT NOT NULL DEFAULT '{}',
  created_at       TEXT NOT NULL
);
CREATE INDEX ix_review_drafts_recent ON review_drafts (business_id, created_at DESC);
CREATE INDEX ix_review_drafts_hash ON review_drafts (business_id, normalized_hash, created_at DESC);

CREATE TABLE ai_usage (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id   INTEGER NOT NULL REFERENCES businesses (id) ON DELETE CASCADE,
  ip_hash       TEXT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('reserved', 'success', 'failed', 'rejected')),
  regeneration  INTEGER NOT NULL DEFAULT 0 CHECK (regeneration IN (0, 1)),
  attempts      INTEGER NOT NULL DEFAULT 0,
  model_identifier TEXT NOT NULL,
  usage_units   INTEGER,
  error_code    TEXT NOT NULL DEFAULT '',
  created_at    TEXT NOT NULL,
  completed_at  TEXT
);
CREATE INDEX ix_ai_usage_business_month ON ai_usage (business_id, created_at, status);
CREATE INDEX ix_ai_usage_ip_recent ON ai_usage (ip_hash, created_at);
CREATE INDEX ix_ai_usage_day ON ai_usage (created_at, status);
