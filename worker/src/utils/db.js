const encoder = new TextEncoder();
const DEV_ONLY_RATE_LIMIT_SALT = "thetintedpass-local-dev-rate-limit-salt";

export class HashingConfigError extends Error {
  constructor(message = "Required hashing configuration is unavailable") {
    super(message);
    this.name = "HashingConfigError";
  }
}

export async function sha256Hex(input) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(String(input)));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Resolves the HMAC secret for rate-limit & dedupe hashing.
 * - Requires non-empty `env.RATE_LIMIT_SALT` in all non-development environments.
 * - Never falls back to `env.ACCESS_AUD` or a hardcoded production salt.
 */
export function resolveRateLimitSecret(env) {
  const configured = typeof env?.RATE_LIMIT_SALT === "string" ? env.RATE_LIMIT_SALT.trim() : "";
  if (configured) {
    return { ok: true, secret: configured };
  }

  if (env?.ENVIRONMENT === "development") {
    return { ok: true, secret: DEV_ONLY_RATE_LIMIT_SALT };
  }

  return { ok: false, secret: null };
}

/**
 * Computes a keyed HMAC-SHA256 hex digest. Always requires a valid non-empty secret.
 */
export async function keyedHashHex(value, secret) {
  const normalizedSecret = typeof secret === "string" ? secret.trim() : "";
  if (!normalizedSecret) {
    throw new HashingConfigError("Keyed HMAC hashing requires a non-empty server secret");
  }

  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(normalizedSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(String(value)));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Derives a keyed HMAC-SHA256 hash strictly from Cloudflare's trusted
 * `CF-Connecting-IP` header using `resolveRateLimitSecret(env)`.
 */
export async function hashRequestIp(request, env) {
  const secretResolution = resolveRateLimitSecret(env);
  if (!secretResolution.ok) {
    throw new HashingConfigError();
  }

  const cfIp = request.headers.get("CF-Connecting-IP");
  const rawIp =
    typeof cfIp === "string" && cfIp.trim()
      ? cfIp.trim()
      : env?.ENVIRONMENT === "development"
        ? "local-dev"
        : "unknown";

  return keyedHashHex(rawIp, secretResolution.secret);
}

/**
 * Resolves the `admin_users.id` foreign key for the verified administrator session
 * so attribution in `site_content`, `media_assets`, and `audit_logs` preserves DB integrity.
 */
export async function ensureAccessAdminUser(db, { id = null, email, name = null }) {
  if (id) return id;
  if (!db || !email) return null;
  const normalizedEmail = email.trim().toLowerCase();

  const existing = await db
    .prepare("SELECT id, email FROM admin_users WHERE email = ? LIMIT 1")
    .bind(normalizedEmail)
    .first();

  if (existing?.id) {
    return existing.id;
  }

  const userId = crypto.randomUUID();
  const now = new Date().toISOString();

  await db
    .prepare(
      `INSERT INTO admin_users (
        id, email, username, display_name, role,
        password_hash, password_salt, password_algo, password_iterations,
        is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'admin', 'worker-secret-managed', 'none', 'pbkdf2-sha256', 100000, 1, ?, ?)`
    )
    .bind(userId, normalizedEmail, normalizedEmail, name || "Administrator", now, now)
    .run();

  return userId;
}
