// Legacy Supabase page-view forwarding is retired; historical Supabase tables are preserved untouched.

function getCountry() {
  // Country is intentionally not guessed from IP.
  return "Unknown";
}

export async function trackPageView(path) {
  try {
    const event = {
      path,
      country: getCountry(),
      referrer: document.referrer || null,
      user_agent: navigator.userAgent,
    };

    // Local fallback is only visible in this browser and is not cross-visitor analytics.
    const local = JSON.parse(localStorage.getItem("ttp_local_views") || "[]");
    local.push({ ...event, created_at: new Date().toISOString() });
    localStorage.setItem("ttp_local_views", JSON.stringify(local.slice(-500)));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}
