import { getApiBaseUrl } from "./lib/adminAuth";

/**
 * First-party privacy-respecting page-view tracker.
 * - Excludes `/admin` routes so studio operations never distort customer analytics.
 * - Country/city/device detection is resolved at the Cloudflare Edge on `POST /api/analytics/pageview`
 *   without setting cookies or storing raw IP addresses.
 */
export async function trackPageView(path) {
  const cleanPath = typeof path === "string" && path.trim() ? path.split("?")[0].trim() : "/";
  if (cleanPath === "/admin" || cleanPath.startsWith("/admin/")) {
    return;
  }

  try {
    const apiBase = getApiBaseUrl();
    const payload = JSON.stringify({
      path: cleanPath,
      referrer: typeof document !== "undefined" ? document.referrer || "" : "",
    });

    fetch(`${apiBase}/api/analytics/pageview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payload,
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Non-blocking: never interrupt public navigation
  }
}
