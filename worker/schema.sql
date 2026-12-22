-- The Tinted Pass — Complete Cloudflare D1 Database Schema (Phase 2C)
-- Mirrors migrations 0001_initial_schema.sql + 0002_cms_refinements.sql + 0003_media_library.sql + 0004_enquiries_management.sql.
-- All queries against these tables must use parameterized bindings (`db.prepare(...).bind(...)`).
-- Zero sample customer records and zero visitor analytics tables are included.

-- 1. Administrator Accounts (actor attribution & future extensibility)
CREATE TABLE IF NOT EXISTS admin_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  username TEXT UNIQUE COLLATE NOCASE,
  display_name TEXT,
  role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin')),
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  password_algo TEXT NOT NULL DEFAULT 'pbkdf2-sha256-pepper-v1',
  password_iterations INTEGER NOT NULL DEFAULT 100000 CHECK (password_iterations >= 100000),
  mfa_enabled INTEGER NOT NULL DEFAULT 0 CHECK (mfa_enabled IN (0, 1)),
  totp_secret_enc TEXT,
  recovery_codes_hash TEXT,
  token_version INTEGER NOT NULL DEFAULT 1 CHECK (token_version >= 1),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  last_login_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- 2. Server-Side Sessions (stores SHA-256 hashes of opaque session & CSRF tokens)
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  csrf_token_hash TEXT NOT NULL,
  token_version INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  FOREIGN KEY (user_id) REFERENCES admin_users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_active
  ON sessions(user_id, revoked_at);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at
  ON sessions(expires_at);

-- 3. Website & Sketchbook CMS Documents (Draft and Published Snapshots)
CREATE TABLE IF NOT EXISTS site_content (
  key TEXT PRIMARY KEY CHECK (
    key IN (
      'content:draft',
      'content:published',
      'sketchbook:draft',
      'sketchbook:published',
      'draft',
      'published'
    )
  ),
  value_json TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_by TEXT,
  updated_by_email TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  published_at TEXT,
  FOREIGN KEY (updated_by) REFERENCES admin_users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_site_content_updated_at
  ON site_content(updated_at DESC);

-- 4. ImageKit Media Asset Registry (tracks fileId, folder, dimensions, status, and safe deletion)
CREATE TABLE IF NOT EXISTS media_assets (
  id TEXT PRIMARY KEY,
  slot_id TEXT,
  context TEXT NOT NULL DEFAULT 'cms' CHECK (context IN ('cms', 'sketchbook', 'other')),
  source_type TEXT NOT NULL DEFAULT 'upload' CHECK (source_type IN ('upload', 'url')),
  imagekit_file_id TEXT NOT NULL UNIQUE,
  imagekit_path TEXT NOT NULL,
  url TEXT NOT NULL,
  original_filename TEXT,
  stored_filename TEXT,
  title TEXT,
  description TEXT,
  folder TEXT,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER CHECK (size_bytes IS NULL OR size_bytes > 0),
  width INTEGER CHECK (width IS NULL OR width > 0),
  height INTEGER CHECK (height IS NULL OR height > 0),
  entity_ref TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived', 'deleted')),
  uploaded_by TEXT,
  uploaded_by_email TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  archived_at TEXT,
  deleted_at TEXT,
  FOREIGN KEY (uploaded_by) REFERENCES admin_users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_media_assets_slot
  ON media_assets(slot_id);
CREATE INDEX IF NOT EXISTS idx_media_assets_context_created
  ON media_assets(context, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_media_assets_status_created
  ON media_assets(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_media_assets_entity_ref
  ON media_assets(entity_ref);
CREATE INDEX IF NOT EXISTS idx_media_assets_folder_status
  ON media_assets(folder, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_media_assets_path
  ON media_assets(imagekit_path);

-- 5. Private Customer Enquiries
CREATE TABLE IF NOT EXISTS enquiries (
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

CREATE INDEX IF NOT EXISTS idx_enquiries_status_created
  ON enquiries(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_enquiries_created
  ON enquiries(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_enquiries_dedupe_created
  ON enquiries(dedupe_key, created_at DESC);

-- 6. Security & Administrative Audit Logs (never records passwords, tokens, or raw customer PII)
CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_id TEXT,
  actor_label TEXT,
  event_type TEXT NOT NULL,
  target TEXT,
  metadata_json TEXT,
  ip_hash TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (actor_id) REFERENCES admin_users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created
  ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_event_created
  ON audit_logs(event_type, created_at DESC);

-- 7. Login & Public Enquiry Rate Limiting
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  window_started_at TEXT NOT NULL,
  window_reset_at TEXT NOT NULL,
  locked_until TEXT
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_reset
  ON rate_limits(window_reset_at);

-- 8. First-Party Visitor Analytics (privacy-first Edge country & route telemetry, zero raw IPs/cookies)
CREATE TABLE IF NOT EXISTS page_views (
  id TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  country TEXT NOT NULL DEFAULT 'Unknown',
  city TEXT,
  referrer_host TEXT NOT NULL DEFAULT 'direct',
  device_type TEXT NOT NULL DEFAULT 'desktop' CHECK (device_type IN ('mobile', 'tablet', 'desktop')),
  visitor_day_key TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_page_views_created
  ON page_views(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_page_views_country_created
  ON page_views(country, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_page_views_path_created
  ON page_views(path, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_page_views_day_visitor
  ON page_views(visitor_day_key);
