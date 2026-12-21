import { filterPublishedSketchbook, isPlainObject } from "../utils/contentSchema.js";
import { sha256Hex } from "../utils/db.js";
import { errorResponse, jsonResponse } from "../utils/response.js";

function parseJsonSafe(raw) {
  if (typeof raw !== "string" || !raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function getLatestTimestamp(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  return Date.parse(a) >= Date.parse(b) ? a : b;
}

/**
 * Public published website & sketchbook content endpoint.
 * Strictly reads `'content:published'` and `'sketchbook:published'` ONLY.
 * Never returns draft documents, customer enquiries, or administrator metadata.
 */
export async function handleGetContent(request, env) {
  if (!env?.DB) {
    return errorResponse(503, "Content store is unavailable", request, env);
  }

  const rowsResult = await env.DB.prepare(
    "SELECT key, value_json, version, updated_at, published_at FROM site_content WHERE key IN ('content:published', 'sketchbook:published')"
  ).all();

  const rowsByKey = new Map(
    (rowsResult?.results || []).map((row) => [row.key, row])
  );

  const contentRow = rowsByKey.get("content:published") || null;
  const sketchbookRow = rowsByKey.get("sketchbook:published") || null;

  if (!contentRow && !sketchbookRow) {
    return jsonResponse(
      {
        ok: true,
        connected: true,
        initialized: false,
        source: "uninitialized",
        content: null,
        sketchbook: null,
        version: 0,
        updatedAt: null,
      },
      {
        status: 200,
        request,
        env,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  }

  const parsedContent = contentRow ? parseJsonSafe(contentRow.value_json) : null;
  const parsedSketchbook = sketchbookRow ? parseJsonSafe(sketchbookRow.value_json) : null;

  if ((contentRow && !isPlainObject(parsedContent)) || (sketchbookRow && !isPlainObject(parsedSketchbook))) {
    return errorResponse(500, "Published content format error", request, env);
  }

  const publishedSketchbook = parsedSketchbook ? filterPublishedSketchbook(parsedSketchbook) : null;
  const combinedVersion = Number(contentRow?.version || 0) + Number(sketchbookRow?.version || 0);
  const updatedAt = getLatestTimestamp(
    contentRow?.published_at || contentRow?.updated_at,
    sketchbookRow?.published_at || sketchbookRow?.updated_at
  );

  const payload = {
    ok: true,
    connected: true,
    initialized: true,
    source: "d1",
    content: parsedContent,
    sketchbook: publishedSketchbook,
    version: combinedVersion,
    updatedAt,
  };

  const etag = `"tp-${await sha256Hex(
    `${contentRow?.version || 0}:${sketchbookRow?.version || 0}:${updatedAt || ""}`
  )}"`;

  const clientEtag = request.headers.get("If-None-Match");
  const cacheControl = "public, max-age=30, stale-while-revalidate=60";

  if (clientEtag && clientEtag.trim() === etag) {
    return new Response(null, {
      status: 304,
      headers: {
        ETag: etag,
        "Cache-Control": cacheControl,
        Vary: "Origin",
      },
    });
  }

  return jsonResponse(payload, {
    status: 200,
    request,
    env,
    headers: {
      ETag: etag,
      "Cache-Control": cacheControl,
    },
  });
}
