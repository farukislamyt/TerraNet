const CACHE_NAME = "terranet-shell-v22";
const APP_SHELL = [
  "./",
  "./index.html",
  "./offline.html",
  "./manifest.webmanifest",
  "./css/network.css",
  "./js/profile.js",
  "./js/chat.js",
  "./js/components/app-shell.js",
  "./js/components/page-header.js",
  "./js/components/bottom-nav.js",
  "./js/config.js",
  "./js/core/theme.js",
  "./js/components/toast.js",
  "./assets/icons/icon.svg"
];
self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});
self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith("terranet-") && key !== CACHE_NAME).map(key => caches.delete(key))
  )));
  self.clients.claim();
});
self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;
  if (new URL(request.url).pathname.endsWith("/js/config.js")) {
    event.respondWith(fetch(request).then(response => {
      if (response.ok) caches.open(CACHE_NAME).then(cache => cache.put(request, response.clone()));
      return response;
    }).catch(() => caches.match(request)));
    return;
  }
  if (request.mode === "navigate") {
    event.respondWith(fetch(request).then(async response => {
      const page = response.status === 404
        ? await fetch(new URL("./index.html", self.registration.scope))
        : response;
      if (page.ok) caches.open(CACHE_NAME).then(cache => cache.put("./index.html", page.clone()));
      return page;
    }).catch(async () => (await caches.match(request)) || (await caches.match("./index.html")) || (await caches.match("./offline.html"))));
    return;
  }
  event.respondWith(caches.match(request).then(cached => cached || fetch(request).then(response => {
    if (response.ok) {
      const copy = response.clone();
      caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
    }
    return response;
  })));
});

self.addEventListener("push", event => {
  event.waitUntil((async () => {
    let payload = {};
    try { payload = event.data ? event.data.json() : {}; } catch {}
    const title = payload.title || "TerraNet";
    const options = {
      body: payload.body || "You have new activity. Open TerraNet to check.",
      icon: "./assets/icons/icon.svg",
      badge: "./assets/icons/icon.svg",
      tag: payload.tag || "terranet-activity",
      renotify: true,
      data: { url: payload.url || "./#discover" },
      vibrate: [120, 60, 120]
    };
    await self.registration.showNotification(title, options);
  })());
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const scopeUrl = new URL(self.registration.scope);
  let targetUrl;
  try {
    targetUrl = new URL(event.notification.data?.url || "./#discover", scopeUrl);
    if (targetUrl.origin !== scopeUrl.origin || !targetUrl.pathname.startsWith(scopeUrl.pathname)) {
      targetUrl = new URL("./#discover", scopeUrl);
    }
  } catch {
    targetUrl = new URL("./#discover", scopeUrl);
  }
  const target = targetUrl.href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if (new URL(client.url).origin === scopeUrl.origin && new URL(client.url).pathname.startsWith(scopeUrl.pathname)) {
        if ("focus" in client) await client.focus();
        if ("navigate" in client && client.url !== target) await client.navigate(target);
        return;
      }
    }
    if (self.clients.openWindow) await self.clients.openWindow(target);
  })());
});
