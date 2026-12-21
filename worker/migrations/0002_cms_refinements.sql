-- Migration number: 0002    2026-12-20
-- Refine D1 schema for draft/published CMS keys, ImageKit metadata, enquiry dedupe,
-- and Cloudflare Access administrator attribution while preserving existing FKs.

-- 1. Rebuild site_content to expand logical key constraint (`content:*`, `sketchbook:*`)
--    and add publication timestamps + Access email attribution while keeping the admin_users FK.
CREATE TABLE IF NOT EXISTS site_content_new (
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

INSERT INTO site_content_new (key, value_json, version, updated_by, updated_at, published_at)
SELECT
  key,
  value_json,
  version,
  updated_by,
  updated_at,
  CASE WHEN key = 'published' THEN updated_at ELSE NULL END
FROM site_content;

DROP TABLE site_content;
ALTER TABLE site_content_new RENAME TO site_content;

CREATE INDEX IF NOT EXISTS idx_site_content_updated_at
  ON site_content(updated_at DESC);

-- 2. Extend media_assets for original filename, active/deleted tracking, and Access attribution
ALTER TABLE media_assets ADD COLUMN original_filename TEXT;
ALTER TABLE media_assets ADD COLUMN entity_ref TEXT;
ALTER TABLE media_assets ADD COLUMN status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deleted'));
ALTER TABLE media_assets ADD COLUMN deleted_at TEXT;
ALTER TABLE media_assets ADD COLUMN uploaded_by_email TEXT;

CREATE INDEX IF NOT EXISTS idx_media_assets_status_created
  ON media_assets(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_media_assets_entity_ref
  ON media_assets(entity_ref);

-- 3. Extend enquiries with duplicate-submission protection & privacy-conscious IP hash
ALTER TABLE enquiries ADD COLUMN dedupe_key TEXT;
ALTER TABLE enquiries ADD COLUMN source_ip_hash TEXT;
ALTER TABLE enquiries ADD COLUMN reviewed_by_email TEXT;
ALTER TABLE enquiries ADD COLUMN reviewed_at TEXT;

CREATE INDEX IF NOT EXISTS idx_enquiries_dedupe_created
  ON enquiries(dedupe_key, created_at DESC);
