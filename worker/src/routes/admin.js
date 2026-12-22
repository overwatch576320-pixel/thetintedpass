import { isPlausibleEmail, requireAdmin } from "../middleware/requireAdmin.js";
import { isOriginAllowed } from "../utils/cors.js";
import { keyedHashHex, resolveRateLimitSecret, hashRequestIp } from "../utils/db.js";
import { isBootstrapCodeValid, isMfaKeyValid } from "../utils/mfa.js";
import {
  parsePasswordHash,
  runDummyPasswordWork,
  timingSafeEqualStrings,
  verifyPasswordHash,
} from "../utils/password.js";
import { checkAndConsumeRateLimit, resetRateLimit } from "../utils/rateLimit.js";
import { errorResponse, jsonResponse } from "../utils/response.js";
import {
  buildClearedAdminSessionCookie,
  findAdminUserByEmail,
  parseSessionCookie,
  revokeAdminSessionByToken,
  rotateSessionCsrfToken,
  syncAdminUserRecord,
  verifySessionCsrfHeader,
} from "../utils/sessionAuth.js";
import {
  handleGetAdminContent,
  handlePostAdminPublish,
  handlePutAdminContent,
} from "./adminContent.js";
import { handleGetAdminAnalytics } from "./adminAnalytics.js";
import { handleAdminEnquiriesRequest } from "./adminEnquiries.js";
import { handleAdminMediaRequest } from "./adminMedia.js";
import {
  createPreAuthMfaChallenge,
  handleProtectedAdminMfaRequest,
  handlePublicMfaAuthRequest,
} from "./adminMfa.js";
import {
  handleGetAdminSketchbook,
  handlePostAdminSketchbookPublish,
  handlePutAdminSketchbook,
} from "./adminSketchbook.js";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const MAX_LOGIN_BODY_BYTES = 4096;
const LOGIN_IP_MAX_ATTEMPTS = 10;
const LOGIN_ACCT_MAX_ATTEMPTS = 5;
const LOGIN_WINDOW_SECONDS = 15 * 60;
const LOGIN_IP_BLOCK_SECONDS = 15 * 60;
const LOGIN_ACCT_BASE_BLOCK_SECONDS = 5 * 60;
const LOGIN_ACCT_MAX_BLOCK_SECONDS = 15 * 60;

async function recordAuthAudit(db, { actorId = null, actorLabel = null, eventType, target = "admin_session", metadata = null }) {
  if (!db) return;
  try {
    await db
      .prepare(
        `INSERT INTO audit_logs (
          id, actor_id, actor_label, event_type, target, metadata_json, ip_hash, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`
      )
      .bind(
        crypto.randomUUID(),
        actorId,
        actorLabel,
        eventType,
        target,
        metadata ? JSON.stringify(metadata) : null,
        new Date().toISOString()
      )
      .run();
  } catch {
    // Audit logging failures must not alter auth failure safety or leak errors
  }
}

