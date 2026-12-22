import { handleAdminRequest } from "./routes/admin.js";
import { handlePublicAnalytics } from "./routes/analytics.js";
import { handleGetContent } from "./routes/content.js";
import { handlePublicEnquiries } from "./routes/enquiries.js";
import { handleHealth } from "./routes/health.js";
import { getCorsHeaders, isOriginAllowed } from "./utils/cors.js";
import { errorResponse } from "./utils/response.js";
import { getSecurityHeaders } from "./utils/security.js";

function normalizePathname(pathname) {
  if (pathname.length > 1 && pathname.endsWith("/")) {
    return pathname.slice(0, -1);
  }
  return pathname;
}

export default {
  async fetch(request, env, ctx) {
    try {
      const origin = request.headers.get("Origin");
      if (request.method === "OPTIONS") {
        if (origin && !isOriginAllowed(origin, env)) {
          return errorResponse(403, "Origin not allowed", request, env);
        }

        return new Response(null, {
          status: 204,
          headers: {
            ...getSecurityHeaders(request),
            ...getCorsHeaders(request, env),
          },
        });
      }

      const url = new URL(request.url);
      const pathname = normalizePathname(url.pathname);

      // Public routes (must remain accessible without administrator authentication)
      if (pathname === "/api/health") {
        if (request.method !== "GET") {
          return errorResponse(405, "Method not allowed", request, env, {
            Allow: "GET, OPTIONS",
          });
        }
        return await handleHealth(request, env);
      }

      if (pathname === "/api/content") {
        if (request.method !== "GET") {
          return errorResponse(405, "Method not allowed", request, env, {
            Allow: "GET, OPTIONS",
          });
        }
        return await handleGetContent(request, env);
      }

      if (pathname === "/api/enquiries") {
        return await handlePublicEnquiries(request, env);
      }

      if (pathname === "/api/analytics/pageview") {
        return await handlePublicAnalytics(request, env);
      }

      // Administrative routes (independently authenticated via Worker D1 sessions & CSRF protection)
      if (pathname === "/api/admin" || pathname.startsWith("/api/admin/")) {
        return await handleAdminRequest(pathname, request, env, ctx);
      }

      return errorResponse(404, "Not found", request, env);
    } catch (err) {
      console.error(
        "Unhandled Worker error:",
        err instanceof Error ? err.message : "unknown_error"
      );
      return errorResponse(500, "Internal server error", request, env);
    }
  },
};
