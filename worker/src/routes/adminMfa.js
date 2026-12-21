import { isPlausibleEmail } from "../middleware/requireAdmin.js";
import { isOriginAllowed } from "../utils/cors.js";
import { hashRequestIp, keyedHashHex, resolveRateLimitSecret, sha256Hex } from "../utils/db.js";
import {
  MFA_CHALLENGE_MAX_ATTEMPTS,
  MFA_CHALLENGE_TTL_SECONDS,
  MFA_ENROLL_TTL_SECONDS,
  buildOtpauthUri,
  decryptTotpSecret,
  encryptTotpSecret,
  formatManualTotpKey,
  generateRecoveryCodes,
  generateTotpSecretBase32,
  getRecoveryCodeStats,
  isBootstrapCodeValid,
  isMfaKeyValid,
  isPlausibleRecoveryCodeFormat,
  issueSignedMfaToken,
  markRecoveryCodesAcknowledgedJson,
  verifyAndConsumeRecoveryCode,
  verifySignedMfaToken,
  verifyTotpCode,
} from "../utils/mfa.js";
import { parsePasswordHash, timingSafeEqualStrings, verifyPasswordHash } from "../utils/password.js";
import { checkAndConsumeRateLimit, resetRateLimit } from "../utils/rateLimit.js";
import { errorResponse, jsonResponse } from "../utils/response.js";
import {
  buildAdminSessionCookie,
  buildClearedAdminSessionCookie,
  createAdminSession,
} from "../utils/sessionAuth.js";
import { renderQrCodeSvg } from "../utils/qrSvg.js";

const MAX_MFA_BODY_BYTES = 4096;
const MFA_IP_MAX_ATTEMPTS = 10;
const MFA_ACCT_MAX_ATTEMPTS = 5;
const MFA_ENROLL_START_MAX_ATTEMPTS = 10;
const MFA_BOOTSTRAP_MAX_ATTEMPTS = 5;
const MFA_WINDOW_SECONDS = 15 * 60;
const MFA_BLOCK_SECONDS = 15 * 60;
const TOTP_STEP_LOCK_TTL_SECONDS = 120;

export async function recordMfaAudit(
  db,
  { actorId = null, actorLabel = null, eventType, target = "admin_mfa", metadata = null }
) {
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
    // Audit logging failures must never expose secrets or break error handling
  }
}

async function parseJsonRequestBody(request, env, maxBytes = MAX_MFA_BODY_BYTES) {
  const contentType = (request.headers.get("Content-Type") || "").toLowerCase();
  if (!contentType.startsWith("application/json")) {
    return { ok: false, response: errorResponse(415, "Content-Type must be application/json", request, env) };
  }

  const contentLengthHeader = request.headers.get("Content-Length");
  if (contentLengthHeader) {
    const parsedLength = Number(contentLengthHeader);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      return { ok: false, response: errorResponse(413, "Request payload is too large", request, env) };
    }
  }

  let rawBody;
  try {
    rawBody = await request.text();
  } catch {
    return { ok: false, response: errorResponse(400, "Unable to read request body", request, env) };
  }

  if (new TextEncoder().encode(rawBody).byteLength > maxBytes) {
    return { ok: false, response: errorResponse(413, "Request payload is too large", request, env) };
  }

  let body;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return { ok: false, response: errorResponse(400, "Invalid JSON payload", request, env) };
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, response: errorResponse(400, "Request payload must be a JSON object", request, env) };
  }

  return { ok: true, body };
}

function getMfaEnvConfig(env) {
  const configuredEmail =
    typeof env?.ADMIN_EMAIL === "string" ? env.ADMIN_EMAIL.trim().toLowerCase() : "";
  const parsedHash = parsePasswordHash(env?.ADMIN_PASSWORD_HASH);
  const pepper = typeof env?.ADMIN_PASSWORD_PEPPER === "string" ? env.ADMIN_PASSWORD_PEPPER.trim() : "";
  const mfaKey = typeof env?.MFA_ENCRYPTION_KEY === "string" ? env.MFA_ENCRYPTION_KEY.trim() : "";
  const bootstrapCode =
    typeof env?.MFA_BOOTSTRAP_CODE === "string" ? env.MFA_BOOTSTRAP_CODE.trim() : "";
  const rateSecret = resolveRateLimitSecret(env);

  const valid =
    Boolean(env?.DB) &&
    isPlausibleEmail(configuredEmail) &&
    Boolean(parsedHash) &&
    (parsedHash?.algo !== "pbkdf2-sha256-pepper-v1" || Boolean(pepper)) &&
    isMfaKeyValid(mfaKey) &&
    rateSecret.ok;

  return {
    valid,
    configuredEmail,
    parsedHash,
    pepper,
    mfaKey,
    bootstrapCode,
    bootstrapConfigured: isBootstrapCodeValid(bootstrapCode),
    rateSecret,
  };
}

async function fetchAdminRecordByEmail(db, email) {
  const row = await db
    .prepare(
      `SELECT id, email, display_name, role, token_version, is_active,
              mfa_enabled, totp_secret_enc, recovery_codes_hash
       FROM admin_users WHERE email = ? LIMIT 1`
    )
    .bind(email)
    .first();

  if (!row?.id) return null;
  return {
    id: row.id,
    email: String(row.email || "").trim().toLowerCase(),
    displayName: row.display_name || "Atelier Administrator",
    role: row.role || "admin",
    tokenVersion: Number(row.token_version || 1),
    isActive: Number(row.is_active) === 1,
    mfaEnabled: Number(row.mfa_enabled) === 1,
    totpSecretEnc: row.totp_secret_enc || null,
    recoveryCodesHash: row.recovery_codes_hash || null,
  };
}

