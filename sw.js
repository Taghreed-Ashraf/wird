// Offline cache + the isolation headers that multi-threaded speech recognition needs.
const VERSION = "wird-2";
const SHELL = ["./", "index.html", "app.css", "app.js", "services.js", "pipeline.js", "ctc.js", "audio.js", "pcm-worklet.js",
  "engine-worker.js", "quran-worker.js", "manifest.webmanifest", "data/vocab.json", "data/quran.json", "data/pylib.zip",
  "fonts/HafsSmart_08.ttf", "icons/icon-192.png", "icons/icon-512.png"];
self.addEventListener("install", (e) => e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if ((/^wird-\d+$/.test(k) && k !== VERSION) || k === "wird-model-v1") await caches.delete(k);
  await self.clients.claim();
})()));
function isolate(r) {
  if (!r || r.status === 0 || r.type === "error") return r;
  const h = new Headers(r.headers);
  h.set("Cross-Origin-Embedder-Policy", "require-corp"); h.set("Cross-Origin-Opener-Policy", "same-origin");
  h.set("Cross-Origin-Resource-Policy", "cross-origin");
  return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
}
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  const own = url.origin === location.origin, cdn = url.origin === "https://cdn.jsdelivr.net";
  if (e.request.method !== "GET" || !(own || cdn) || url.pathname.includes("/__test/")) return; // the model is cached by the engine itself
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const hit = await cache.match(e.request, { ignoreSearch: own });
    if (hit) return isolate(hit);
    const r = await fetch(cdn ? new Request(url.href, { mode: "cors", credentials: "omit" }) : e.request);
    if (r.status === 200) await cache.put(own ? url.origin + url.pathname : url.href, r.clone()).catch(() => {});
    return isolate(r);
  })());
});
