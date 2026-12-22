// Admin-only pass-through Service Worker for Android standalone Web App installability.
// Strictly performs zero offline caching of API calls, sessions, drafts, or enquiries.
self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) {
    return;
  }
  if (url.pathname === "/admin" || url.pathname.startsWith("/admin/")) {
    event.respondWith(fetch(event.request));
  }
});
