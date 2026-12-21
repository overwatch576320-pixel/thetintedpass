import { sha256Hex } from "./db.js";
import { getRecoveryCodeStats } from "./mfa.js";
import { timingSafeEqualStrings } from "./password.js";

export const ADMIN_SESSION_COOKIE_NAME = "ttp_admin_session";
export const ADMIN_SESSION_TTL_SECONDS = 12 * 60 * 60; // 12 hours
const SESSION_TOKEN_BYTES = 32;
const CSRF_TOKEN_BYTES = 32;

function bytesToBase64Url(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function generateOpaqueToken(byteLength = SESSION_TOKEN_BYTES) {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  return bytesToBase64Url(bytes);
}

export function parseSessionCookie(request, cookieName = ADMIN_SESSION_COOKIE_NAME) {
  const cookieHeader = request.headers.get("Cookie");
  if (!cookieHeader || typeof cookieHeader !== "string") return null;

  const pairs = cookieHeader.split(";");
  for (const part of pairs) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) continue;
    const name = part.slice(0, eqIndex).trim();
    if (name !== cookieName) continue;
    const value = part.slice(eqIndex + 1).trim();
    // Validate safe base64url token syntax and length
    if (/^[A-Za-z0-9_-]{32,128}$/.test(value)) {
      return value;
    }
    return null;
  }

  return null;
}

export function isHttpsOrProduction(request, env) {
  try {
    if (new URL(request.url).protocol === "https:") {
      return true;
    }
  } catch {
    // ignore malformed URL
  }
  return env?.ENVIRONMENT !== "development";
}

export function buildAdminSessionCookie(rawToken, request, env, maxAgeSeconds = ADMIN_SESSION_TTL_SECONDS) {
  const attrs = [
    `${ADMIN_SESSION_COOKIE_NAME}=${rawToken}`,
    "Path=/api/admin",
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
    "HttpOnly",
    "SameSite=Lax",
  ];

  if (isHttpsOrProduction(request, env)) {
    attrs.push("Secure");
  }

  return attrs.join("; ");
}

export function buildClearedAdminSessionCookie(request, env) {
  return buildAdminSessionCookie("", request, env, 0);
}

export async function findAdminUserByEmail(db, email) {
  if (!db || !email) return null;
  const normalizedEmail = email.trim().toLowerCase();
  const row = await db
    .prepare(
      `SELECT id, email, display_name, role, token_version, is_active,
              mfa_enabled, totp_secret_enc, recovery_codes_hash
       FROM admin_users WHERE email = ? LIMIT 1`
    )
    .bind(normalizedEmail)
    .first();

  if (!row?.id) return null;
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name || "Atelier Administrator",
    role: row.role || "admin",
    tokenVersion: Number(row.token_version || 1),
    isActive: Number(row.is_active) === 1,
    mfaEnabled: Number(row.mfa_enabled) === 1,
    totpSecretEnc: row.totp_secret_enc || null,
    recoveryCodesHash: row.recovery_codes_hash || null,
  };
}

/**
 * Updates metadata on an already-provisioned administrator record after password verification,
 * or inserts a local-dev record ONLY when `allowAutoCreate === true`.
 * Production login must pass `allowAutoCreate: false` so accounts cannot be auto-created without provisioning.
 */
export async function syncAdminUserRecord(db, { email, passwordHashMeta, allowAutoCreate = true }) {
  const normalizedEmail = email.trim().toLowerCase();
  const now = new Date().toISOString();

  const existing = await findAdminUserByEmail(db, normalizedEmail);

  if (existing?.id) {
    await db
      .prepare(
        `UPDATE admin_users
         SET password_hash = ?,
             password_salt = ?,
             password_algo = ?,
             password_iterations = ?,
             last_login_at = ?,
             updated_at = ?
         WHERE id = ?`
      )
      .bind(
        passwordHashMeta.digestText,
        passwordHashMeta.saltText,
        passwordHashMeta.algo,
        passwordHashMeta.iterations,
        now,
        now,
        existing.id
      )
      .run();

    return existing;
  }

  if (!allowAutoCreate) {
    return null;
  }

  const id = crypto.randomUUID();
  const username = normalizedEmail.split("@")[0] || "admin";
  const displayName = "Atelier Administrator";

  await db
    .prepare(
      `INSERT INTO admin_users (
        id, email, username, display_name, role,
        password_hash, password_salt, password_algo, password_iterations,
        mfa_enabled, token_version, is_active, last_login_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'admin', ?, ?, ?, ?, 0, 1, 1, ?, ?, ?)`
    )
    .bind(
      id,
      normalizedEmail,
      username,
      displayName,
      passwordHashMeta.digestText,
      passwordHashMeta.saltText,
      passwordHashMeta.algo,
      passwordHashMeta.iterations,
      now,
      now,
      now
    )
    .run();

  return {
    id,
    email: normalizedEmail,
    displayName,
    role: "admin",
    tokenVersion: 1,
    isActive: true,
    mfaEnabled: false,
    totpSecretEnc: null,
    recoveryCodesHash: null,
  };
}

function shouldPruneSessions() {
  const b = new Uint8Array(1);
  crypto.getRandomValues(b);
  return b[0] < 13;
}

export async function pruneExpiredSessions(db, nowIso = new Date().toISOString()) {
  if (!db) return 0;
  try {
    const res = await db
      .prepare("DELETE FROM sessions WHERE expires_at <= ? OR (revoked_at IS NOT NULL AND revoked_at <= ?)")
      .bind(nowIso, nowIso)
      .run();
    return Number(res?.meta?.changes || 0);
  } catch {
    return 0;
  }
}

/**
 * Creates a server-side session in D1 storing ONLY SHA-256 digests of both
 * the session bearer token and its bound CSRF token.
 */
