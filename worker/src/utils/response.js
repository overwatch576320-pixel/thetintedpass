import { getCorsHeaders } from "./cors.js";
import { getSecurityHeaders } from "./security.js";

export function jsonResponse(payload, { status = 200, request, env, headers = {} } = {}) {
  const mergedHeaders = {
    "Content-Type": "application/json; charset=utf-8",
    ...getSecurityHeaders(request),
    ...getCorsHeaders(request, env),
    ...headers,
  };

  return new Response(JSON.stringify(payload), {
    status,
    headers: mergedHeaders,
  });
}

export function errorResponse(status, message, request, env, extraHeaders = {}) {
  return jsonResponse(
    {
      ok: false,
      error: message,
    },
    {
      status,
      request,
      env,
      headers: extraHeaders,
    }
  );
}
