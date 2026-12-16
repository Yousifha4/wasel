/* بداية — service worker
   نسخة الكاش بتتغير مع كل build، وأي كاش قديم بيتشال عند التنشيط.
   الصفحة نفسها بتتجاب من الشبكة الأول (عشان مفيش نسخة قديمة تعلق)، والكاش هو الاحتياطي وقت مفيش نت. */
const V = "v111";
const CACHE = "wasel-" + V;
const SCOPE = new URL("./", self.location.href).pathname;
const SHELL = ["./", "./index.html"];
const FONT_CSS =
  "https://fonts.googleapis.com/css2?family=Cairo:wght@300;400;500&family=IBM+Plex+Sans+Arabic:wght@300;400;500;600;700&display=swap";

self.addEventListener("install", function (event) {
  event.waitUntil(
    (async function () {
      const cache = await caches.open(CACHE);
      for (const url of SHELL) {
        try {
          const res = await fetch(new Request(url, { cache: "reload" }));
          if (res && res.ok) await cache.put(url, res.clone());
        } catch (e) {}
      }
      try {
        const res = await fetch(new Request(FONT_CSS, { mode: "cors" }));
        if (res && (res.ok || res.type === "opaque")) await cache.put(FONT_CSS, res.clone());
      } catch (e) {}
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    (async function () {
      const keys = await caches.keys();
      await Promise.all(
        keys.map(function (k) {
          return k === CACHE ? null : caches.delete(k);
        })
      );
      await self.clients.claim();
    })()
  );
});

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  try {
    const res = await fetch(request);
    if (res && (res.ok || res.type === "opaque")) await cache.put(request, res.clone());
    return res;
  } catch (e) {
    return hit || Response.error();
  }
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  const network = fetch(request)
    .then(function (res) {
      if (res && res.ok) cache.put(request, res.clone());
      return res;
    })
    .catch(function () {
      return null;
    });
  return hit || (await network) || Response.error();
}

async function networkFirstNavigation(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match("./index.html");
  try {
    const res = await Promise.race([
      fetch(request, { cache: "no-store" }),
      new Promise(function (_, reject) {
        setTimeout(function () {
          reject(new Error("timeout"));
        }, 3500);
      }),
    ]);
    if (res && res.ok) await cache.put("./index.html", res.clone());
    return res;
  } catch (e) {
    if (cached) return cached;
    return fetch(request).catch(function () {
      return Response.error();
    });
  }
}

self.addEventListener("fetch", function (event) {
  const request = event.request;
  if (request.method !== "GET") return;

  let url;
  try {
    url = new URL(request.url);
  } catch (e) {
    return;
  }

  /* رقم النسخة بيتقرا من الشبكة على طول — عمره ما يتقدم من الكاش */
  if (url.pathname.slice(-13) === "/version.json" || url.pathname === SCOPE + "version.json") return;

  /* الخطوط: من الكاش الأول، وبتتحدث لما النت يبقى موجود */
  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") {
    event.respondWith(cacheFirst(request));
    return;
  }

  /* أي حاجة برّه الموقع (سوبابيز مثلًا) بتعدي زي ما هي — مفيش كاش */
  if (url.origin !== self.location.origin) return;
  if (url.pathname.indexOf(SCOPE) !== 0) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirstNavigation(request));
    return;
  }

  event.respondWith(staleWhileRevalidate(request));
});
