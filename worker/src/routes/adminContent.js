import { isPlainObject, validateWebsiteContentDocument } from "../utils/contentSchema.js";
import { ensureAccessAdminUser } from "../utils/db.js";
import { errorResponse, jsonResponse } from "../utils/response.js";

const MAX_ADMIN_BODY_BYTES = 1_600_000;
const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

function parseJsonSafe(raw) {
  if (typeof raw !== "string" || !raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function serializeRecord(row, { includePublishedAt = false } = {}) {
  if (!row) {
    return {
      exists: false,
      content: null,
      version: 0,
      updatedAt: null,
      ...(includePublishedAt ? { publishedAt: null } : {}),
      updatedByEmail: null,
    };
  }

  const parsed = parseJsonSafe(row.value_json);
  return {
    exists: true,
    content: isPlainObject(parsed) ? parsed : null,
    corrupt: !isPlainObject(parsed),
    version: Number(row.version || 0),
    updatedAt: row.updated_at || null,
    ...(includePublishedAt ? { publishedAt: row.published_at || row.updated_at || null } : {}),
    updatedByEmail: row.updated_by_email || null,
  };
}

/**
 * GET /api/admin/content
 * Returns both current `content:draft` and `content:published` records with metadata.
 */
export async function handleGetAdminContent(request, env) {
  if (!env?.DB) {
    return errorResponse(503, "Content database is unavailable", request, env, NO_STORE_HEADERS);
  }

  const rowsResult = await env.DB.prepare(
    `SELECT key, value_json, version, updated_by_email, updated_at, published_at
     FROM site_content
     WHERE key IN ('content:draft', 'content:published')`
  ).all();

  const rowsByKey = new Map((rowsResult?.results || []).map((row) => [row.key, row]));
  const draft = serializeRecord(rowsByKey.get("content:draft"));
  const published = serializeRecord(rowsByKey.get("content:published"), {
    includePublishedAt: true,
  });

  if (draft.corrupt || published.corrupt) {
    return errorResponse(500, "Stored content record is malformed", request, env, NO_STORE_HEADERS);
  }

  return jsonResponse(
    {
      ok: true,
      draft: {
        exists: draft.exists,
        content: draft.content,
        version: draft.version,
        updatedAt: draft.updatedAt,
        updatedByEmail: draft.updatedByEmail,
      },
      published: {
        exists: published.exists,
        content: published.content,
        version: published.version,
        updatedAt: published.updatedAt,
        publishedAt: published.publishedAt,
        updatedByEmail: published.updatedByEmail,
      },
    },
    { status: 200, request, env, headers: NO_STORE_HEADERS }
  );
}

/**
 * PUT /api/admin/content
 * Validates and persists edits exclusively into `content:draft`.
 * Never automatically modifies `content:published`.
 */
export async function handlePutAdminContent(request, env, auth) {
  if (!env?.DB) {
    return errorResponse(503, "Content database is unavailable", request, env, NO_STORE_HEADERS);
  }

  const contentType = (request.headers.get("Content-Type") || "").toLowerCase();
  if (!contentType.startsWith("application/json")) {
    return errorResponse(
      415,
      "Content-Type must be application/json",
      request,
      env,
      NO_STORE_HEADERS
    );
  }

  const contentLengthHeader = request.headers.get("Content-Length");
  if (contentLengthHeader) {
    const parsedLength = Number(contentLengthHeader);
    if (Number.isFinite(parsedLength) && parsedLength > MAX_ADMIN_BODY_BYTES) {
      return errorResponse(413, "Request payload exceeds maximum size", request, env, NO_STORE_HEADERS);
    }
  }

  let rawText;
  try {
    rawText = await request.text();
  } catch {
    return errorResponse(400, "Unable to read request body", request, env, NO_STORE_HEADERS);
  }

  if (new TextEncoder().encode(rawText).byteLength > MAX_ADMIN_BODY_BYTES) {
    return errorResponse(413, "Request payload exceeds maximum size", request, env, NO_STORE_HEADERS);
  }

  let body;
  try {
    body = JSON.parse(rawText);
  } catch {
    return errorResponse(400, "Invalid JSON payload", request, env, NO_STORE_HEADERS);
  }

  if (!isPlainObject(body) || !isPlainObject(body.content)) {
    return errorResponse(
      400,
      "Payload must be a JSON object with a valid `content` object",
      request,
      env,
      NO_STORE_HEADERS
    );
  }

  const validation = validateWebsiteContentDocument(body.content);
  if (!validation.ok) {
    return errorResponse(400, validation.error, request, env, NO_STORE_HEADERS);
  }

  const existingDraft = await env.DB.prepare(
    "SELECT version FROM site_content WHERE key = 'content:draft' LIMIT 1"
  ).first();

  const nextDraftVersion = existingDraft ? Number(existingDraft.version || 0) + 1 : 1;
  const now = new Date().toISOString();
  const adminUserId = await ensureAccessAdminUser(env.DB, auth.admin);

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO site_content (
        key, value_json, version, updated_by, updated_by_email, updated_at, published_at
      ) VALUES ('content:draft', ?, 1, ?, ?, ?, NULL)
      ON CONFLICT(key) DO UPDATE SET
        value_json = excluded.value_json,
        version = site_content.version + 1,
        updated_by = excluded.updated_by,
        updated_by_email = excluded.updated_by_email,
        updated_at = excluded.updated_at,
        published_at = NULL`
    ).bind(validation.json, adminUserId, auth.admin.email, now),
    env.DB.prepare(
      `INSERT INTO audit_logs (
        id, actor_id, actor_label, event_type, target, metadata_json, ip_hash, created_at
      ) VALUES (?, ?, ?, 'content_draft_saved', 'content:draft', ?, NULL, ?)`
    ).bind(
      crypto.randomUUID(),
      adminUserId,
      auth.admin.email,
      JSON.stringify({ draftVersion: nextDraftVersion, bytes: validation.bytes }),
      now
    ),
  ]);

  return jsonResponse(
    {
      ok: true,
      status: "draft_saved",
      draftVersion: nextDraftVersion,
      updatedAt: now,
      updatedByEmail: auth.admin.email,
    },
    { status: 200, request, env, headers: NO_STORE_HEADERS }
  );
}

/**
 * POST /api/admin/publish
 * Re-validates the complete `content:draft` document and atomically copies it to `content:published`,
 * incrementing published version and writing an audit log entry.
 */
export async function handlePostAdminPublish(request, env, auth) {
  if (!env?.DB) {
    return errorResponse(503, "Content database is unavailable", request, env, NO_STORE_HEADERS);
  }

  const rowsResult = await env.DB.prepare(
    "SELECT key, value_json, version FROM site_content WHERE key IN ('content:draft', 'content:published')"
  ).all();

  const rowsByKey = new Map((rowsResult?.results || []).map((row) => [row.key, row]));
  const draftRow = rowsByKey.get("content:draft") || null;
  const publishedRow = rowsByKey.get("content:published") || null;

  if (!draftRow) {
    return errorResponse(
      404,
      "No saved draft exists to publish. Save a draft first.",
      request,
      env,
      NO_STORE_HEADERS
    );
  }

  const draftContent = parseJsonSafe(draftRow.value_json);
  const validation = validateWebsiteContentDocument(draftContent);
  if (!validation.ok) {
    return errorResponse(
      422,
      `Draft failed validation and was not published: ${validation.error}`,
      request,
      env,
      NO_STORE_HEADERS
    );
  }

  const nextPublishedVersion = publishedRow ? Number(publishedRow.version || 0) + 1 : 1;
  const now = new Date().toISOString();
  const adminUserId = await ensureAccessAdminUser(env.DB, auth.admin);

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO site_content (
        key, value_json, version, updated_by, updated_by_email, updated_at, published_at
      ) VALUES ('content:published', ?, 1, ?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET
        value_json = excluded.value_json,
        version = site_content.version + 1,
        updated_by = excluded.updated_by,
        updated_by_email = excluded.updated_by_email,
        updated_at = excluded.updated_at,
        published_at = excluded.published_at`
    ).bind(validation.json, adminUserId, auth.admin.email, now, now),
    env.DB.prepare(
      `INSERT INTO audit_logs (
        id, actor_id, actor_label, event_type, target, metadata_json, ip_hash, created_at
      ) VALUES (?, ?, ?, 'content_published', 'content:published', ?, NULL, ?)`
    ).bind(
      crypto.randomUUID(),
      adminUserId,
      auth.admin.email,
      JSON.stringify({
        publishedVersion: nextPublishedVersion,
        fromDraftVersion: Number(draftRow.version || 1),
      }),
      now
    ),
  ]);

  return jsonResponse(
    {
      ok: true,
      status: "published",
      publishedVersion: nextPublishedVersion,
      publishedAt: now,
      publishedByEmail: auth.admin.email,
      content: draftContent,
    },
    { status: 200, request, env, headers: NO_STORE_HEADERS }
  );
}
