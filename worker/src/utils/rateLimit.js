/**
 * Deletes only expired rate-limit entries whose window AND lockout have both elapsed.
 * Never removes active rate-limit windows or active lockouts.
 */
export async function pruneExpiredRateLimits(db, nowIso = new Date().toISOString()) {
  if (!db) return 0;
  try {
    const result = await db
      .prepare(
        "DELETE FROM rate_limits WHERE window_reset_at <= ? AND (locked_until IS NULL OR locked_until <= ?)"
      )
      .bind(nowIso, nowIso)
      .run();
    return Number(result?.meta?.changes || 0);
  } catch {
    // Cleanup failures must never disrupt legitimate requests or log sensitive identifiers
    return 0;
  }
}

function shouldRunOpportunisticCleanup() {
  const bytes = new Uint8Array(1);
  crypto.getRandomValues(bytes);
  // Roughly 1 in 20 requests (~5%)
  return bytes[0] < 13;
}

/**
 * Server-side D1 rate limiter.
 * Always derives keys from trusted server state / keyed hashed CF-Connecting-IP, never client input.
 */
export async function checkAndConsumeRateLimit(
  db,
  {
    key,
    maxAttempts = 5,
    windowSeconds = 900,
    blockSeconds = 900,
    cleanupProbabilityCheck = shouldRunOpportunisticCleanup,
  }
) {
  if (!db || !key) {
    return { allowed: false, retryAfterSeconds: 60 };
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  if (typeof cleanupProbabilityCheck === "function" && cleanupProbabilityCheck()) {
    await pruneExpiredRateLimits(db, nowIso);
  }

  const existing = await db
    .prepare(
      "SELECT attempts, window_started_at, window_reset_at, locked_until FROM rate_limits WHERE key = ? LIMIT 1"
    )
    .bind(key)
    .first();

  if (existing?.locked_until) {
    const lockedUntilMs = Date.parse(existing.locked_until);
    if (Number.isFinite(lockedUntilMs) && lockedUntilMs > nowMs) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((lockedUntilMs - nowMs) / 1000)),
      };
    }
  }

  const existingResetMs = existing?.window_reset_at ? Date.parse(existing.window_reset_at) : 0;
  const windowExpired = !existing || !Number.isFinite(existingResetMs) || existingResetMs <= nowMs;

  if (windowExpired) {
    const nextResetIso = new Date(nowMs + windowSeconds * 1000).toISOString();
    await db
      .prepare(
        `INSERT INTO rate_limits (key, attempts, window_started_at, window_reset_at, locked_until)
         VALUES (?, 1, ?, ?, NULL)
         ON CONFLICT(key) DO UPDATE SET
           attempts = 1,
           window_started_at = excluded.window_started_at,
           window_reset_at = excluded.window_reset_at,
           locked_until = NULL`
      )
      .bind(key, nowIso, nextResetIso)
      .run();

    return { allowed: true, remaining: Math.max(0, maxAttempts - 1) };
  }

  const nextAttempts = Number(existing.attempts || 0) + 1;
  if (nextAttempts > maxAttempts) {
    const lockUntilIso = new Date(nowMs + blockSeconds * 1000).toISOString();
    await db
      .prepare("UPDATE rate_limits SET attempts = ?, locked_until = ? WHERE key = ?")
      .bind(nextAttempts, lockUntilIso, key)
      .run();

    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, blockSeconds),
    };
  }

  await db
    .prepare("UPDATE rate_limits SET attempts = ? WHERE key = ?")
    .bind(nextAttempts, key)
    .run();

  return {
    allowed: true,
    remaining: Math.max(0, maxAttempts - nextAttempts),
  };
}

export async function resetRateLimit(db, key) {
  if (!db || !key) return;
  try {
    await db.prepare("DELETE FROM rate_limits WHERE key = ?").bind(key).run();
  } catch {
    // Best-effort reset must never fail login flow
  }
}
