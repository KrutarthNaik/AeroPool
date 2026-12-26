// AeroPool Safe Service Worker
// Caches ONLY non-sensitive static shell assets and /offline fallback.
// NEVER caches /api/*, authenticated routes (/passenger, /driver, /admin),
// /track/* live share pages, Supabase auth, or Razorpay checkout traffic.

const CACHE_NAME = "aeropool-shell-v2";
const STATIC_ASSETS = ["/offline", "/icons/icon.svg", "/icons/icon-192.png", "/icons/icon-512.png"];

const BYPASS_PREFIXES = [
  "/api/",
  "/auth/",
  "/push/onesignal/",
  "/passenger",
  "/driver",
  "/admin",
  "/track/",
  "/sign-in",
  "/sign-up",
  "/forgot-password",
  "/reset-password",
  "/unauthorized",
  "/register",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (BYPASS_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) return;

  // Navigation requests: network-first, falling back to /offline when disconnected.
  if (req.mode === "navigate") {
    event.respondWith(fetch(req).catch(() => caches.match("/offline")));
    return;
  }

  // Static icon assets: cache-first.
  if (url.pathname.startsWith("/icons/")) {
    event.respondWith(
      caches.match(req).then((hit) => hit || fetch(req)),
    );
  }
});