async function checkScopedRateLimits(
  request,
  env,
  { scope, email, rateSecret, ipMax = MFA_IP_MAX_ATTEMPTS, acctMax = MFA_ACCT_MAX_ATTEMPTS }
) {
  const [ipHash, acctHash] = await Promise.all([
    hashRequestIp(request, env),
    keyedHashHex(`${scope}-acct:${email}`, rateSecret.secret),
  ]);
  const ipLimitKey = `${scope}:ip:${ipHash}`;
  const acctLimitKey = `${scope}:acct:${acctHash}`;

  const ipLimit = await checkAndConsumeRateLimit(env.DB, {
    key: ipLimitKey,
    maxAttempts: ipMax,
    windowSeconds: MFA_WINDOW_SECONDS,
    blockSeconds: MFA_BLOCK_SECONDS,
  });

  if (!ipLimit.allowed) {
    return {
      allowed: false,
      response: errorResponse(
        429,
        `Too many verification attempts. Please wait ${ipLimit.retryAfterSeconds} seconds before trying again.`,
        request,
        env,
        { "Retry-After": String(ipLimit.retryAfterSeconds) }
      ),
    };
  }

  const acctLimit = await checkAndConsumeRateLimit(env.DB, {
    key: acctLimitKey,
    maxAttempts: acctMax,
    windowSeconds: MFA_WINDOW_SECONDS,
    blockSeconds: MFA_BLOCK_SECONDS,
  });

  if (!acctLimit.allowed) {
    return {
      allowed: false,
      response: errorResponse(
        429,
        `Too many verification attempts. Please wait ${acctLimit.retryAfterSeconds} seconds before trying again.`,
        request,
        env,
        { "Retry-After": String(acctLimit.retryAfterSeconds) }
      ),
    };
  }

  return { allowed: true, ipLimitKey, acctLimitKey };
}

async function verifyBootstrapAuthorization(request, env, cfg, suppliedBootstrap, user) {
  if (!cfg.bootstrapConfigured) {
    return {
      ok: false,
      response: errorResponse(
        503,
        "Initial MFA bootstrap authorization is not configured on the backend.",
        request,
        env
      ),
    };
  }

  const bootLimit = await checkScopedRateLimits(request, env, {
    scope: "mfa-boot",
    email: cfg.configuredEmail,
    rateSecret: cfg.rateSecret,
    ipMax: MFA_IP_MAX_ATTEMPTS,
    acctMax: MFA_BOOTSTRAP_MAX_ATTEMPTS,
  });
  if (!bootLimit.allowed) {
    return { ok: false, response: bootLimit.response };
  }

  const trimmedSupplied = typeof suppliedBootstrap === "string" ? suppliedBootstrap.trim() : "";
  const matches = trimmedSupplied
    ? await timingSafeEqualStrings(trimmedSupplied, cfg.bootstrapCode)
    : false;

  if (!matches) {
    await recordMfaAudit(env.DB, {
      actorId: user?.id || null,
      actorLabel: user?.email || cfg.configuredEmail,
      eventType: "admin_mfa_bootstrap_failed",
      metadata: { reason: "invalid_bootstrap_code" },
    });
    return {
      ok: false,
      response: errorResponse(401, "Invalid bootstrap authorization code.", request, env),
    };
  }

  const bootstrapHash = await sha256Hex(cfg.bootstrapCode);
  const bootstrapUsedKey = `mfa:boot-used:${bootstrapHash}`;
  const usedRow = await env.DB
    .prepare("SELECT key FROM rate_limits WHERE key = ? LIMIT 1")
    .bind(bootstrapUsedKey)
    .first();

  if (usedRow) {
    await recordMfaAudit(env.DB, {
      actorId: user?.id || null,
      actorLabel: user?.email || cfg.configuredEmail,
      eventType: "admin_mfa_bootstrap_failed",
      metadata: { reason: "bootstrap_already_consumed" },
    });
    return {
      ok: false,
      response: errorResponse(
        403,
        "This bootstrap authorization code has already been consumed. Configure a new MFA_BOOTSTRAP_CODE to re-enroll.",
        request,
        env
      ),
    };
  }

  await Promise.all([
    resetRateLimit(env.DB, bootLimit.ipLimitKey),
    resetRateLimit(env.DB, bootLimit.acctLimitKey),
  ]);

  return { ok: true, bootstrapUsedKey };
}

export async function createPreAuthMfaChallenge(db, { user, purpose }, mfaKey) {
  const ttlSeconds = purpose === "enroll" ? MFA_ENROLL_TTL_SECONDS : MFA_CHALLENGE_TTL_SECONDS;
  const issued = await issueSignedMfaToken(
    {
      purpose,
      userId: user.id,
      tokenVersion: user.tokenVersion,
      ttlSeconds,
    },
    mfaKey
  );
  const nowIso = new Date().toISOString();
  const key = `mfa:${purpose}:${issued.tokenIdHash}`;

  await db
    .prepare(
      `INSERT INTO rate_limits (key, attempts, window_started_at, window_reset_at, locked_until)
       VALUES (?, 0, ?, ?, NULL)
       ON CONFLICT(key) DO UPDATE SET
         attempts = 0,
         window_started_at = excluded.window_started_at,
         window_reset_at = excluded.window_reset_at,
         locked_until = NULL`
    )
    .bind(key, nowIso, issued.expiresAt)
    .run();

  return {
    token: issued.token,
    expiresAt: issued.expiresAt,
  };
}

