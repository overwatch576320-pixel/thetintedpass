import { isMfaKeyValid } from "../utils/mfa.js";
import { parsePasswordHash } from "../utils/password.js";
import { errorResponse } from "../utils/response.js";
import { parseSessionCookie, verifyAdminSessionToken } from "../utils/sessionAuth.js";

function normalizeEmail(value) {
  if (typeof value !== "string") return "";
  return value.trim().toLowerCase();
}

export function isPlausibleEmail(email) {
  if (!email || email.length < 3 || email.length > 254) return false;
  const atIndex = email.indexOf("@");
  return atIndex > 0 && atIndex === email.lastIndexOf("@") && email.indexOf(".", atIndex) > atIndex + 1;
}

export function isAuthConfigured(env) {
  const adminEmail = normalizeEmail(env?.ADMIN_EMAIL);
  const parsedHash = parsePasswordHash(env?.ADMIN_PASSWORD_HASH);
  if (!isPlausibleEmail(adminEmail) || !parsedHash || !isMfaKeyValid(env?.MFA_ENCRYPTION_KEY)) {
    return false;
  }
  if (parsedHash.algo === "pbkdf2-sha256-pepper-v1") {
    const pepper = typeof env?.ADMIN_PASSWORD_PEPPER === "string" ? env.ADMIN_PASSWORD_PEPPER.trim() : "";
    if (!pepper) return false;
  }
  return Boolean(env?.DB);
}

/**
 * Verifies the server-side administrator session cookie against Cloudflare D1 (`sessions` + `admin_users`).
 *
 * Security invariants:
 * - Fails closed (`503`) if server credentials (`ADMIN_EMAIL`, `ADMIN_PASSWORD_HASH`, `MFA_ENCRYPTION_KEY`, `DB`) are unset/malformed.
 * - Never trusts email addresses, flags, cookies without server hash match, or custom headers
 *   (`X-Admin-Email`, `Cf-Access-*`, `Authorization`, body JSON).
 * - Rejects missing, expired, revoked, non-MFA, token-version-mismatched, or inactive sessions (`401`).
 */
export async function requireAdmin(request, env) {
  const configuredAdminEmail = normalizeEmail(env?.ADMIN_EMAIL);
  if (
    !isPlausibleEmail(configuredAdminEmail) ||
    !parsePasswordHash(env?.ADMIN_PASSWORD_HASH) ||
    !isMfaKeyValid(env?.MFA_ENCRYPTION_KEY)
  ) {
    return {
      ok: false,
      response: errorResponse(503, "Administrator authentication is not configured", request, env),
    };
  }

  if (!env?.DB) {
    return {
      ok: false,
      response: errorResponse(503, "Authentication session store is unavailable", request, env),
    };
  }

  const rawToken = parseSessionCookie(request);
  if (!rawToken) {
    return {
      ok: false,
      response: errorResponse(401, "Authentication required", request, env),
    };
  }

  const verified = await verifyAdminSessionToken(env.DB, rawToken, configuredAdminEmail);
  if (!verified.ok) {
    return {
      ok: false,
      response: errorResponse(401, "Authentication required", request, env),
    };
  }

  return {
    ok: true,
    admin: verified.admin,
    session: verified.session,
  };
}
