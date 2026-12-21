import {
  hashRequestIp,
  HashingConfigError,
  keyedHashHex,
  resolveRateLimitSecret,
} from "../utils/db.js";
import { checkAndConsumeRateLimit } from "../utils/rateLimit.js";
import { errorResponse, jsonResponse } from "../utils/response.js";

const MAX_BODY_BYTES = 16 * 1024;
const DUPLICATE_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_MAX_ATTEMPTS = 5;
const RATE_LIMIT_WINDOW_SECONDS = 15 * 60;
const RATE_LIMIT_BLOCK_SECONDS = 15 * 60;

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function normalizeSingleLine(value, maxLen) {
  if (value === null || value === undefined) return "";
  if (typeof value !== "string") return null;
  const cleaned = value.trim().replace(/\s+/g, " ");
  if (cleaned.length > maxLen) return false;
  return cleaned;
}

function normalizeMultiLine(value, maxLen) {
  if (value === null || value === undefined) return "";
  if (typeof value !== "string") return null;
  const cleaned = value.trim();
  if (cleaned.length > maxLen) return false;
  return cleaned;
}

function hasHoneypotValue(body) {
  for (const field of ["website", "company", "hp_field", "fax"]) {
    if (typeof body[field] === "string" && body[field].trim().length > 0) {
      return true;
    }
  }
  return false;
}

/**
 * Public enquiry submission endpoint (`POST /api/enquiries`).
 * Unauthenticated for public form submissions; GET and other methods are disallowed
 * so visitors can never retrieve or enumerate customer enquiries.
 */
