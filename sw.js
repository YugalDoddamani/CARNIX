/*
 * CARNIX installability service worker.
 * This enables the Add to Home Screen / Install experience. It deliberately
 * does not cache the app, authenticated HTML, Supabase requests, or user data.
 * CARNIX requires a network connection for sign-in and database operations.
 */
self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});