async function validatePreAuthTokenRecord(db, key, nowIso) {
  const row = await db
    .prepare(
      "SELECT key, attempts, window_reset_at, locked_until FROM rate_limits WHERE key = ? LIMIT 1"
    )
    .bind(key)
    .first();

  if (!row || row.locked_until) {
    return { ok: false, reason: "missing_or_used" };
  }
  if (!row.window_reset_at || Date.parse(row.window_reset_at) <= Date.parse(nowIso)) {
    return { ok: false, reason: "expired" };
  }
  if (Number(row.attempts || 0) >= MFA_CHALLENGE_MAX_ATTEMPTS) {
    return { ok: false, reason: "exhausted" };
  }
  return { ok: true };
}

async function incrementPreAuthChallengeAttempt(db, key, nowIso) {
  const res = await db
    .prepare(
      `UPDATE rate_limits
       SET attempts = attempts + 1
       WHERE key = ?
         AND locked_until IS NULL
         AND attempts < ?
         AND window_reset_at > ?`
    )
    .bind(key, MFA_CHALLENGE_MAX_ATTEMPTS, nowIso)
    .run();
  return Number(res?.meta?.changes || 0) === 1;
}

async function consumePreAuthChallenge(db, key, nowIso) {
  const res = await db
    .prepare(
      `UPDATE rate_limits
       SET locked_until = ?
       WHERE key = ?
         AND locked_until IS NULL
         AND window_reset_at > ?`
    )
    .bind(nowIso, key, nowIso)
    .run();
  return Number(res?.meta?.changes || 0) === 1;
}

async function claimTotpStepOnce(db, { userId, step, nowMs = Date.now() }) {
  const key = `mfa:step:${userId}:${step}`;
  const nowIso = new Date(nowMs).toISOString();
  const resetIso = new Date(nowMs + TOTP_STEP_LOCK_TTL_SECONDS * 1000).toISOString();
  const res = await db
    .prepare(
      `INSERT OR IGNORE INTO rate_limits (key, attempts, window_started_at, window_reset_at, locked_until)
       VALUES (?, 1, ?, ?, ?)`
    )
    .bind(key, nowIso, resetIso, nowIso)
    .run();
  return Number(res?.meta?.changes || 0) === 1;
}

/**
 * POST /api/admin/auth/mfa/enroll/start
 * Requires BOTH verified password (`enrollmentToken`) AND verified one-time `MFA_BOOTSTRAP_CODE`.
 * Uses a dedicated setup rate-limit quota separate from failed TOTP verification limits.
 */
async function handleMfaEnrollStart(request, env) {
  if (request.method !== "POST") {
    return errorResponse(405, "Method not allowed", request, env, { Allow: "POST, OPTIONS" });
  }

  const origin = request.headers.get("Origin");
  if (!origin || !isOriginAllowed(origin, env)) {
    return errorResponse(403, "Origin not allowed", request, env);
  }

  const cfg = getMfaEnvConfig(env);
  if (!cfg.valid) {
    return errorResponse(503, "Multi-factor authentication is not configured", request, env);
  }
  if (!cfg.bootstrapConfigured) {
    return errorResponse(503, "Initial MFA bootstrap authorization is not configured on the backend.", request, env);
  }

  const parsed = await parseJsonRequestBody(request, env);
  if (!parsed.ok) return parsed.response;

  const enrollmentToken =
    typeof parsed.body.enrollmentToken === "string" ? parsed.body.enrollmentToken.trim() : "";
  const bootstrapCode =
    typeof parsed.body.bootstrapCode === "string" ? parsed.body.bootstrapCode : "";
  const regenerate = parsed.body.regenerate === true;

  if (!enrollmentToken) {
    return errorResponse(401, "Valid enrollment session is required.", request, env);
  }

  const setupLimit = await checkScopedRateLimits(request, env, {
    scope: "mfa-enroll-start",
    email: cfg.configuredEmail,
    rateSecret: cfg.rateSecret,
    ipMax: MFA_ENROLL_START_MAX_ATTEMPTS,
    acctMax: MFA_ENROLL_START_MAX_ATTEMPTS,
  });
  if (!setupLimit.allowed) return setupLimit.response;

  const user = await fetchAdminRecordByEmail(env.DB, cfg.configuredEmail);
  if (!user || !user.isActive) {
    return errorResponse(401, "Invalid enrollment session.", request, env);
  }
  if (user.mfaEnabled) {
    return errorResponse(403, "Multi-factor authentication is already enabled.", request, env);
  }

  const tokenCheck = await verifySignedMfaToken(
    enrollmentToken,
    { expectedPurpose: "enroll", userId: user.id, tokenVersion: user.tokenVersion },
    cfg.mfaKey
  );
  if (!tokenCheck.ok) {
    return errorResponse(401, "Your MFA enrollment session expired. Please sign in again.", request, env);
  }

  const nowIso = new Date().toISOString();
  const stateKey = `mfa:enroll:${tokenCheck.tokenIdHash}`;
  const stateCheck = await validatePreAuthTokenRecord(env.DB, stateKey, nowIso);
  if (!stateCheck.ok) {
    return errorResponse(401, "Your MFA enrollment session expired. Please sign in again.", request, env);
  }

  // Require valid unconsumed server bootstrap code before creating or accessing pending MFA secret
  const bootAuth = await verifyBootstrapAuthorization(request, env, cfg, bootstrapCode, user);
  if (!bootAuth.ok) return bootAuth.response;

  // Reuse an existing unexpired pending secret created for THIS enrollment token unless explicit regenerate requested
  let secretBase32 = null;
  let pendingExpiresAt = null;
  if (user.totpSecretEnc && !regenerate) {
    const existingPending = await decryptTotpSecret(
      user.totpSecretEnc,
      { userId: user.id, expectedPurpose: "pending" },
      cfg.mfaKey
    );
    if (
      existingPending &&
      !existingPending.expired &&
      existingPending.secretBase32 &&
      existingPending.enrollTokenHash === tokenCheck.tokenIdHash
    ) {
      secretBase32 = existingPending.secretBase32;
      pendingExpiresAt = existingPending.expiresAt;
    }
  }

  if (!secretBase32) {
    // Reject replacing another enrollment token's active unexpired pending secret unless explicit regenerate is set
    if (user.totpSecretEnc && !regenerate) {
      const foreignPending = await decryptTotpSecret(
        user.totpSecretEnc,
        { userId: user.id, expectedPurpose: "pending" },
        cfg.mfaKey
      );
      if (
        foreignPending &&
        !foreignPending.expired &&
        foreignPending.enrollTokenHash &&
        foreignPending.enrollTokenHash !== tokenCheck.tokenIdHash
      ) {
        return errorResponse(
          409,
          "A pending MFA setup already exists. Wait for it to expire or pass explicit regenerate authorization.",
          request,
          env
        );
      }
    }

    secretBase32 = generateTotpSecretBase32();
    pendingExpiresAt = new Date(Date.now() + MFA_ENROLL_TTL_SECONDS * 1000).toISOString();
    const encryptedPending = await encryptTotpSecret(
      {
        userId: user.id,
        purpose: "pending",
        secretBase32,
        expiresAt: pendingExpiresAt,
        enrollTokenHash: tokenCheck.tokenIdHash,
      },
      cfg.mfaKey
    );

    const updateRes = await env.DB
      .prepare(
        `UPDATE admin_users
         SET totp_secret_enc = ?, updated_at = ?
         WHERE id = ? AND mfa_enabled = 0`
      )
      .bind(encryptedPending, nowIso, user.id)
      .run();

    if (Number(updateRes?.meta?.changes || 0) !== 1) {
      return errorResponse(403, "Multi-factor authentication is already enabled.", request, env);
    }

    await recordMfaAudit(env.DB, {
      actorId: user.id,
      actorLabel: user.email,
      eventType: "admin_mfa_enrollment_started",
    });
  }

  const otpauthUri = buildOtpauthUri({
    secretBase32,
    accountEmail: user.email,
    issuer: "The Tinted Pass",
  });
  const qrSvg = renderQrCodeSvg(otpauthUri);
  const manualEntryKey = formatManualTotpKey(secretBase32);

  return jsonResponse(
    {
      ok: true,
      issuer: "The Tinted Pass",
      accountName: user.email,
      manualEntryKey,
      qrSvg,
      expiresAt: pendingExpiresAt,
    },
    { status: 200, request, env }
  );
}