async function handleAdminLogin(request, env) {
  if (request.method !== "POST") {
    return errorResponse(405, "Method not allowed", request, env, {
      Allow: "POST, OPTIONS",
    });
  }

  const origin = request.headers.get("Origin");
  if (!origin || !isOriginAllowed(origin, env)) {
    return errorResponse(403, "Origin not allowed", request, env);
  }

  const configuredEmail =
    typeof env?.ADMIN_EMAIL === "string" ? env.ADMIN_EMAIL.trim().toLowerCase() : "";
  const parsedHash = parsePasswordHash(env?.ADMIN_PASSWORD_HASH);
  const pepper = typeof env?.ADMIN_PASSWORD_PEPPER === "string" ? env.ADMIN_PASSWORD_PEPPER.trim() : "";
  const mfaKey = typeof env?.MFA_ENCRYPTION_KEY === "string" ? env.MFA_ENCRYPTION_KEY.trim() : "";
  const rateSecret = resolveRateLimitSecret(env);

  if (
    !env?.DB ||
    !isPlausibleEmail(configuredEmail) ||
    !parsedHash ||
    (parsedHash.algo === "pbkdf2-sha256-pepper-v1" && !pepper) ||
    !isMfaKeyValid(mfaKey) ||
    !rateSecret.ok
  ) {
    return errorResponse(503, "Administrator authentication is not configured", request, env);
  }

  const isDevEnvironment = env?.ENVIRONMENT === "development";
  if (!isDevEnvironment) {
    const provisioned = await findAdminUserByEmail(env.DB, configuredEmail);
    if (!provisioned) {
      return errorResponse(503, "Administrator account has not been provisioned yet", request, env);
    }
  }

  const contentType = (request.headers.get("Content-Type") || "").toLowerCase();
  if (!contentType.startsWith("application/json")) {
    return errorResponse(415, "Content-Type must be application/json", request, env);
  }

  const contentLengthHeader = request.headers.get("Content-Length");
  if (contentLengthHeader) {
    const parsedLength = Number(contentLengthHeader);
    if (Number.isFinite(parsedLength) && parsedLength > MAX_LOGIN_BODY_BYTES) {
      return errorResponse(413, "Request payload is too large", request, env);
    }
  }

  let rawBody;
  try {
    rawBody = await request.text();
  } catch {
    return errorResponse(400, "Unable to read login request body", request, env);
  }

  if (new TextEncoder().encode(rawBody).byteLength > MAX_LOGIN_BODY_BYTES) {
    return errorResponse(413, "Request payload is too large", request, env);
  }

  let body;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return errorResponse(400, "Invalid JSON payload", request, env);
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return errorResponse(400, "Login payload must be a JSON object", request, env);
  }

  const rawEmail = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const rawPassword = typeof body.password === "string" ? body.password : "";

  if (!isPlausibleEmail(rawEmail) || !rawPassword || rawPassword.length > 256) {
    return errorResponse(400, "Please enter a valid email address and password.", request, env);
  }

  const [ipHash, acctHash] = await Promise.all([
    hashRequestIp(request, env),
    keyedHashHex(`acct:${rawEmail}`, rateSecret.secret),
  ]);

  const ipLimitKey = `login:ip:${ipHash}`;
  const acctLimitKey = `login:acct:${acctHash}`;

  const ipLimit = await checkAndConsumeRateLimit(env.DB, {
    key: ipLimitKey,
    maxAttempts: LOGIN_IP_MAX_ATTEMPTS,
    windowSeconds: LOGIN_WINDOW_SECONDS,
    blockSeconds: LOGIN_IP_BLOCK_SECONDS,
  });

  if (!ipLimit.allowed) {
    return errorResponse(
      429,
      `Too many sign-in attempts. Please wait ${ipLimit.retryAfterSeconds} seconds before trying again.`,
      request,
      env,
      { "Retry-After": String(ipLimit.retryAfterSeconds) }
    );
  }

  // Temporary escalating throttle (capped at 15 min, never permanent lockout)
  const acctLimit = await checkAndConsumeRateLimit(env.DB, {
    key: acctLimitKey,
    maxAttempts: LOGIN_ACCT_MAX_ATTEMPTS,
    windowSeconds: LOGIN_WINDOW_SECONDS,
    blockSeconds: LOGIN_ACCT_MAX_BLOCK_SECONDS,
  });

  if (!acctLimit.allowed) {
    const clampedRetry = Math.min(LOGIN_ACCT_MAX_BLOCK_SECONDS, Math.max(LOGIN_ACCT_BASE_BLOCK_SECONDS, acctLimit.retryAfterSeconds));
    return errorResponse(
      429,
      `Too many sign-in attempts. Please wait ${acctLimit.retryAfterSeconds} seconds before trying again.`,
      request,
      env,
      { "Retry-After": String(Math.min(clampedRetry, acctLimit.retryAfterSeconds)) }
    );
  }

  // Constant-work email + password check prevents account enumeration
  const emailMatches = await timingSafeEqualStrings(rawEmail, configuredEmail);
  let passwordMatches = false;
  if (emailMatches) {
    passwordMatches = await verifyPasswordHash(rawPassword, env.ADMIN_PASSWORD_HASH, { pepper });
  } else {
    await runDummyPasswordWork(rawPassword);
  }

  if (!emailMatches || !passwordMatches) {
    await recordAuthAudit(env.DB, {
      actorLabel: "unauthenticated",
      eventType: "admin_login_failed",
      metadata: { reason: "invalid_credentials" },
    });
    return errorResponse(401, "Invalid email or password.", request, env);
  }

  // Clear rate-limit counters cleanly after verified login
  await Promise.all([
    resetRateLimit(env.DB, ipLimitKey),
    resetRateLimit(env.DB, acctLimitKey),
  ]);

  const user = await syncAdminUserRecord(env.DB, {
    email: configuredEmail,
    passwordHashMeta: parsedHash,
    allowAutoCreate: isDevEnvironment,
  });

  if (!user || !user.isActive) {
    return errorResponse(403, "Administrator account is disabled or unprovisioned.", request, env);
  }

  // Never grant a session or set a session cookie on password verification alone.
  // Require either initial TOTP enrollment (gated by MFA_BOOTSTRAP_CODE) or a valid TOTP / recovery-code challenge.
  if (!user.mfaEnabled) {
    if (!isBootstrapCodeValid(env?.MFA_BOOTSTRAP_CODE)) {
      return errorResponse(503, "Initial MFA bootstrap authorization is not configured on the backend.", request, env);
    }
    const enroll = await createPreAuthMfaChallenge(env.DB, { user, purpose: "enroll" }, mfaKey);
    await recordAuthAudit(env.DB, {
      actorId: user.id,
      actorLabel: user.email,
      eventType: "admin_login_mfa_enrollment_required",
    });
    return jsonResponse(
      {
        ok: true,
        authenticated: false,
        mfaRequired: true,
        mfaEnrollmentRequired: true,
        bootstrapRequired: true,
        enrollmentToken: enroll.token,
        expiresAt: enroll.expiresAt,
      },
      { status: 200, request, env }
    );
  }

  const challenge = await createPreAuthMfaChallenge(env.DB, { user, purpose: "login" }, mfaKey);
  await recordAuthAudit(env.DB, {
    actorId: user.id,
    actorLabel: user.email,
    eventType: "admin_login_mfa_challenge_issued",
  });

  return jsonResponse(
    {
      ok: true,
      authenticated: false,
      mfaRequired: true,
      mfaEnrollmentRequired: false,
      challengeToken: challenge.token,
      expiresAt: challenge.expiresAt,
    },
    { status: 200, request, env }
  );
}

