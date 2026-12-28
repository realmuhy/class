// Service worker: lets the site open without internet.
const CACHE = "class-hub-v1";
const SDK = "https://www.gstatic.com/firebasejs/13.5.1"; // keep the same version as app.js
const APP = ["./", "index.html", "styles.css", "app.js", "firebase-config.js", "manifest.webmanifest", "icon-192.png"];
const LIBS = ["app", "auth", "firestore"].map((n) => `${SDK}/firebase-${n}.js`);

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE).then((cache) =>
    // One failed download must not cancel the others.
    Promise.allSettled([...APP, ...LIBS].map((url) => cache.add(url)))));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith("class-hub-") && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function fromNetwork(request) {
  const response = await fetch(request);
  if (response.status === 200 || response.type === "opaque") {
    const copy = response.clone();
    caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || request.headers.has("range")) return;
  const url = new URL(request.url);

  if (url.origin === location.origin) {
    // Your own files: newest version when online, saved copy when offline or very slow.
    event.respondWith((async () => {
      const saved = await caches.match(request);
      const fresh = fromNetwork(request);
      if (!saved) return fresh;
      const slow = new Promise((resolve) => setTimeout(resolve, 4000, saved));
      return Promise.race([fresh.then((r) => (r.ok ? r : saved), () => saved), slow]);
    })());
  } else if (request.url.startsWith(SDK) || ["fonts.googleapis.com", "fonts.gstatic.com"].includes(url.hostname)) {
    // Libraries and fonts never change at the same address: saved copy first.
    event.respondWith(caches.match(request).then((saved) => saved || fromNetwork(request)));
  }
  // Everything else (Firestore, sign-in, Drive) goes straight to the network.
});