/**
 * POST /api/admin/auth/mfa/enroll/verify
 * Verifies a 6-digit TOTP code + valid MFA_BOOTSTRAP_CODE before atomically enabling MFA,
 * consuming the bootstrap authorization permanently in D1, and issuing the authenticated session.
 */
async function handleMfaEnrollVerify(request, env) {
  if (request.method !== "POST") {
    return errorResponse(405, "Method not allowed", request, env, { Allow: "POST, OPTIONS" });
  }

  const origin = request.headers.get("Origin");
  if (!origin || !isOriginAllowed(origin, env)) {
    return errorResponse(403, "Origin not allowed", request, env);
  }

  const cfg = getMfaEnvConfig(env);
  if (!cfg.valid) {
    return errorResponse(503, "Multi-factor authentication is not configured", request, env);
  }
  if (!cfg.bootstrapConfigured) {
    return errorResponse(503, "Initial MFA bootstrap authorization is not configured on the backend.", request, env);
  }

  const parsed = await parseJsonRequestBody(request, env);
  if (!parsed.ok) return parsed.response;

  const enrollmentToken =
    typeof parsed.body.enrollmentToken === "string" ? parsed.body.enrollmentToken.trim() : "";
  const bootstrapCode =
    typeof parsed.body.bootstrapCode === "string" ? parsed.body.bootstrapCode : "";
  const code = typeof parsed.body.code === "string" ? parsed.body.code.trim() : "";

  if (!enrollmentToken || !/^\d{6}$/.test(code.replace(/\s+/g, ""))) {
    return errorResponse(400, "Enter the 6-digit code from your authenticator app.", request, env);
  }

  const limit = await checkScopedRateLimits(request, env, {
    scope: "mfa",
    email: cfg.configuredEmail,
    rateSecret: cfg.rateSecret,
  });
  if (!limit.allowed) return limit.response;

  const user = await fetchAdminRecordByEmail(env.DB, cfg.configuredEmail);
  if (!user || !user.isActive) {
    return errorResponse(401, "Invalid or expired enrollment session.", request, env);
  }
  if (user.mfaEnabled) {
    return errorResponse(403, "Multi-factor authentication is already enabled.", request, env);
  }

  const tokenCheck = await verifySignedMfaToken(
    enrollmentToken,
    { expectedPurpose: "enroll", userId: user.id, tokenVersion: user.tokenVersion },
    cfg.mfaKey
  );
  if (!tokenCheck.ok) {
    return errorResponse(401, "Your MFA enrollment session expired. Please sign in again.", request, env);
  }

  const bootAuth = await verifyBootstrapAuthorization(request, env, cfg, bootstrapCode, user);
  if (!bootAuth.ok) return bootAuth.response;

  const nowIso = new Date().toISOString();
  const stateKey = `mfa:enroll:${tokenCheck.tokenIdHash}`;
  const attemptRecorded = await incrementPreAuthChallengeAttempt(env.DB, stateKey, nowIso);
  if (!attemptRecorded) {
    return errorResponse(401, "Your MFA enrollment session expired or reached max attempts. Please sign in again.", request, env);
  }

  const decrypted = await decryptTotpSecret(
    user.totpSecretEnc,
    { userId: user.id, expectedPurpose: "pending" },
    cfg.mfaKey
  );
  if (!decrypted || decrypted.expired || !decrypted.secretBase32) {
    return errorResponse(400, "No active authenticator setup was found or it expired. Restart setup.", request, env);
  }

  if (decrypted.enrollTokenHash && decrypted.enrollTokenHash !== tokenCheck.tokenIdHash) {
    return errorResponse(401, "Pending MFA setup does not belong to this enrollment session.", request, env);
  }

  const totpCheck = await verifyTotpCode({ secretBase32: decrypted.secretBase32, code });
  if (!totpCheck.ok) {
    await recordMfaAudit(env.DB, {
      actorId: user.id,
      actorLabel: user.email,
      eventType: "admin_mfa_enroll_verify_failed",
      metadata: { reason: "invalid_totp" },
    });
    return errorResponse(401, "Invalid 6-digit verification code. Check your authenticator clock and try again.", request, env);
  }

  const stepClaimed = await claimTotpStepOnce(env.DB, { userId: user.id, step: totpCheck.step });
  if (!stepClaimed) {
    return errorResponse(401, "This verification code has already been used. Wait for the next 6-digit code.", request, env);
  }

  const [activeEncrypted, recovery] = await Promise.all([
    encryptTotpSecret(
      { userId: user.id, purpose: "active", secretBase32: decrypted.secretBase32 },
      cfg.mfaKey
    ),
    generateRecoveryCodes(cfg.mfaKey, undefined, { acknowledgedAt: null }),
  ]);

  let batchRes;
  try {
    batchRes = await env.DB.batch([
      env.DB
        .prepare(
          `UPDATE rate_limits
           SET locked_until = ?
           WHERE key = ?
             AND locked_until IS NULL
             AND attempts <= ?
             AND window_reset_at > ?`
        )
        .bind(nowIso, stateKey, MFA_CHALLENGE_MAX_ATTEMPTS, nowIso),
      env.DB
        .prepare(
          `UPDATE admin_users
           SET mfa_enabled = 1,
               totp_secret_enc = ?,
               recovery_codes_hash = ?,
               updated_at = ?
           WHERE id = ?
             AND mfa_enabled = 0
             AND NOT EXISTS (SELECT 1 FROM rate_limits WHERE key = ?)`
        )
        .bind(activeEncrypted, recovery.hashedJson, nowIso, user.id, bootAuth.bootstrapUsedKey),
      env.DB
        .prepare(
          `INSERT INTO rate_limits (key, attempts, window_started_at, window_reset_at, locked_until)
           SELECT ?, 1, ?, '9999-12-31T23:59:59.000Z', ?
           WHERE EXISTS (
             SELECT 1 FROM admin_users WHERE id = ? AND mfa_enabled = 1 AND recovery_codes_hash = ?
           )`
        )
        .bind(bootAuth.bootstrapUsedKey, nowIso, nowIso, user.id, recovery.hashedJson),
    ]);
  } catch {
    return errorResponse(409, "MFA enrollment conflict detected. Please sign in again.", request, env);
  }

  if (
    Number(batchRes?.[0]?.meta?.changes || 0) !== 1 ||
    Number(batchRes?.[1]?.meta?.changes || 0) !== 1 ||
    Number(batchRes?.[2]?.meta?.changes || 0) !== 1
  ) {
    return errorResponse(409, "MFA enrollment conflict detected. Please sign in again.", request, env);
  }

  await Promise.all([
    resetRateLimit(env.DB, limit.ipLimitKey),
    resetRateLimit(env.DB, limit.acctLimitKey),
  ]);

  const session = await createAdminSession(env.DB, {
    userId: user.id,
    tokenVersion: user.tokenVersion,
  });

  await recordMfaAudit(env.DB, {
    actorId: user.id,
    actorLabel: user.email,
    eventType: "admin_mfa_enabled",
    target: session.sessionIdHash.slice(0, 16),
  });

  return jsonResponse(
    {
      ok: true,
      authenticated: true,
      role: "admin",
      admin: {
        email: user.email,
        name: user.displayName,
      },
      csrfToken: session.csrfToken,
      expiresAt: session.expiresAt,
      mfaEnabled: true,
      recoveryCodesAcknowledged: false,
      recoveryCodes: recovery.plaintextCodes,
      recoveryCodesRemaining: recovery.plaintextCodes.length,
    },
    {
      status: 200,
      request,
      env,
      headers: {
        "Set-Cookie": buildAdminSessionCookie(session.rawToken, request, env),
      },
    }
  );
}

