// ختمتنا — offline support.
// The site's pages come from the network first (so updates show) and are kept for when there is no internet; the app
// itself (its page, script, style, the Arabic letters of its font) is kept when a new version installs, so the site opens
// offline after a single visit and right after an update. On a weak signal a kept copy opens after 3 s.
// Mushaf pages, tafsir and fonts are kept after the first visit and served from the device.
// Recitations and the database are never cached here.
const DATA = "kt-data-v2"; // public/pages, public/tafsir, public/fonts, public/icons: change the name whenever they change
const APP = "kt-app-8d138b0f-202612022235"; // the site itself: a new name on every deploy (written by scripts/publish.sh)
const isData = (path) => /\/(pages|tafsir|fonts|icons)\//.test(path);

const SCOPE = self.registration.scope;
/** the app of this version, kept before it takes over: if any of it cannot be fetched, the install fails and the
 *  version already kept stays in use (the browser tries again later) */
async function keepApp() {
  const c = await caches.open(APP);
  const res = await fetch(SCOPE, { cache: "no-cache" });
  if (!res.ok) throw new Error("the app's page");
  const html = await res.clone().text();
  await c.put(SCOPE, res);
  const own = (u, base) => {
    const x = new URL(u, base);
    return x.origin === self.location.origin ? x.href : null;
  };
  const files = [...html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)="([^"]+)"/g)]
    .map((m) => own(m[1], SCOPE))
    .filter((u) => u && /\/assets\/[^/?#]+\.(?:js|css)$|\/manifest\.webmanifest$/.test(u));
  await c.addAll([...new Set(files)]);
  // the Arabic letters of the site's own font, named in its style: kept too, best effort
  for (const u of files.filter((f) => f.endsWith(".css"))) {
    try {
      const css = await (await c.match(u)).text();
      const fonts = [...css.matchAll(/url\(["']?([^"')]+\.woff2)["']?\)/g)].map((m) => own(m[1], u)).filter((f) => f && /tajawal-arabic-(400|700|800)-normal/.test(f));
      await c.addAll([...new Set(fonts)]);
    } catch {
      /* the letters come with the first visit instead */
    }
  }
}
self.addEventListener("install", (e) => e.waitUntil(keepApp().then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== DATA && k !== APP).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const keep = (name, req, res) => {
  if (res.ok) {
    const copy = res.clone();
    caches.open(name).then((c) => c.put(req, copy));
  }
  return res;
};

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // audio, database: straight to the network

  if (req.mode === "navigate") {
    // the network first; a kept copy after 3 s without an answer (a weak signal), or at once when there is no network
    const kept = () => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match(SCOPE));
    e.respondWith(
      (async () => {
        const net = fetch(req).then((res) => keep(APP, req, res));
        try {
          const first = await Promise.race([net, new Promise((r) => setTimeout(r, 3000, null))]);
          if (first) return first;
          const hit = await kept();
          if (hit) {
            e.waitUntil(net.catch(() => undefined)); // the fresh copy is still kept for next time
            return hit;
          }
          return await net;
        } catch {
          return (await kept()) || Response.error();
        }
      })(),
    );
    return;
  }
  const name = isData(url.pathname) ? DATA : APP;
  e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => keep(name, req, res))));
});
