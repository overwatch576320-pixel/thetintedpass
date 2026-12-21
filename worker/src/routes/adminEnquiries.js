import { ensureAccessAdminUser } from "../utils/db.js";
import { errorResponse, jsonResponse } from "../utils/response.js";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };
const SAFE_ID_REGEX = /^[A-Za-z0-9_-]{1,128}$/;
const ALLOWED_STATUSES = new Set(["new", "contacted", "resolved"]);
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MAX_SEARCH_LENGTH = 120;
const MAX_NOTES_LENGTH = 2000;
const MAX_PAGE_SIZE = 100;
const MAX_PAGE_NUMBER = 1000;

const READ_ONLY_VISITOR_FIELDS = [
  "name",
  "email",
  "phone",
  "country",
  "expedition",
  "travelPeriod",
  "participants",
  "artInterests",
  "message",
  "createdAt",
];

function parseArtInterestsSafe(raw) {
  if (typeof raw !== "string" || !raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v) => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function escapeLikePattern(value) {
  return value.replace(/([\\%_])/g, "\\$1");
}

function parseDateBoundary(raw, { isEndOfDay = false } = {}) {
  if (raw === null || raw === undefined) return { ok: true, iso: null };
  const trimmed = String(raw).trim();
  if (!trimmed) return { ok: true, iso: null };

  if (DATE_ONLY_REGEX.test(trimmed)) {
    const suffix = isEndOfDay ? "T23:59:59.999Z" : "T00:00:00.000Z";
    const candidate = `${trimmed}${suffix}`;
    const ms = Date.parse(candidate);
    if (!Number.isFinite(ms)) {
      return { ok: false, error: "Invalid calendar date filter." };
    }
    return { ok: true, iso: new Date(ms).toISOString() };
  }

  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) {
    return { ok: false, error: "Invalid date filter format." };
  }
  return { ok: true, iso: new Date(ms).toISOString() };
}

/**
 * Serializes a D1 enquiry row for authenticated administrators.
 * Explicitly omits privacy/anti-spam hashes (`dedupe_key`, `source_ip_hash`).
 */
function serializeEnquiryRow(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    country: row.country || "Not specified",
    phone: row.phone || null,
    expedition: row.expedition || null,
    travelPeriod: row.travel_period || null,
    participants: row.participants || null,
    artInterests: parseArtInterestsSafe(row.art_interests_json),
    message: row.message || "",
    status: row.status || "new",
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
    contactedAt: row.contacted_at || null,
    reviewedAt: row.reviewed_at || null,
    reviewedByEmail: row.reviewed_by_email || null,
    adminNotes: row.admin_notes || "",
  };
}

const ENQUIRY_SELECT_COLUMNS = `
  id, name, email, country, phone, expedition, travel_period,
  participants, art_interests_json, message, status,
  created_at, updated_at, reviewed_by_email, reviewed_at,
  contacted_at, admin_notes
`;

/**
 * GET /api/admin/enquiries
 * Supports search (`q`), `status` filter, date range (`from`/`to`),
 * `sort` (`newest` | `oldest`), pagination (`page`, `pageSize`), and summary counts.
 */
