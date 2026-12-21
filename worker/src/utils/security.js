export function getSecurityHeaders(request) {
  const headers = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    "Permissions-Policy": "geolocation=(), microphone=(), camera=()",
    "Cache-Control": "no-store",
  };

  try {
    if (new URL(request.url).protocol === "https:") {
      headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains";
    }
  } catch {
    // Ignore malformed URL check; response headers remain safe
  }

  return headers;
}