/**
 * POST /api/admin/auth/mfa/verify
 * Step 2 of sign-in when mfa_enabled = 1: atomically verifies TOTP or single-use recovery code
 * and consumes the pre-auth challenge inside D1 batch semantics before creating a session.
 */
async function handleMfaLoginVerify(request, env) {
  if (request.method !== "POST") {
    return errorResponse(405, "Method not allowed", request, env, { Allow: "POST, OPTIONS" });
  }

  const origin = request.headers.get("Origin");
  if (!origin || !isOriginAllowed(origin, env)) {
    return errorResponse(403, "Origin not allowed", request, env);
  }

  const cfg = getMfaEnvConfig(env);
  if (!cfg.valid) {
    return errorResponse(503, "Multi-factor authentication is not configured", request, env);
  }

  const parsed = await parseJsonRequestBody(request, env);
  if (!parsed.ok) return parsed.response;

  const challengeToken =
    typeof parsed.body.challengeToken === "string" ? parsed.body.challengeToken.trim() : "";
  const rawCode = typeof parsed.body.code === "string" ? parsed.body.code.trim() : "";

  if (!challengeToken || !rawCode) {
    return errorResponse(400, "Enter your 6-digit authenticator code or a one-time recovery code.", request, env);
  }

  const limit = await checkScopedRateLimits(request, env, {
    scope: "mfa",
    email: cfg.configuredEmail,
    rateSecret: cfg.rateSecret,
  });
  if (!limit.allowed) return limit.response;

  const user = await fetchAdminRecordByEmail(env.DB, cfg.configuredEmail);
  if (!user || !user.isActive || !user.mfaEnabled || !user.totpSecretEnc) {
    return errorResponse(401, "Invalid or expired verification challenge.", request, env);
  }

  const tokenCheck = await verifySignedMfaToken(
    challengeToken,
    { expectedPurpose: "login", userId: user.id, tokenVersion: user.tokenVersion },
    cfg.mfaKey
  );
  if (!tokenCheck.ok) {
    return errorResponse(401, "Verification challenge expired. Please sign in again.", request, env);
  }

  const nowIso = new Date().toISOString();
  const stateKey = `mfa:login:${tokenCheck.tokenIdHash}`;
  const attemptRecorded = await incrementPreAuthChallengeAttempt(env.DB, stateKey, nowIso);
  if (!attemptRecorded) {
    return errorResponse(401, "Verification challenge expired or reached maximum attempts. Please sign in again.", request, env);
  }

  const compactDigits = rawCode.replace(/\s+/g, "");
  let verifiedMethod = null;
  let recoveryStats = getRecoveryCodeStats(user.recoveryCodesHash);
  let remainingCodes = recoveryStats.remaining;

  if (/^\d{6}$/.test(compactDigits)) {
    const decrypted = await decryptTotpSecret(
      user.totpSecretEnc,
      { userId: user.id, expectedPurpose: "active" },
      cfg.mfaKey
    );
    if (!decrypted || !decrypted.secretBase32) {
      return errorResponse(503, "Authenticator secret store could not be read.", request, env);
    }

    const totpCheck = await verifyTotpCode({ secretBase32: decrypted.secretBase32, code: compactDigits });
    if (!totpCheck.ok) {
      await recordMfaAudit(env.DB, {
        actorId: user.id,
        actorLabel: user.email,
        eventType: "admin_mfa_failed",
        metadata: { method: "totp", reason: "invalid_code" },
      });
      return errorResponse(401, "Invalid verification code.", request, env);
    }

    const stepClaimed = await claimTotpStepOnce(env.DB, { userId: user.id, step: totpCheck.step });
    if (!stepClaimed) {
      await recordMfaAudit(env.DB, {
        actorId: user.id,
        actorLabel: user.email,
        eventType: "admin_mfa_failed",
        metadata: { method: "totp", reason: "replay_rejected" },
      });
      return errorResponse(401, "That verification code was already used. Wait for the next code.", request, env);
    }

    const consumed = await consumePreAuthChallenge(env.DB, stateKey, nowIso);
    if (!consumed) {
      return errorResponse(401, "Verification challenge has already been consumed. Please sign in again.", request, env);
    }

    verifiedMethod = "totp";
  } else if (isPlausibleRecoveryCodeFormat(rawCode)) {
    const recoveryCheck = await verifyAndConsumeRecoveryCode(
      user.recoveryCodesHash,
      rawCode,
      cfg.mfaKey,
      nowIso
    );
    if (!recoveryCheck.ok) {
      await recordMfaAudit(env.DB, {
        actorId: user.id,
        actorLabel: user.email,
        eventType: "admin_mfa_failed",
        metadata: { method: "recovery_code", reason: "invalid_or_reused" },
      });
      return errorResponse(401, "Invalid or already used recovery code.", request, env);
    }

    // Atomic D1 transaction: update recovery_codes_hash ONLY if BOTH recovery_codes_hash matches
    // AND the challenge is STILL unconsumed, then consume the challenge ONLY if recovery_codes_hash updated.
    const batchRes = await env.DB.batch([
      env.DB
        .prepare(
          `UPDATE admin_users
           SET recovery_codes_hash = ?, updated_at = ?
           WHERE id = ?
             AND mfa_enabled = 1
             AND recovery_codes_hash = ?
             AND EXISTS (
               SELECT 1 FROM rate_limits
               WHERE key = ?
                 AND locked_until IS NULL
                 AND attempts <= ?
                 AND window_reset_at > ?
             )`
        )
        .bind(
          recoveryCheck.updatedJson,
          nowIso,
          user.id,
          user.recoveryCodesHash,
          stateKey,
          MFA_CHALLENGE_MAX_ATTEMPTS,
          nowIso
        ),
      env.DB
        .prepare(
          `UPDATE rate_limits
           SET locked_until = ?
           WHERE key = ?
             AND locked_until IS NULL
             AND window_reset_at > ?
             AND EXISTS (
               SELECT 1 FROM admin_users WHERE id = ? AND recovery_codes_hash = ?
             )`
        )
        .bind(nowIso, stateKey, nowIso, user.id, recoveryCheck.updatedJson),
    ]);

    if (
      Number(batchRes?.[0]?.meta?.changes || 0) !== 1 ||
      Number(batchRes?.[1]?.meta?.changes || 0) !== 1
    ) {
      await recordMfaAudit(env.DB, {
        actorId: user.id,
        actorLabel: user.email,
        eventType: "admin_mfa_failed",
        metadata: { method: "recovery_code", reason: "concurrent_or_consumed" },
      });
      return errorResponse(401, "Invalid or already used recovery code.", request, env);
    }

    remainingCodes = recoveryCheck.remainingCount;
    verifiedMethod = "recovery_code";
  } else {
    return errorResponse(400, "Enter a valid 6-digit authenticator code or 12-character recovery code.", request, env);
  }

  await Promise.all([
    resetRateLimit(env.DB, limit.ipLimitKey),
    resetRateLimit(env.DB, limit.acctLimitKey),
  ]);

  const session = await createAdminSession(env.DB, {
    userId: user.id,
    tokenVersion: user.tokenVersion,
  });

  await recordMfaAudit(env.DB, {
    actorId: user.id,
    actorLabel: user.email,
    eventType: verifiedMethod === "recovery_code" ? "admin_mfa_recovery_used" : "admin_mfa_verified",
    target: session.sessionIdHash.slice(0, 16),
    metadata: verifiedMethod === "recovery_code" ? { recoveryCodesRemaining: remainingCodes } : null,
  });

  return jsonResponse(
    {
      ok: true,
      authenticated: true,
      role: "admin",
      admin: {
        email: user.email,
        name: user.displayName,
      },
      csrfToken: session.csrfToken,
      expiresAt: session.expiresAt,
      mfaEnabled: true,
      recoveryCodesAcknowledged: true,
      recoveryCodeUsed: verifiedMethod === "recovery_code",
      recoveryCodesRemaining: remainingCodes,
    },
    {
      status: 200,
      request,
      env,
      headers: {
        "Set-Cookie": buildAdminSessionCookie(session.rawToken, request, env),
      },
    }
  );
}