async function handleListEnquiries(request, env) {
  if (!env?.DB) {
    return errorResponse(503, "Enquiry database is unavailable.", request, env, NO_STORE_HEADERS);
  }

  const url = new URL(request.url);
  const qRaw = url.searchParams.get("q") || "";
  const q = qRaw.trim();
  if (q.length > MAX_SEARCH_LENGTH) {
    return errorResponse(
      400,
      `Search query must be ${MAX_SEARCH_LENGTH} characters or fewer.`,
      request,
      env,
      NO_STORE_HEADERS
    );
  }

  const statusParam = (url.searchParams.get("status") || "all").trim().toLowerCase();
  if (statusParam !== "all" && !ALLOWED_STATUSES.has(statusParam)) {
    return errorResponse(
      400,
      "Invalid status filter. Allowed values: all, new, contacted, resolved.",
      request,
      env,
      NO_STORE_HEADERS
    );
  }

  const fromCheck = parseDateBoundary(url.searchParams.get("from"), { isEndOfDay: false });
  if (!fromCheck.ok) {
    return errorResponse(400, fromCheck.error, request, env, NO_STORE_HEADERS);
  }

  const toCheck = parseDateBoundary(url.searchParams.get("to"), { isEndOfDay: true });
  if (!toCheck.ok) {
    return errorResponse(400, toCheck.error, request, env, NO_STORE_HEADERS);
  }

  const sortParam = (url.searchParams.get("sort") || "newest").trim().toLowerCase();
  if (sortParam !== "newest" && sortParam !== "oldest") {
    return errorResponse(
      400,
      "Invalid sort order. Allowed values: newest, oldest.",
      request,
      env,
      NO_STORE_HEADERS
    );
  }

  const pageRaw = url.searchParams.get("page");
  const pageSizeRaw = url.searchParams.get("pageSize") || url.searchParams.get("limit");
  const page = pageRaw === null || pageRaw === "" ? 1 : Number(pageRaw);
  const pageSize = pageSizeRaw === null || pageSizeRaw === "" ? 20 : Number(pageSizeRaw);

  if (!Number.isInteger(page) || page < 1 || page > MAX_PAGE_NUMBER) {
    return errorResponse(
      400,
      `Page must be an integer between 1 and ${MAX_PAGE_NUMBER}.`,
      request,
      env,
      NO_STORE_HEADERS
    );
  }

  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
    return errorResponse(
      400,
      `Page size must be an integer between 1 and ${MAX_PAGE_SIZE}.`,
      request,
      env,
      NO_STORE_HEADERS
    );
  }

  const whereClauses = [];
  const whereBindings = [];

  if (statusParam !== "all") {
    whereClauses.push("status = ?");
    whereBindings.push(statusParam);
  }

  if (fromCheck.iso) {
    whereClauses.push("created_at >= ?");
    whereBindings.push(fromCheck.iso);
  }

  if (toCheck.iso) {
    whereClauses.push("created_at <= ?");
    whereBindings.push(toCheck.iso);
  }

  if (q) {
    const pattern = `%${escapeLikePattern(q.toLowerCase())}%`;
    whereClauses.push(
      `(LOWER(COALESCE(name, '')) LIKE ? ESCAPE '\\' OR ` +
        `LOWER(COALESCE(email, '')) LIKE ? ESCAPE '\\' OR ` +
        `LOWER(COALESCE(phone, '')) LIKE ? ESCAPE '\\' OR ` +
        `LOWER(COALESCE(country, '')) LIKE ? ESCAPE '\\' OR ` +
        `LOWER(COALESCE(expedition, '')) LIKE ? ESCAPE '\\' OR ` +
        `LOWER(COALESCE(message, '')) LIKE ? ESCAPE '\\')`
    );
    whereBindings.push(pattern, pattern, pattern, pattern, pattern, pattern);
  }

  const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";
  const orderDirection = sortParam === "oldest" ? "ASC" : "DESC";
  const offset = (page - 1) * pageSize;

  const [summaryRows, countRow, listRows] = await Promise.all([
    env.DB.prepare("SELECT status, COUNT(*) AS cnt FROM enquiries GROUP BY status").all(),
    env.DB.prepare(`SELECT COUNT(*) AS total FROM enquiries ${whereSql}`)
      .bind(...whereBindings)
      .first(),
    env.DB.prepare(
      `SELECT ${ENQUIRY_SELECT_COLUMNS}
       FROM enquiries
       ${whereSql}
       ORDER BY created_at ${orderDirection}, id ${orderDirection}
       LIMIT ? OFFSET ?`
    )
      .bind(...whereBindings, pageSize, offset)
      .all(),
  ]);

  const summary = { total: 0, new: 0, contacted: 0, resolved: 0 };
  for (const row of summaryRows?.results || []) {
    const count = Number(row.cnt || 0);
    summary.total += count;
    if (row.status === "new") summary.new = count;
    else if (row.status === "contacted") summary.contacted = count;
    else if (row.status === "resolved") summary.resolved = count;
  }

  const filteredTotal = Number(countRow?.total || 0);
  const totalPages = Math.max(1, Math.ceil(filteredTotal / pageSize));

  return jsonResponse(
    {
      ok: true,
      enquiries: (listRows?.results || []).map(serializeEnquiryRow),
      summary,
      pagination: {
        page,
        pageSize,
        filteredTotal,
        totalPages,
      },
    },
    { status: 200, request, env, headers: NO_STORE_HEADERS }
  );
}

/**
 * GET /api/admin/enquiries/:id
 */
