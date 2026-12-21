const DEFAULT_ALLOWED_ORIGINS = ["https://thetintedpass.in"];

export function normalizeValidOrigin(rawOrigin) {
  if (typeof rawOrigin !== "string") return null;
  const trimmed = rawOrigin.trim();
  if (!trimmed || trimmed === "null") return null;

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  // Must match canonical URL origin (no path, query, fragment, userinfo, or trailing slash)
  if (parsed.origin !== trimmed) return null;

  if (parsed.protocol === "https:") {
    return parsed.origin;
  }

  if (
    parsed.protocol === "http:" &&
    (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
  ) {
    return parsed.origin;
  }

  return null;
}

export function getAllowedOrigins(env) {
  const raw = env?.ALLOWED_ORIGINS;
  if (!raw || typeof raw !== "string") {
    return DEFAULT_ALLOWED_ORIGINS;
  }

  const parsed = raw
    .split(",")
    .map((origin) => normalizeValidOrigin(origin))
    .filter(Boolean);

  return parsed.length > 0 ? parsed : DEFAULT_ALLOWED_ORIGINS;
}

export function isOriginAllowed(origin, env) {
  const canonical = normalizeValidOrigin(origin);
  if (!canonical) return false;
  return getAllowedOrigins(env).includes(canonical);
}

export function getCorsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const headers = {
    Vary: "Origin",
  };

  const canonical = normalizeValidOrigin(origin);
  if (canonical && isOriginAllowed(canonical, env)) {
    headers["Access-Control-Allow-Origin"] = canonical;
    headers["Access-Control-Allow-Credentials"] = "true";
    headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, PATCH, DELETE, OPTIONS";
    headers["Access-Control-Allow-Headers"] = "Content-Type, X-CSRF-Token";
    headers["Access-Control-Max-Age"] = "86400";
  }

  return headers;
}
