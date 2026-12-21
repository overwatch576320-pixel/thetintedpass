import { resolveTrustedImageKitEndpoint } from "./mediaValidation.js";

const CURATED_BOOK_COVERS = [
  {
    bookId: "artist-behind-the-pass",
    title: "The Artist Behind the Pass",
    path: "/thetintedpass/books/01-artist-behind-the-pass/cover",
  },
  {
    bookId: "the-journeys",
    title: "The Journeys",
    path: "/thetintedpass/books/02-the-journeys/cover",
  },
  {
    bookId: "the-living-atlas",
    title: "The Living Atlas",
    path: "/thetintedpass/books/03-the-living-atlas/cover",
  },
  {
    bookId: "artists-fieldwork",
    title: "The Artist's Fieldwork",
    path: "/thetintedpass/books/04-artists-fieldwork/cover",
  },
  {
    bookId: "field-notes-and-stories",
    title: "Field Notes & Stories",
    path: "/thetintedpass/books/05-field-notes-and-stories/cover",
  },
];

const SOURCE_LABELS = {
  "content:published": { source: "published_content", title: "Published Website Content" },
  published: { source: "published_content", title: "Published Website Content" },
  "content:draft": { source: "draft_content", title: "Draft Website Content" },
  draft: { source: "draft_content", title: "Draft Website Content" },
  "sketchbook:published": { source: "published_sketchbook", title: "Published Sketchbook" },
  "sketchbook:draft": { source: "draft_sketchbook", title: "Draft Sketchbook" },
};

function parseJsonSafe(raw) {
  if (typeof raw !== "string" || !raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function extractComparableUrlKeys(rawUrl, env) {
  const keys = new Set();
  if (typeof rawUrl !== "string") return keys;
  const trimmed = rawUrl.trim();
  if (!trimmed) return keys;
  keys.add(trimmed);

  try {
    const parsed = new URL(trimmed);
    keys.add(`${parsed.origin}${parsed.pathname}`);
    const expected = resolveTrustedImageKitEndpoint(env);
    if (parsed.origin.toLowerCase() === expected.origin.toLowerCase()) {
      keys.add(parsed.pathname);
    }
  } catch {
    if (trimmed.startsWith("/")) {
      keys.add(trimmed.split("?")[0]);
    }
  }

  return keys;
}

const MEDIA_ID_REF_KEYS = new Set(["coverMediaId", "imageMediaId", "secondaryMediaId", "mediaId"]);

function walkDocumentUrls(value, pathParts, out, depth = 0) {
  if (depth > 10 || value === null || value === undefined) return;
  if (typeof value === "string") {
    const trimmed = value.trim();
    const lastKey = pathParts[pathParts.length - 1] || "";
    if (MEDIA_ID_REF_KEYS.has(lastKey) && trimmed) {
      out.push({ mediaId: trimmed, path: pathParts.join(".") });
      return;
    }
    if (
      trimmed.startsWith("https://") ||
      trimmed.startsWith("http://") ||
      (trimmed.startsWith("/") && !trimmed.startsWith("//"))
    ) {
      out.push({ url: trimmed, path: pathParts.join(".") });
    }
    return;
  }

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const item = value[i];
      const segment =
        item && typeof item === "object" && (item.title || item.id)
          ? String(item.title || item.id)
          : String(i);
      walkDocumentUrls(item, [...pathParts, segment], out, depth + 1);
    }
    return;
  }

  if (typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      walkDocumentUrls(v, [...pathParts, k], out, depth + 1);
    }
  }
}

/**
 * Loads all `site_content` documents from D1 once so multiple assets can resolve
 * references without repeated queries.
 */
export async function loadContentReferenceIndex(db, env) {
  const entries = [];
  if (db) {
    const res = await db
      .prepare("SELECT key, value_json FROM site_content")
      .all();

    for (const row of res?.results || []) {
      const doc = parseJsonSafe(row.value_json);
      if (!doc) continue;
      const meta = SOURCE_LABELS[row.key] || {
        source: "content",
        title: row.key,
      };
      const found = [];
      walkDocumentUrls(doc, [], found);
      for (const item of found) {
        entries.push({
          source: meta.source,
          documentKey: row.key,
          path: item.path,
          label: `${meta.title} (${item.path})`,
          keys: item.url ? extractComparableUrlKeys(item.url, env) : new Set(),
          mediaIds: item.mediaId ? new Set([item.mediaId]) : new Set(),
        });
      }
    }
  }

  for (const cover of CURATED_BOOK_COVERS) {
    entries.push({
      source: "curated_book_cover",
      documentKey: "bookCollection",
      path: `books.${cover.bookId}.cover`,
      label: `5-Book Collection Cover (${cover.title})`,
      keys: new Set([cover.path]),
      mediaIds: new Set(),
    });
  }

  return entries;
}

/**
 * Computes exact references across published content, draft content, sketchbook,
 * curated book covers, and any other active registered media references.
 */
export function resolveAssetReferences(asset, referenceIndex, allNonDeletedAssets = [], env = {}) {
  const assetKeys = new Set([
    ...extractComparableUrlKeys(asset?.url, env),
    ...(asset?.imagekit_path ? [String(asset.imagekit_path)] : []),
  ]);

  const seenLabels = new Set();
  const references = [];

  for (const entry of referenceIndex || []) {
    let matched = Boolean(asset?.id && entry.mediaIds?.has(asset.id));
    if (!matched) {
      for (const key of assetKeys) {
        if (entry.keys.has(key)) {
          matched = true;
          break;
        }
      }
    }
    if (matched && !seenLabels.has(entry.label)) {
      seenLabels.add(entry.label);
      references.push({
        source: entry.source,
        documentKey: entry.documentKey,
        path: entry.path,
        label: entry.label,
      });
    }
  }

  for (const other of allNonDeletedAssets) {
    if (!other || other.id === asset?.id || other.status === "deleted") continue;
    if (
      other.entity_ref &&
      (other.entity_ref === asset?.id ||
        other.entity_ref === asset?.url ||
        (asset?.imagekit_path && other.entity_ref === asset.imagekit_path))
    ) {
      const label = `Other Media Asset (${other.title || other.original_filename || other.id})`;
      if (!seenLabels.has(label)) {
        seenLabels.add(label);
        references.push({
          source: "media_reference",
          documentKey: "media_assets",
          path: other.id,
          label,
        });
      }
    }
  }

  const inPublishedContent = references.some(
    (r) => r.source === "published_content" || r.source === "published_sketchbook" || r.source === "curated_book_cover"
  );
  const inDraftContent = references.some(
    (r) => r.source === "draft_content" || r.source === "draft_sketchbook"
  );
  const inSketchbook = references.some(
    (r) =>
      r.source === "published_sketchbook" ||
      r.source === "draft_sketchbook" ||
      r.source === "curated_book_cover"
  );

  return {
    referenced: references.length > 0,
    referenceCount: references.length,
    inPublishedContent,
    inDraftContent,
    inSketchbook,
    references,
  };
}
