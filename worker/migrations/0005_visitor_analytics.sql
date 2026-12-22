-- Migration number: 0005    2026-12-23
-- First-party privacy-safe visitor analytics stored in Cloudflare D1.
-- - Uses Cloudflare Edge `request.cf.country` (never stores raw IP addresses)
-- - Computes daily-rotating anonymous visitor_day_key using RATE_LIMIT_SALT
-- - Strictly additive: preserves 100% of existing tables and records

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
