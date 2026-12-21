import {
  isPlainObject,
  validateSketchbookDocument,
  validateWebsiteContentDocument,
} from "./contentSchema.js";

/**
 * Idempotently inserts validated default CMS documents into `site_content`.
 * Never overwrites existing records (especially existing published documents).
 */
export async function seedSiteContentDocuments(db, { contentDoc, sketchbookDoc }) {
  if (!db) {
    throw new Error("D1 database binding is required for seeding");
  }

  const contentValidation = validateWebsiteContentDocument(contentDoc);
  if (!contentValidation.ok) {
    throw new Error(`Invalid website content seed: ${contentValidation.error}`);
  }

  const sketchbookValidation = validateSketchbookDocument(sketchbookDoc);
  if (!sketchbookValidation.ok) {
    throw new Error(`Invalid sketchbook seed: ${sketchbookValidation.error}`);
  }

  const now = new Date().toISOString();
  const entries = [
    {
      key: "content:published",
      json: contentValidation.json,
      publishedAt: now,
    },
    {
      key: "content:draft",
      json: contentValidation.json,
      publishedAt: null,
    },
    {
      key: "sketchbook:published",
      json: sketchbookValidation.json,
      publishedAt: now,
    },
    {
      key: "sketchbook:draft",
      json: sketchbookValidation.json,
      publishedAt: null,
    },
  ];

  const existingRows = await db
    .prepare(
      "SELECT key, version FROM site_content WHERE key IN ('content:published', 'content:draft', 'sketchbook:published', 'sketchbook:draft')"
    )
    .all();

  const existingByKey = new Map(
    (existingRows?.results || []).map((row) => [row.key, row])
  );

  const report = {
    inserted: [],
    skipped: [],
  };

  for (const entry of entries) {
    if (existingByKey.has(entry.key)) {
      report.skipped.push({
        key: entry.key,
        reason: "already_exists",
        version: existingByKey.get(entry.key).version,
      });
      continue;
    }

    // `INSERT OR IGNORE` guarantees existing rows are never overwritten even under concurrency.
    await db
      .prepare(
        `INSERT OR IGNORE INTO site_content (
          key, value_json, version, updated_by, updated_by_email, updated_at, published_at
        ) VALUES (?, ?, 1, NULL, 'seed-script', ?, ?)`
      )
      .bind(entry.key, entry.json, now, entry.publishedAt)
      .run();

    report.inserted.push({
      key: entry.key,
      version: 1,
    });
  }

  return report;
}

export function normalizeSeedPayload({ contentDoc, sketchbookDoc }) {
  if (!isPlainObject(contentDoc) || !isPlainObject(sketchbookDoc)) {
    throw new Error("Both contentDoc and sketchbookDoc must be objects");
  }
  return { contentDoc, sketchbookDoc };
}