export async function handlePublicEnquiries(request, env) {
  if (request.method !== "POST") {
    return errorResponse(405, "Method not allowed", request, env, {
      Allow: "POST, OPTIONS",
    });
  }

  if (!env?.DB) {
    return errorResponse(503, "Enquiry service is unavailable", request, env);
  }

  // Fail closed in non-development environments if the server HMAC secret is absent
  const secretCheck = resolveRateLimitSecret(env);
  if (!secretCheck.ok) {
    console.error("Enquiry endpoint unavailable: missing hashing configuration");
    return errorResponse(503, "Enquiry service is temporarily unavailable", request, env);
  }

  const contentType = (request.headers.get("Content-Type") || "").toLowerCase();
  if (!contentType.startsWith("application/json")) {
    return errorResponse(415, "Content-Type must be application/json", request, env);
  }

  const contentLengthHeader = request.headers.get("Content-Length");
  if (contentLengthHeader) {
    const parsedLength = Number(contentLengthHeader);
    if (Number.isFinite(parsedLength) && parsedLength > MAX_BODY_BYTES) {
      return errorResponse(413, "Request payload is too large", request, env);
    }
  }

  let rawText;
  try {
    rawText = await request.text();
  } catch {
    return errorResponse(400, "Unable to read request body", request, env);
  }

  const bodyBytes = new TextEncoder().encode(rawText).byteLength;
  if (bodyBytes > MAX_BODY_BYTES) {
    return errorResponse(413, "Request payload is too large", request, env);
  }

  let body;
  try {
    body = JSON.parse(rawText);
  } catch {
    return errorResponse(400, "Invalid JSON payload", request, env);
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return errorResponse(400, "Enquiry payload must be a JSON object", request, env);
  }

  // Derive keyed IP hash strictly from CF-Connecting-IP (retained only in ephemeral rate_limits)
  let ipHash;
  try {
    ipHash = await hashRequestIp(request, env);
  } catch (err) {
    if (err instanceof HashingConfigError) {
      console.error("Enquiry endpoint unavailable: hashing configuration error");
      return errorResponse(503, "Enquiry service is temporarily unavailable", request, env);
    }
    throw err;
  }

  // Enforce server-side rate limiting before processing/storing enquiry
  const rateCheck = await checkAndConsumeRateLimit(env.DB, {
    key: `enquiry:ip:${ipHash}`,
    maxAttempts: RATE_LIMIT_MAX_ATTEMPTS,
    windowSeconds: RATE_LIMIT_WINDOW_SECONDS,
    blockSeconds: RATE_LIMIT_BLOCK_SECONDS,
  });

  if (!rateCheck.allowed) {
    return errorResponse(
      429,
      "Too many enquiry submissions. Please wait before trying again.",
      request,
      env,
      { "Retry-After": String(rateCheck.retryAfterSeconds) }
    );
  }

  // Silent honeypot discard: bots filling hidden fields receive neutral success without DB insertion
  if (hasHoneypotValue(body)) {
    return jsonResponse(
      {
        ok: true,
        submitted: true,
      },
      { status: 202, request, env }
    );
  }

  const name = normalizeSingleLine(body.name, 120);
  if (name === null || name === false || name.length < 2) {
    return errorResponse(400, "Please provide a valid name (2-120 characters)", request, env);
  }

  const emailRaw = normalizeSingleLine(body.email, 254);
  const email = typeof emailRaw === "string" ? emailRaw.toLowerCase() : emailRaw;
  if (!email || !EMAIL_REGEX.test(email)) {
    return errorResponse(400, "Please provide a valid email address", request, env);
  }

  const phone = normalizeSingleLine(body.phone, 40);
  if (phone === null || phone === false) {
    return errorResponse(400, "Phone number must be 40 characters or fewer", request, env);
  }

  const country = normalizeSingleLine(body.country, 80);
  if (country === null || country === false) {
    return errorResponse(400, "Country must be 80 characters or fewer", request, env);
  }

  const expedition = normalizeSingleLine(body.expedition, 160);
  if (expedition === null || expedition === false) {
    return errorResponse(400, "Expedition must be 160 characters or fewer", request, env);
  }

  const travelPeriod = normalizeSingleLine(body.travelPeriod, 80);
  if (travelPeriod === null || travelPeriod === false) {
    return errorResponse(400, "Travel period must be 80 characters or fewer", request, env);
  }

  const participants = normalizeSingleLine(body.participants, 60);
  if (participants === null || participants === false) {
    return errorResponse(400, "Participants field must be 60 characters or fewer", request, env);
  }

  const message = normalizeMultiLine(body.message, 3000);
  if (message === null || message === false) {
    return errorResponse(400, "Message must be 3000 characters or fewer", request, env);
  }

  let artInterests = [];
  if (body.artInterests !== undefined && body.artInterests !== null) {
    if (!Array.isArray(body.artInterests) || body.artInterests.length > 12) {
      return errorResponse(400, "Art interests must be a list of up to 12 items", request, env);
    }
    for (const item of body.artInterests) {
      const normalizedItem = normalizeSingleLine(item, 60);
      if (!normalizedItem) {
        return errorResponse(400, "Each art interest must be a short text value", request, env);
      }
      artInterests.push(normalizedItem);
    }
  }

  // Short-window duplicate-submission check using consistent keyed HMAC secret
  const dedupeKey = await keyedHashHex(
    `${email}|${expedition}|${message.toLowerCase()}`,
    secretCheck.secret
  );
  const windowCutoff = new Date(Date.now() - DUPLICATE_WINDOW_MS).toISOString();

  const existingDuplicate = await env.DB.prepare(
    "SELECT id FROM enquiries WHERE dedupe_key = ? AND created_at >= ? LIMIT 1"
  )
    .bind(dedupeKey, windowCutoff)
    .first();

  if (existingDuplicate?.id) {
    return errorResponse(
      409,
      "This enquiry was already received recently. Thank you for reaching out.",
      request,
      env
    );
  }

  const enquiryId = crypto.randomUUID();
  const nowIso = new Date().toISOString();

  // Do not store source_ip_hash on new enquiry records (keep column NULL for compatibility)
  await env.DB.prepare(
    `INSERT INTO enquiries (
      id, name, email, country, phone, expedition, travel_period,
      participants, art_interests_json, message, status,
      created_at, updated_at, dedupe_key, source_ip_hash
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?, NULL)`
  )
    .bind(
      enquiryId,
      name,
      email,
      country || "Not specified",
      phone || null,
      expedition || null,
      travelPeriod || null,
      participants || null,
      JSON.stringify(artInterests),
      message || null,
      nowIso,
      nowIso,
      dedupeKey
    )
    .run();

  // Do not store ip_hash on new audit log records
  await env.DB.prepare(
    `INSERT INTO audit_logs (
      id, actor_id, actor_label, event_type, target, metadata_json, ip_hash, created_at
    ) VALUES (?, NULL, 'public', 'enquiry_submitted', ?, NULL, NULL, ?)`
  )
    .bind(crypto.randomUUID(), enquiryId, nowIso)
    .run();

  return jsonResponse(
    {
      ok: true,
      submitted: true,
      id: enquiryId,
      createdAt: nowIso,
    },
    { status: 201, request, env }
  );
}
