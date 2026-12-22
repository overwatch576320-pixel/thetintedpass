import { isOriginAllowed } from "../utils/cors.js";
import { hashRequestIp, keyedHashHex, resolveRateLimitSecret } from "../utils/db.js";
import { checkAndConsumeRateLimit } from "../utils/rateLimit.js";
import { errorResponse, jsonResponse } from "../utils/response.js";

const MAX_BODY_BYTES = 2048;
const RATE_LIMIT_MAX_EVENTS = 60;
const RATE_LIMIT_WINDOW_SECONDS = 60;
const RETENTION_DAYS = 365;

const BOT_UA_REGEX =
  /bot|crawl|spider|slurp|mediapartners|bingpreview|facebookexternalhit|whatsapp|telegrambot|lighthouse|headlesschrome|prerender/i;

function normalizePagePath(rawPath) {
  if (typeof rawPath !== "string") return "/";
  const trimmed = rawPath.split("?")[0].split("#")[0].trim();
  if (!trimmed.startsWith("/")) return "/";
  const collapsed = trimmed.replace(/\/+/g, "/");
  if (collapsed.length > 1 && collapsed.endsWith("/")) {
    return collapsed.slice(0, -1).slice(0, 160);
  }
  return collapsed.slice(0, 160) || "/";
}

function normalizeReferrerHost(rawReferrer) {
  if (typeof rawReferrer !== "string" || !rawReferrer.trim()) return "direct";
  try {
    const parsed = new URL(rawReferrer.trim());
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    if (!host || host === "thetintedpass.in" || host === "localhost" || host === "127.0.0.1") {
      return "direct";
    }
    return host.slice(0, 120);
  } catch {
    return "direct";
  }
}

function detectDeviceType(userAgent = "") {
  const ua = String(userAgent || "");
  if (/ipad|tablet|playbook|silk|(android(?!.*mobi))/i.test(ua)) {
    return "tablet";
  }
  if (/mobi|iphone|ipod|android.*mobile|windows phone|blackberry/i.test(ua)) {
    return "mobile";
  }
  return "desktop";
}

function normalizeCountryCode(cfCountry) {
  if (typeof cfCountry !== "string") return "Unknown";
  const cleaned = cfCountry.trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(cleaned) && cleaned !== "XX" && cleaned !== "T1") {
    return cleaned;
  }
  return "Unknown";
}

function normalizeCity(cfCity) {
  if (typeof cfCity !== "string") return null;
  const cleaned = cfCity.trim().slice(0, 80);
  return cleaned || null;
}

function shouldPruneOldViews() {
  const b = new Uint8Array(1);
  crypto.getRandomValues(b);
  return b[0] < 3; // ~1.2% probability
}

/**
 * First-party privacy-respecting pageview collector (`POST /api/analytics/pageview`).
 * - Captures Edge-detected country/city (`request.cf`) without storing raw IPs or cookies.
 * - Uses a daily-rotating HMAC digest for `visitor_day_key` (cannot track visitors across days).
 * - Excludes `/admin` routes and common search/preview bots.
 */
export async function handlePublicAnalytics(request, env) {
  if (request.method !== "POST") {
    return errorResponse(405, "Method not allowed", request, env, {
      Allow: "POST, OPTIONS",
    });
  }

  const origin = request.headers.get("Origin");
  if (origin && !isOriginAllowed(origin, env)) {
    return errorResponse(403, "Origin not allowed", request, env);
  }

  if (!env?.DB) {
    return jsonResponse({ ok: false, skipped: true }, { status: 202, request, env });
  }

  const secretCheck = resolveRateLimitSecret(env);
  if (!secretCheck.ok) {
    return jsonResponse({ ok: false, skipped: true }, { status: 202, request, env });
  }

  const ua = request.headers.get("User-Agent") || "";
  if (BOT_UA_REGEX.test(ua)) {
    return jsonResponse({ ok: true, ignored: true }, { status: 200, request, env });
  }

  const contentLengthHeader = request.headers.get("Content-Length");
  if (contentLengthHeader) {
    const len = Number(contentLengthHeader);
    if (Number.isFinite(len) && len > MAX_BODY_BYTES) {
      return errorResponse(413, "Payload too large", request, env);
    }
  }

  let body;
  try {
    const rawText = await request.text();
    if (!rawText || rawText.length > MAX_BODY_BYTES) {
      return errorResponse(400, "Invalid analytics payload", request, env);
    }
    body = JSON.parse(rawText);
  } catch {
    return errorResponse(400, "Malformed JSON payload", request, env);
  }

  const path = normalizePagePath(body?.path);
  if (path === "/admin" || path.startsWith("/admin/")) {
    return jsonResponse({ ok: true, ignored: true }, { status: 200, request, env });
  }

  const ipHash = await hashRequestIp(request, env);
  const rateLimit = await checkAndConsumeRateLimit(env.DB, {
    key: `pv:${ipHash}`,
    maxAttempts: RATE_LIMIT_MAX_EVENTS,
    windowSeconds: RATE_LIMIT_WINDOW_SECONDS,
    blockSeconds: RATE_LIMIT_WINDOW_SECONDS,
  });

  if (!rateLimit.allowed) {
    return jsonResponse({ ok: true, rateLimited: true }, { status: 202, request, env });
  }

  const nowIso = new Date().toISOString();
  const utcDay = nowIso.slice(0, 10);
  const dailyVisitorDigest = await keyedHashHex(
    `${utcDay}|${ipHash}|${ua.slice(0, 80)}`,
    secretCheck.secret
  );
  const visitorDayKey = `${utcDay}:${dailyVisitorDigest.slice(0, 24)}`;

  const country = normalizeCountryCode(request.cf?.country);
  const city = normalizeCity(request.cf?.city);
  const referrerHost = normalizeReferrerHost(body?.referrer);
  const deviceType = detectDeviceType(ua);

  try {
    await env.DB.prepare(
      `INSERT INTO page_views (
        id, path, country, city, referrer_host, device_type, visitor_day_key, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        crypto.randomUUID(),
        path,
        country,
        city,
        referrerHost,
        deviceType,
        visitorDayKey,
        nowIso
      )
      .run();

    if (shouldPruneOldViews()) {
      const cutoff = new Date(Date.now() - RETENTION_DAYS * 86400 * 1000).toISOString();
      await env.DB.prepare("DELETE FROM page_views WHERE created_at < ?").bind(cutoff).run();
    }
  } catch {
    // Non-blocking: missing table before migration or transient D1 busy error never breaks visitor browsing
    return jsonResponse({ ok: false, skipped: true }, { status: 202, request, env });
  }

  return jsonResponse({ ok: true, recorded: true }, { status: 201, request, env });
}