async function handleAdminLogout(request, env) {
  if (request.method !== "POST") {
    return errorResponse(405, "Method not allowed", request, env, {
      Allow: "POST, OPTIONS",
    });
  }

  const origin = request.headers.get("Origin");
  if (!origin || !isOriginAllowed(origin, env)) {
    return errorResponse(403, "Origin not allowed", request, env);
  }

  const rawToken = parseSessionCookie(request);
  if (rawToken && env?.DB) {
    const revoked = await revokeAdminSessionByToken(env.DB, rawToken);
    if (revoked) {
      await recordAuthAudit(env.DB, {
        actorLabel: typeof env?.ADMIN_EMAIL === "string" ? env.ADMIN_EMAIL.trim().toLowerCase() : null,
        eventType: "admin_logout",
      });
    }
  }

  return jsonResponse(
    {
      ok: true,
      authenticated: false,
    },
    {
      status: 200,
      request,
      env,
      headers: {
        "Set-Cookie": buildClearedAdminSessionCookie(request, env),
      },
    }
  );
}

/**
 * Handles all requests under `/api/admin/*`.
 * Public-facing auth entrypoints (`/api/admin/auth/login`, `/api/admin/auth/logout`)
 * enforce Origin/JSON/throttling directly; every other route requires a valid D1 session
 * cookie + Origin validation + bound `X-CSRF-Token` verification on mutations.
 */