async function handleGetEnquiryDetail(enquiryId, request, env) {
  if (!SAFE_ID_REGEX.test(enquiryId)) {
    return errorResponse(400, "Invalid enquiry identifier.", request, env, NO_STORE_HEADERS);
  }
  if (!env?.DB) {
    return errorResponse(503, "Enquiry database is unavailable.", request, env, NO_STORE_HEADERS);
  }

  const row = await env.DB.prepare(
    `SELECT ${ENQUIRY_SELECT_COLUMNS} FROM enquiries WHERE id = ? LIMIT 1`
  )
    .bind(enquiryId)
    .first();

  if (!row) {
    return errorResponse(404, "Enquiry record not found.", request, env, NO_STORE_HEADERS);
  }

  return jsonResponse(
    {
      ok: true,
      enquiry: serializeEnquiryRow(row),
    },
    { status: 200, request, env, headers: NO_STORE_HEADERS }
  );
}

/**
 * PATCH /api/admin/enquiries/:id
 * Updates enquiry status (`new` | `contacted` | `resolved`) and/or internal admin notes.
 * Strictly preserves original visitor-submitted message and contact fields.
 */
async function handlePatchEnquiry(enquiryId, request, env, auth) {
  if (!SAFE_ID_REGEX.test(enquiryId)) {
    return errorResponse(400, "Invalid enquiry identifier.", request, env, NO_STORE_HEADERS);
  }
  if (!env?.DB) {
    return errorResponse(503, "Enquiry database is unavailable.", request, env, NO_STORE_HEADERS);
  }

  const contentType = (request.headers.get("Content-Type") || "").toLowerCase();
  if (!contentType.startsWith("application/json")) {
    return errorResponse(415, "Content-Type must be application/json.", request, env, NO_STORE_HEADERS);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return errorResponse(400, "Invalid JSON payload.", request, env, NO_STORE_HEADERS);
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return errorResponse(400, "Request payload must be a JSON object.", request, env, NO_STORE_HEADERS);
  }

  for (const field of READ_ONLY_VISITOR_FIELDS) {
    if (body[field] !== undefined) {
      return errorResponse(
        400,
        "Original visitor-submitted enquiry fields are read-only and cannot be modified.",
        request,
        env,
        NO_STORE_HEADERS
      );
    }
  }

  const hasStatusUpdate = body.status !== undefined;
  const hasNotesUpdate = body.adminNotes !== undefined;
  if (!hasStatusUpdate && !hasNotesUpdate) {
    return errorResponse(
      400,
      "Provide a status (`new`, `contacted`, `resolved`) or internal admin notes update.",
      request,
      env,
      NO_STORE_HEADERS
    );
  }

  const existing = await env.DB.prepare(
    `SELECT ${ENQUIRY_SELECT_COLUMNS} FROM enquiries WHERE id = ? LIMIT 1`
  )
    .bind(enquiryId)
    .first();

  if (!existing) {
    return errorResponse(404, "Enquiry record not found.", request, env, NO_STORE_HEADERS);
  }

  let nextStatus = existing.status;
  if (hasStatusUpdate) {
    if (typeof body.status !== "string" || !ALLOWED_STATUSES.has(body.status.trim().toLowerCase())) {
      return errorResponse(
        400,
        "Invalid status. Allowed values are: new, contacted, resolved.",
        request,
        env,
        NO_STORE_HEADERS
      );
    }
    nextStatus = body.status.trim().toLowerCase();
  }

  let nextNotes = existing.admin_notes || null;
  if (hasNotesUpdate) {
    if (body.adminNotes !== null && typeof body.adminNotes !== "string") {
      return errorResponse(400, "Admin notes must be text.", request, env, NO_STORE_HEADERS);
    }
    const trimmedNotes = body.adminNotes === null ? "" : body.adminNotes.trim();
    if (trimmedNotes.length > MAX_NOTES_LENGTH) {
      return errorResponse(
        400,
        `Admin notes must be ${MAX_NOTES_LENGTH} characters or fewer.`,
        request,
        env,
        NO_STORE_HEADERS
      );
    }
    nextNotes = trimmedNotes || null;
  }

  const now = new Date().toISOString();
  let nextContactedAt = existing.contacted_at || null;
  if (hasStatusUpdate) {
    if (nextStatus === "contacted") {
      nextContactedAt = existing.contacted_at || now;
    } else if (nextStatus === "new") {
      nextContactedAt = null;
    }
  }

  const adminUserId = await ensureAccessAdminUser(env.DB, auth.admin);

  await env.DB.batch([
    env.DB.prepare(
      `UPDATE enquiries
       SET status = ?, admin_notes = ?, contacted_at = ?, reviewed_at = ?,
           reviewed_by_email = ?, updated_at = ?
       WHERE id = ?`
    ).bind(
      nextStatus,
      nextNotes,
      nextContactedAt,
      now,
      auth.admin.email,
      now,
      enquiryId
    ),
    env.DB.prepare(
      `INSERT INTO audit_logs (
        id, actor_id, actor_label, event_type, target, metadata_json, ip_hash, created_at
      ) VALUES (?, ?, ?, 'enquiry_updated', ?, ?, NULL, ?)`
    ).bind(
      crypto.randomUUID(),
      adminUserId,
      auth.admin.email,
      enquiryId,
      JSON.stringify({
        previousStatus: existing.status,
        nextStatus,
        notesUpdated: hasNotesUpdate,
      }),
      now
    ),
  ]);

  const updated = await env.DB.prepare(
    `SELECT ${ENQUIRY_SELECT_COLUMNS} FROM enquiries WHERE id = ? LIMIT 1`
  )
    .bind(enquiryId)
    .first();

  return jsonResponse(
    {
      ok: true,
      enquiry: serializeEnquiryRow(updated),
    },
    { status: 200, request, env, headers: NO_STORE_HEADERS }
  );
}