/**
 * Routes pre-session MFA endpoints under `/api/admin/auth/mfa/*`.
 */
export async function handlePublicMfaAuthRequest(pathname, request, env) {
  if (pathname === "/api/admin/auth/mfa/enroll/start") {
    return handleMfaEnrollStart(request, env);
  }
  if (pathname === "/api/admin/auth/mfa/enroll/verify") {
    return handleMfaEnrollVerify(request, env);
  }
  if (pathname === "/api/admin/auth/mfa/verify") {
    return handleMfaLoginVerify(request, env);
  }
  return errorResponse(404, "MFA authentication endpoint not found", request, env);
}

/**
 * Routes authenticated MFA management endpoints under `/api/admin/mfa/*`.
 * Already protected by `requireAdmin` + Origin + `X-CSRF-Token` validation in `admin.js`.
 */
export async function handleProtectedAdminMfaRequest(pathname, request, env, auth) {
  const cfg = getMfaEnvConfig(env);
  if (!cfg.valid) {
    return errorResponse(503, "Multi-factor authentication is not configured", request, env);
  }

  const user = await fetchAdminRecordByEmail(env.DB, auth.admin.email);
  if (!user || !user.isActive) {
    return errorResponse(401, "Administrator account unavailable.", request, env);
  }

  if (pathname === "/api/admin/mfa/status") {
    if (request.method !== "GET") {
      return errorResponse(405, "Method not allowed", request, env, { Allow: "GET, OPTIONS" });
    }
    const stats = getRecoveryCodeStats(user.recoveryCodesHash);
    return jsonResponse(
      {
        ok: true,
        mfaEnabled: user.mfaEnabled,
        recoveryCodesRemaining: stats.remaining,
        recoveryCodesTotal: stats.total,
        recoveryCodesAcknowledged: stats.acknowledged,
      },
      { status: 200, request, env }
    );
  }

  if (pathname === "/api/admin/mfa/recovery-codes/acknowledge") {
    if (request.method !== "POST") {
      return errorResponse(405, "Method not allowed", request, env, { Allow: "POST, OPTIONS" });
    }
    const nowIso = new Date().toISOString();
    const updated = markRecoveryCodesAcknowledgedJson(user.recoveryCodesHash, nowIso);
    if (updated && updated !== user.recoveryCodesHash) {
      await env.DB
        .prepare("UPDATE admin_users SET recovery_codes_hash = ?, updated_at = ? WHERE id = ?")
        .bind(updated, nowIso, user.id)
        .run();
    }
    return jsonResponse({ ok: true, recoveryCodesAcknowledged: true }, { status: 200, request, env });
  }

  if (pathname === "/api/admin/mfa/recovery-codes/regenerate") {
    if (request.method !== "POST") {
      return errorResponse(405, "Method not allowed", request, env, { Allow: "POST, OPTIONS" });
    }

    const parsed = await parseJsonRequestBody(request, env);
    if (!parsed.ok) return parsed.response;

    const currentPassword =
      typeof parsed.body.currentPassword === "string" ? parsed.body.currentPassword : "";
    const code = typeof parsed.body.code === "string" ? parsed.body.code.trim() : "";

    if (!currentPassword || !/^\d{6}$/.test(code.replace(/\s+/g, ""))) {
      return errorResponse(400, "Enter your current password and 6-digit authenticator code.", request, env);
    }

    const limit = await checkScopedRateLimits(request, env, {
      scope: "mfa",
      email: user.email,
      rateSecret: cfg.rateSecret,
    });
    if (!limit.allowed) return limit.response;

    const pwOk = await verifyPasswordHash(currentPassword, env.ADMIN_PASSWORD_HASH, {
      pepper: cfg.pepper,
    });
    const decrypted = await decryptTotpSecret(
      user.totpSecretEnc,
      { userId: user.id, expectedPurpose: "active" },
      cfg.mfaKey
    );
    if (!pwOk || !user.mfaEnabled || !decrypted?.secretBase32) {
      await recordMfaAudit(env.DB, {
        actorId: user.id,
        actorLabel: user.email,
        eventType: "admin_mfa_recovery_regen_failed",
        metadata: { reason: "invalid_password_or_state" },
      });
      return errorResponse(401, "Invalid password or authenticator code.", request, env);
    }

    const totpCheck = await verifyTotpCode({ secretBase32: decrypted.secretBase32, code });
    if (!totpCheck.ok) {
      await recordMfaAudit(env.DB, {
        actorId: user.id,
        actorLabel: user.email,
        eventType: "admin_mfa_recovery_regen_failed",
        metadata: { reason: "invalid_totp" },
      });
      return errorResponse(401, "Invalid password or authenticator code.", request, env);
    }

    const stepClaimed = await claimTotpStepOnce(env.DB, { userId: user.id, step: totpCheck.step });
    if (!stepClaimed) {
      await recordMfaAudit(env.DB, {
        actorId: user.id,
        actorLabel: user.email,
        eventType: "admin_mfa_recovery_regen_failed",
        metadata: { reason: "replay_rejected" },
      });
      return errorResponse(401, "This authenticator code was already used. Wait for the next code.", request, env);
    }

    const nowIso = new Date().toISOString();
    const recovery = await generateRecoveryCodes(cfg.mfaKey, undefined, { acknowledgedAt: nowIso });
    await env.DB
      .prepare("UPDATE admin_users SET recovery_codes_hash = ?, updated_at = ? WHERE id = ?")
      .bind(recovery.hashedJson, nowIso, user.id)
      .run();

    await Promise.all([
      resetRateLimit(env.DB, limit.ipLimitKey),
      resetRateLimit(env.DB, limit.acctLimitKey),
    ]);

    await recordMfaAudit(env.DB, {
      actorId: user.id,
      actorLabel: user.email,
      eventType: "admin_mfa_recovery_regenerated",
    });

    return jsonResponse(
      {
        ok: true,
        recoveryCodes: recovery.plaintextCodes,
        recoveryCodesRemaining: recovery.plaintextCodes.length,
        recoveryCodesTotal: recovery.plaintextCodes.length,
        recoveryCodesAcknowledged: true,
      },
      { status: 200, request, env }
    );
  }

  if (pathname === "/api/admin/mfa/disable") {
    if (request.method !== "POST") {
      return errorResponse(405, "Method not allowed", request, env, { Allow: "POST, OPTIONS" });
    }

    const parsed = await parseJsonRequestBody(request, env);
    if (!parsed.ok) return parsed.response;

    const currentPassword =
      typeof parsed.body.currentPassword === "string" ? parsed.body.currentPassword : "";
    const rawCode = typeof parsed.body.code === "string" ? parsed.body.code.trim() : "";

    if (!currentPassword || !rawCode) {
      return errorResponse(400, "Enter your current password and authenticator (or recovery) code.", request, env);
    }

    const limit = await checkScopedRateLimits(request, env, {
      scope: "mfa",
      email: user.email,
      rateSecret: cfg.rateSecret,
    });
    if (!limit.allowed) return limit.response;

    const pwOk = await verifyPasswordHash(currentPassword, env.ADMIN_PASSWORD_HASH, {
      pepper: cfg.pepper,
    });
    if (!pwOk || !user.mfaEnabled || !user.totpSecretEnc) {
      await recordMfaAudit(env.DB, {
        actorId: user.id,
        actorLabel: user.email,
        eventType: "admin_mfa_disable_failed",
        metadata: { reason: "invalid_password_or_state" },
      });
      return errorResponse(401, "Invalid password or verification code.", request, env);
    }

    let codeVerified = false;
    let failReason = "invalid_code";
    const compactDigits = rawCode.replace(/\s+/g, "");
    if (/^\d{6}$/.test(compactDigits)) {
      const decrypted = await decryptTotpSecret(
        user.totpSecretEnc,
        { userId: user.id, expectedPurpose: "active" },
        cfg.mfaKey
      );
      if (decrypted?.secretBase32) {
        const totpCheck = await verifyTotpCode({ secretBase32: decrypted.secretBase32, code: compactDigits });
        if (totpCheck.ok) {
          codeVerified = await claimTotpStepOnce(env.DB, { userId: user.id, step: totpCheck.step });
          if (!codeVerified) failReason = "replay_rejected";
        }
      }
    } else if (isPlausibleRecoveryCodeFormat(rawCode)) {
      const recCheck = await verifyAndConsumeRecoveryCode(
        user.recoveryCodesHash,
        rawCode,
        cfg.mfaKey
      );
      codeVerified = recCheck.ok;
    }

    if (!codeVerified) {
      await recordMfaAudit(env.DB, {
        actorId: user.id,
        actorLabel: user.email,
        eventType: "admin_mfa_disable_failed",
        metadata: { reason: failReason },
      });
      return errorResponse(401, "Invalid password or verification code.", request, env);
    }

    const nowIso = new Date().toISOString();
    const disableBatch = await env.DB.batch([
      env.DB
        .prepare(
          `UPDATE sessions
           SET revoked_at = COALESCE(revoked_at, ?)
           WHERE user_id = ?
             AND EXISTS (SELECT 1 FROM admin_users WHERE id = ? AND mfa_enabled = 1)`
        )
        .bind(nowIso, user.id, user.id),
      env.DB
        .prepare(
          `UPDATE admin_users
           SET mfa_enabled = 0,
               totp_secret_enc = NULL,
               recovery_codes_hash = NULL,
               token_version = token_version + 1,
               updated_at = ?
           WHERE id = ? AND mfa_enabled = 1`
        )
        .bind(nowIso, user.id),
    ]);

    if (Number(disableBatch?.[1]?.meta?.changes || 0) !== 1) {
      return errorResponse(409, "Multi-factor authentication is already disabled.", request, env);
    }

    await Promise.all([
      resetRateLimit(env.DB, limit.ipLimitKey),
      resetRateLimit(env.DB, limit.acctLimitKey),
    ]);

    await recordMfaAudit(env.DB, {
      actorId: user.id,
      actorLabel: user.email,
      eventType: "admin_mfa_disabled",
    });

    return jsonResponse(
      {
        ok: true,
        mfaEnabled: false,
        signedOut: true,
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

  return errorResponse(404, "Admin MFA endpoint not found", request, env);
}