export async function createAdminSession(db, { userId, tokenVersion, ttlSeconds = ADMIN_SESSION_TTL_SECONDS }) {
  const rawToken = generateOpaqueToken(SESSION_TOKEN_BYTES);
  const csrfToken = generateOpaqueToken(CSRF_TOKEN_BYTES);
  const [sessionIdHash, csrfTokenHash] = await Promise.all([
    sha256Hex(rawToken),
    sha256Hex(csrfToken),
  ]);

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const expiresIso = new Date(nowMs + ttlSeconds * 1000).toISOString();

  if (shouldPruneSessions()) {
    await pruneExpiredSessions(db, nowIso);
  }

  await db
    .prepare(
      `INSERT INTO sessions (
        id, user_id, csrf_token_hash, token_version, created_at, last_seen_at, expires_at, revoked_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`
    )
    .bind(sessionIdHash, userId, csrfTokenHash, tokenVersion, nowIso, nowIso, expiresIso)
    .run();

  return {
    rawToken,
    csrfToken,
    sessionIdHash,
    expiresAt: expiresIso,
  };
}

/**
 * Validates a raw cookie token against D1 `sessions` and `admin_users`.
 * Rejects missing, expired, revoked, token-version mismatched, or inactive user sessions.
 */
export async function verifyAdminSessionToken(db, rawToken, configuredAdminEmail) {
  if (!db || !rawToken || !configuredAdminEmail) {
    return { ok: false, reason: "missing" };
  }

  const sessionIdHash = await sha256Hex(rawToken);
  const row = await db
    .prepare(
      `SELECT
        s.id AS session_id,
        s.user_id AS user_id,
        s.csrf_token_hash AS csrf_token_hash,
        s.token_version AS session_token_version,
        s.expires_at AS expires_at,
        s.revoked_at AS revoked_at,
        u.email AS user_email,
        u.display_name AS user_name,
        u.role AS user_role,
        u.token_version AS user_token_version,
        u.is_active AS user_is_active,
        u.mfa_enabled AS user_mfa_enabled,
        u.recovery_codes_hash AS user_recovery_codes_hash
       FROM sessions s
       JOIN admin_users u ON u.id = s.user_id
       WHERE s.id = ?
       LIMIT 1`
    )
    .bind(sessionIdHash)
    .first();

  if (!row) {
    return { ok: false, reason: "not_found" };
  }

  if (row.revoked_at) {
    return { ok: false, reason: "revoked" };
  }

  const expiresMs = Date.parse(row.expires_at);
  const nowIso = new Date().toISOString();
  if (!Number.isFinite(expiresMs) || expiresMs <= Date.now()) {
    return { ok: false, reason: "expired" };
  }

  if (Number(row.user_is_active) !== 1 || row.user_role !== "admin") {
    return { ok: false, reason: "inactive" };
  }

  // Strictly refuse any session where MFA is not active on the account (prevents password-only bypasses).
  if (Number(row.user_mfa_enabled) !== 1) {
    return { ok: false, reason: "mfa_required" };
  }

  if (Number(row.session_token_version) !== Number(row.user_token_version)) {
    return { ok: false, reason: "version_mismatch" };
  }

  const normalizedUserEmail = String(row.user_email || "").trim().toLowerCase();
  const normalizedConfigEmail = String(configuredAdminEmail || "").trim().toLowerCase();
  if (!(await timingSafeEqualStrings(normalizedUserEmail, normalizedConfigEmail))) {
    return { ok: false, reason: "email_mismatch" };
  }

  await db
    .prepare("UPDATE sessions SET last_seen_at = ? WHERE id = ?")
    .bind(nowIso, sessionIdHash)
    .run();

  return {
    ok: true,
    admin: {
      id: row.user_id,
      email: normalizedUserEmail,
      name: typeof row.user_name === "string" && row.user_name.trim() ? row.user_name.trim() : null,
      role: "admin",
      tokenVersion: Number(row.user_token_version),
      mfaEnabled: true,
      recoveryCodesAcknowledged: getRecoveryCodeStats(row.user_recovery_codes_hash).acknowledged,
    },
    session: {
      idHash: sessionIdHash,
      csrfTokenHash: row.csrf_token_hash,
      expiresAt: row.expires_at,
    },
  };
}

/**
 * Rotates the CSRF token on session check/reload so the in-memory CSRF token
 * stays fresh without storing tokens in localStorage/sessionStorage or JS-readable cookies.
 */
export async function rotateSessionCsrfToken(db, sessionIdHash) {
  const csrfToken = generateOpaqueToken(CSRF_TOKEN_BYTES);
  const csrfTokenHash = await sha256Hex(csrfToken);
  await db
    .prepare("UPDATE sessions SET csrf_token_hash = ? WHERE id = ? AND revoked_at IS NULL")
    .bind(csrfTokenHash, sessionIdHash)
    .run();
  return csrfToken;
}

export async function verifySessionCsrfHeader(request, expectedCsrfHash) {
  const provided = request.headers.get("X-CSRF-Token");
  if (!provided || typeof provided !== "string" || !expectedCsrfHash) {
    return false;
  }
  const trimmed = provided.trim();
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(trimmed)) {
    return false;
  }
  const providedHash = await sha256Hex(trimmed);
  return timingSafeEqualStrings(providedHash, expectedCsrfHash);
}

export async function revokeAdminSessionByToken(db, rawToken) {
  if (!db || !rawToken) return false;
  const sessionIdHash = await sha256Hex(rawToken);
  const nowIso = new Date().toISOString();
  const res = await db
    .prepare("UPDATE sessions SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ?")
    .bind(nowIso, sessionIdHash)
    .run();
  return Number(res?.meta?.changes || 0) > 0;
}