/**
 * DELETE /api/admin/enquiries/:id
 * Records an audit log (without visitor PII) and removes the record atomically.
 */
async function handleDeleteEnquiry(enquiryId, request, env, auth) {
  if (!SAFE_ID_REGEX.test(enquiryId)) {
    return errorResponse(400, "Invalid enquiry identifier.", request, env, NO_STORE_HEADERS);
  }
  if (!env?.DB) {
    return errorResponse(503, "Enquiry database is unavailable.", request, env, NO_STORE_HEADERS);
  }

  const existing = await env.DB.prepare(
    "SELECT id, status, created_at FROM enquiries WHERE id = ? LIMIT 1"
  )
    .bind(enquiryId)
    .first();

  if (!existing) {
    return errorResponse(404, "Enquiry record not found.", request, env, NO_STORE_HEADERS);
  }

  const now = new Date().toISOString();
  const adminUserId = await ensureAccessAdminUser(env.DB, auth.admin);

  await env.DB.batch([
    env.DB.prepare("DELETE FROM enquiries WHERE id = ?").bind(enquiryId),
    env.DB.prepare(
      `INSERT INTO audit_logs (
        id, actor_id, actor_label, event_type, target, metadata_json, ip_hash, created_at
      ) VALUES (?, ?, ?, 'enquiry_deleted', ?, ?, NULL, ?)`
    ).bind(
      crypto.randomUUID(),
      adminUserId,
      auth.admin.email,
      enquiryId,
      JSON.stringify({
        previousStatus: existing.status,
        createdAt: existing.created_at,
      }),
      now
    ),
  ]);

  return jsonResponse(
    {
      ok: true,
      deletedId: enquiryId,
    },
    { status: 200, request, env, headers: NO_STORE_HEADERS }
  );
}

/**
 * Dispatcher for `/api/admin/enquiries*`.
 */
export async function handleAdminEnquiriesRequest(pathname, request, env, auth) {
  if (pathname === "/api/admin/enquiries") {
    if (request.method === "GET") {
      return await handleListEnquiries(request, env);
    }
    return errorResponse(405, "Method not allowed", request, env, {
      ...NO_STORE_HEADERS,
      Allow: "GET, OPTIONS",
    });
  }

  const itemMatch = pathname.match(/^\/api\/admin\/enquiries\/([^/]+)$/);
  if (itemMatch) {
    const enquiryId = decodeURIComponent(itemMatch[1]);
    if (request.method === "GET") {
      return await handleGetEnquiryDetail(enquiryId, request, env);
    }
    if (request.method === "PATCH") {
      return await handlePatchEnquiry(enquiryId, request, env, auth);
    }
    if (request.method === "DELETE") {
      return await handleDeleteEnquiry(enquiryId, request, env, auth);
    }
    return errorResponse(405, "Method not allowed", request, env, {
      ...NO_STORE_HEADERS,
      Allow: "GET, PATCH, DELETE, OPTIONS",
    });
  }

  return errorResponse(404, "Admin enquiry endpoint not found.", request, env, NO_STORE_HEADERS);
}
