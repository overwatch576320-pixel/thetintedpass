-- Migration number: 0003    2026-12-20
-- Extend media_assets for Phase 2B Media Library & ImageKit integration:
-- - Allow 'archived' status alongside 'active' and 'deleted'
-- - Track source_type ('upload' | 'url'), title, description, folder, stored_filename
-- - Store validated image dimensions (width, height), updated_at, and archived_at
-- - Allow NULL size_bytes for external ImageKit URL registrations while requiring > 0 when set

CREATE TABLE IF NOT EXISTS media_assets_new (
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

INSERT INTO media_assets_new (
  id,
  slot_id,
  context,
  source_type,
  imagekit_file_id,
  imagekit_path,
  url,
  original_filename,
  stored_filename,
  title,
  description,
  folder,
  mime_type,
  size_bytes,
  width,
  height,
  entity_ref,
  status,
  uploaded_by,
  uploaded_by_email,
  created_at,
  updated_at,
  archived_at,
  deleted_at
)
SELECT
  id,
  slot_id,
  context,
  'upload',
  imagekit_file_id,
  imagekit_path,
  url,
  original_filename,
  original_filename,
  original_filename,
  NULL,
  NULL,
  mime_type,
  size_bytes,
  NULL,
  NULL,
  entity_ref,
  status,
  uploaded_by,
  uploaded_by_email,
  created_at,
  created_at,
  NULL,
  deleted_at
FROM media_assets;

DROP TABLE media_assets;
ALTER TABLE media_assets_new RENAME TO media_assets;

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