export async function handleAdminRequest(pathname, request, env) {
  if (pathname === "/api/admin/auth/login") {
    return await handleAdminLogin(request, env);
  }

  if (pathname.startsWith("/api/admin/auth/mfa/")) {
    return await handlePublicMfaAuthRequest(pathname, request, env);
  }

  if (pathname === "/api/admin/auth/logout") {
    return await handleAdminLogout(request, env);
  }

  const auth = await requireAdmin(request, env);
  if (!auth.ok) {
    return auth.response;
  }

  if (MUTATING_METHODS.has(request.method)) {
    const origin = request.headers.get("Origin");
    if (!origin || !isOriginAllowed(origin, env)) {
      return errorResponse(403, "Origin not allowed", request, env);
    }

    const csrfValid = await verifySessionCsrfHeader(request, auth.session?.csrfTokenHash);
    if (!csrfValid) {
      return errorResponse(403, "Invalid or missing CSRF token", request, env);
    }
  }

  if (pathname === "/api/admin/session") {
    if (request.method !== "GET") {
      return errorResponse(405, "Method not allowed", request, env, {
        Allow: "GET, OPTIONS",
      });
    }

    const csrfToken = await rotateSessionCsrfToken(env.DB, auth.session.idHash);

    return jsonResponse(
      {
        ok: true,
        authenticated: true,
        role: "admin",
        admin: {
          email: auth.admin.email,
          name: auth.admin.name,
        },
        csrfToken,
        expiresAt: auth.session.expiresAt,
        mfaEnabled: true,
        recoveryCodesAcknowledged: Boolean(auth.admin.recoveryCodesAcknowledged),
      },
      { status: 200, request, env }
    );
  }

  if (pathname.startsWith("/api/admin/mfa/")) {
    return await handleProtectedAdminMfaRequest(pathname, request, env, auth);
  }

  if (pathname === "/api/admin/content") {
    if (request.method === "GET") {
      return await handleGetAdminContent(request, env);
    }
    if (request.method === "PUT") {
      return await handlePutAdminContent(request, env, auth);
    }
    return errorResponse(405, "Method not allowed", request, env, {
      Allow: "GET, PUT, OPTIONS",
    });
  }

  if (pathname === "/api/admin/publish") {
    if (request.method === "POST") {
      return await handlePostAdminPublish(request, env, auth);
    }
    return errorResponse(405, "Method not allowed", request, env, {
      Allow: "POST, OPTIONS",
    });
  }

  if (pathname === "/api/admin/media" || pathname.startsWith("/api/admin/media/")) {
    return await handleAdminMediaRequest(pathname, request, env, auth);
  }

  if (pathname === "/api/admin/enquiries" || pathname.startsWith("/api/admin/enquiries/")) {
    return await handleAdminEnquiriesRequest(pathname, request, env, auth);
  }

  if (pathname === "/api/admin/analytics") {
    return await handleGetAdminAnalytics(request, env);
  }

  if (pathname === "/api/admin/sketchbook") {
    if (request.method === "GET") {
      return await handleGetAdminSketchbook(request, env);
    }
    if (request.method === "PUT") {
      return await handlePutAdminSketchbook(request, env, auth);
    }
    return errorResponse(405, "Method not allowed", request, env, {
      Allow: "GET, PUT, OPTIONS",
    });
  }

  if (pathname === "/api/admin/sketchbook/publish") {
    if (request.method === "POST") {
      return await handlePostAdminSketchbookPublish(request, env, auth);
    }
    return errorResponse(405, "Method not allowed", request, env, {
      Allow: "POST, OPTIONS",
    });
  }

  return errorResponse(404, "Admin endpoint not found", request, env);
}
