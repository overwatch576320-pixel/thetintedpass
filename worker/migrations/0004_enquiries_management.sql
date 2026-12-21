-- Migration number: 0004    2026-12-20
-- Extend enquiries for Phase 2C Admin Enquiries Management:
-- - Allow 'resolved' status alongside 'new', 'contacted', and legacy 'archived'
-- - Add contacted_at and admin_notes columns
-- - Preserve 100% of existing enquiry records and indexes

CREATE TABLE IF NOT EXISTS enquiries_new (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  country TEXT NOT NULL DEFAULT 'Not specified',
  phone TEXT,
  expedition TEXT,
  travel_period TEXT,
  participants TEXT,
  art_interests_json TEXT NOT NULL DEFAULT '[]',
  message TEXT,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'resolved', 'archived')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  dedupe_key TEXT,
  source_ip_hash TEXT,
  reviewed_by_email TEXT,
  reviewed_at TEXT,
  contacted_at TEXT,
  admin_notes TEXT
);

INSERT INTO enquiries_new (
  id,
  name,
  email,
  country,
  phone,
  expedition,
  travel_period,
  participants,
  art_interests_json,
  message,
  status,
  created_at,
  updated_at,
  dedupe_key,
  source_ip_hash,
  reviewed_by_email,
  reviewed_at,
  contacted_at,
  admin_notes
)
SELECT
  id,
  name,
  email,
  country,
  phone,
  expedition,
  travel_period,
  participants,
  art_interests_json,
  message,
  status,
  created_at,
  updated_at,
  dedupe_key,
  source_ip_hash,
  reviewed_by_email,
  reviewed_at,
  CASE WHEN status = 'contacted' THEN COALESCE(reviewed_at, updated_at) ELSE NULL END,
  NULL
FROM enquiries;

DROP TABLE enquiries;
ALTER TABLE enquiries_new RENAME TO enquiries;

CREATE INDEX IF NOT EXISTS idx_enquiries_status_created
  ON enquiries(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_enquiries_created
  ON enquiries(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_enquiries_dedupe_created
  ON enquiries(dedupe_key, created_at DESC);
