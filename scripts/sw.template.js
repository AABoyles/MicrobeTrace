// @ts-check
// MicrobeTrace service worker (#194). Lets the app load offline and updates it
// without surprises: a new version is fetched in the background, waits until
// the user agrees (the page asks, then sends SKIP_WAITING), and only then
// replaces the old one. This file is the template: `npm run cache` (scripts/build-sw.js)
// fills in the block below and writes the result to sw.js, which is not committed (#325).

/* global self, caches, CACHE, PRECACHE, BACKGROUND, BUNDLES, VIEWS -- filled in by build-sw.js */

// BEGIN GENERATED (scripts/build-sw.js)
// (replaced by `npm run cache`: the cache name and the list of files to precache)
// END GENERATED

// The worker's global scope, typed as a service worker's (registration, clients, skipWaiting),
// which the webworker lib's `self` lacks (#433). It is the same object as `self`.
const sw = /** @type {ServiceWorkerGlobalScope} */ (/** @type {unknown} */ (self));

const PREFIX = "microbetrace-";
const scope = sw.registration.scope;
const INDEX = new URL("index.html", scope).href;

// A bundle's name holds a hash of its content (dist/bundle.NAME.HASH.js, #355), so the same
// name in an older cache is the same bytes. A new version takes this version's bundles (BUNDLES)
// from the older caches rather than fetching them again. An older bundle that is no longer
// used has no name here, so it is left behind with its cache.
const bundleUrls = new Set(BUNDLES.map(file => new URL(file, scope).href));
const HASHED = /\/dist\/bundle\.[a-z]+\.[0-9a-f]{10}\.(js|css)$/;

// The older caches' copies of this version's bundles, as a map from URL to response
const olderBundles = () => caches.keys()
  .then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(name => caches.open(name).then(older =>
    Promise.all([...bundleUrls].map(url => older.match(url).then(hit => hit && /** @type {[string, Response]} */ ([url, hit]))))))))
  .then(lists => new Map(lists.flat().filter(Boolean)))
  .catch(() => new Map());

// Only the app shell is precached (#343): scripts/build-sw.js says what it holds.
// The rest of the app is fetched once the page asks (saveForOffline, #531); a file outside
// both lists (the map's places and detailed tiles, the install icons) is cached by the fetch
// handler below the first time it is fetched, and a new version fetches again the ones the
// old version had cached (warm, run when it activates).
sw.addEventListener("install", event => {
  // Revalidate every file with the server ("no-cache"), so a stale copy can't be frozen into the
  // new version, but take the HTTP cache's copy when the server says it is current (#421): on a
  // first visit the page has just downloaded most of the shell, and fetching it all again
  // ("reload", as before) nearly doubled what a first visit downloads.
  // No skipWaiting() here: the page offers the reload instead. (With no older
  // worker there is nothing to wait for, so the first install activates at once.)
  // A shell bundle an older version holds is copied, not fetched (#355); the rest are fetched.
  event.waitUntil(caches.open(CACHE).then(cache => olderBundles().then(older => {
    const urls = PRECACHE.map(file => new URL(file, scope).href);
    return cache.addAll(urls.filter(url => !older.has(url)).map(url => new Request(url, { cache: "no-cache" })))
      .then(() => Promise.all(urls.filter(url => older.has(url)).map(url => cache.put(url, older.get(url)))));
  })));
});

// Fetches again, for the new version, the files the old versions cached on use (the
// other views and the lazy libraries), so that what a person has opened keeps opening
// offline after an update. Best effort: a file that has gone or can't be fetched is
// left for its first use, and a failure here never fails the update. The data/ and
// demo/ files are carried over instead (see CARRIED), since they are not code.
//
// It runs in activate, not install (#343): install finishes when the shell is cached, so
// the page can offer the update at once instead of after re-fetching every view and
// library a person ever opened. The trade-off: between the new version taking over and
// warm finishing, a file not yet re-fetched is fetched from the network on use (and kept),
// so someone who goes offline in that short window can miss a view they had open before.
// The old caches are deleted only when warm is done, because it reads them.
// Bundles are not warmed: the ones this version uses are carried over on activate, and an
// older bundle (its name has changed) has nothing to fetch again.
// Nor is the background list (#531): the page has it fetched once it has started, at low
// priority. Warming it here would hold up the reloaded page, whose requests wait until the
// worker has activated, while a megabyte downloads.
const warm = cache => caches.keys()
  .then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(name => caches.open(name).then(previous => previous.keys()))))
  .then(lists => {
    const urls = new Set(lists.flat().map(request => request.url));
    const wanted = [...urls].filter(url => url.startsWith(sw.location.origin) && !backgroundUrls.has(url) &&
      !CARRIED.test(new URL(url).pathname) && !HASHED.test(new URL(url).pathname));
    return Promise.all(wanted.map(url => cache.match(url).then(hit => hit ||
      fetch(new Request(url, { cache: "reload" })).then(response => response.ok && response.type === "basic" ? keep(cache, url, response) : null))));
  })
  .catch(() => {});

// The rest of the app, fetched in the background (#531): the page asks once it has started and is
// idle (SAVE_FOR_OFFLINE), so the fetches never compete with startup, and the worker fetches what
// its cache lacks, a few files at a time, at low priority. The page is told how far it has got
// (OFFLINE_STATUS: files saved of the total), for the indicator in the menu bar. With fetch: false
// it only counts (the page asks that with data saver on). Best effort, like warm: a file that
// can't be fetched is counted as failed and left for its first use, or the next time the page asks.
// It stops when a newer version is installing or waiting: the server has that version's files
// now, and they must not go into this version's cache.
const AT_ONCE = 4;
const everyUrl = [...PRECACHE, ...BACKGROUND].map(file => new URL(file, scope).href);
const backgroundUrls = new Set(BACKGROUND.map(file => new URL(file, scope).href));
const newerVersion = () => !!(sw.registration.installing || sw.registration.waiting);

// One run at a time: a page that asks while one is under way hears from that run
const listeners = new Set();
let saving = null;
const tell = status => listeners.forEach(listener => listener(status));
const saveForOffline = (fetchMissing, listener) => {
  listeners.add(listener);
  if (!saving) {
    saving = save(fetchMissing).catch(() => {}).finally(() => {
      saving = null;
      listeners.clear();
    });
  }
  return saving;
};

const save = fetchMissing => caches.open(CACHE).then(async cache => {
  const have = new Set((await cache.keys()).map(request => request.url));
  const missing = everyUrl.filter(url => !have.has(url));
  const status = { saved: everyUrl.length - missing.length, total: everyUrl.length, failed: 0, done: false, newer: false };
  tell({ ...status });
  if (fetchMissing) {
    let next = 0;
    const fetchNext = async () => {
      while (next < missing.length) {
        if (newerVersion()) {
          status.newer = true;
          return;
        }
        const url = missing[next++];
        try {
          const response = await fetch(new Request(url, { cache: "no-cache", priority: "low" }));
          if (response.ok && response.type === "basic") {
            await cache.put(url, response);
            status.saved++;
          } else status.failed++;
        } catch {
          status.failed++;
        }
        tell({ ...status });
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, fetchNext));
  }
  status.done = true;
  tell({ ...status });
});

// The views whose every file is in the cache (#532), by name, so that offline the View menu can
// turn away the others rather than fail to open them. VIEWS lists each view's files past the shell.
const viewsSaved = () => caches.open(CACHE).then(async cache => {
  const have = new Set((await cache.keys()).map(request => request.url));
  return Object.fromEntries(Object.entries(VIEWS).map(([view, files]) => [view, files.every(file => have.has(new URL(file, scope).href))]));
});

sw.addEventListener("message", event => {
  const data = event.data;
  if (!data) return;
  if (data.type === "SKIP_WAITING") sw.skipWaiting();
  else if (data.type === "VIEWS_SAVED") {
    const client = event.source;
    event.waitUntil(viewsSaved().then(saved => {
      if (client) client.postMessage({ type: "VIEWS_SAVED", saved });
    }));
  }
  else if (data.type === "SAVE_FOR_OFFLINE") {
    const client = event.source;
    event.waitUntil(saveForOffline(data.fetch !== false, status => {
      if (client) client.postMessage({ type: "OFFLINE_STATUS", ...status });
    }));
  }
});

// Files cached on first use that are data, not code (the map boundaries in data/
// and the demo session in demo/) are carried into the new version's cache
// before the old one goes, so offline use keeps them across updates (#296).
// They are data, not code, so an older copy can't mix versions of the app; and online
// they are asked of the network first (FRESH_FIRST), so a carried copy is only the offline one.
// This version's bundles are carried the same way (#355): by name they are the same bytes.
// The map's detailed tiles (#504) are carried too: they sit in a folder named for their build
// (geodata/<version>/), so an old tile can't be taken for a new one. The manifest that names the
// folder (geodata/manifest.json) is not carried; see GEODATA_MANIFEST below.
const CARRIED = /\/(data|demo)\/|\/geodata\/[^/]+\//;

const GEODATA_MANIFEST = /\/geodata\/manifest\.json$/;

// The data/ and demo/ files are asked of the network first, and the cache only offline. Kept on
// first use (or in the background, for the map's boundaries) and carried across updates, they
// were served from the cache ever after: a browser that had the demo session before it was
// rebuilt (#297), or the cities and county points before they changed (#520, #96229e8), kept the
// old copies for good, through every update and a hard refresh. Asked with no-cache, an
// unchanged file costs the server's "not modified", and a changed one replaces the cached copy.
const FRESH_FIRST = /\/(data|demo)\//;

sw.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => keys.filter(k => k.startsWith(PREFIX) && k !== CACHE))
      .then(old => caches.open(CACHE).then(cache =>
        Promise.all(old.map(name => caches.open(name).then(previous => previous.keys().then(requests =>
          Promise.all(requests.filter(r => CARRIED.test(new URL(r.url).pathname) || bundleUrls.has(r.url)).map(r =>
            cache.match(r).then(hit => { if (!hit) return previous.match(r).then(response => response && keep(cache, r.url, response)); })))))))
        // Take over first, so the page reloads without waiting on the warm-up
        .then(() => sw.clients.claim())
        .then(() => warm(cache))
        .then(() => Promise.all(old.map(k => caches.delete(k))))))
  );
});

// The headers that make the page cross-origin isolated (#481), and the features it turns off,
// as server.js sends them (test/unit/sw.test.js checks they match). GitHub Pages can send none
// of them, so the worker adds them to the page and to the workers' scripts it serves: COOP and
// COEP isolate the page, which lets the distance workers share the sequences (SharedArrayBuffer)
// rather than each get a copy, and a dedicated worker's script needs COEP too, or it is refused.
// A header the response already has (server.js sends them all) is left as it is, so the two never
// disagree. They are added as a response is served, never stored: the cache keeps the files as
// they came. The first visit isn't covered, since the worker isn't there yet (it registers after
// load, #421); the page runs without isolation then, and the code that shares checks
// crossOriginIsolated first.
const ADDED_HEADERS = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Permissions-Policy":
    "accelerometer=(), bluetooth=(), camera=(), display-capture=(), fullscreen=(), " +
    "geolocation=(), gyroscope=(), hid=(), magnetometer=(), microphone=(), midi=(), " +
    "payment=(), serial=(), usb=(), clipboard-write=(self)",
};
// Statuses whose response can't have a body
const NULL_BODY = new Set([101, 103, 204, 205, 304]);

// The response with the ADDED_HEADERS it lacks. Only a plain response from this origin (or one
// made here) is remade: a redirect or an opaque response is passed on as it is, since remaking it
// would break it, and one that already has every header needs no copy.
const withAddedHeaders = response => {
  if (!response || (response.type !== "basic" && response.type !== "default") || response.redirected || response.status < 200) return response;
  const missing = Object.keys(ADDED_HEADERS).filter(name => !response.headers.has(name));
  if (!missing.length) return response;
  const headers = new Headers(response.headers);
  for (const name of missing) headers.set(name, ADDED_HEADERS[name]);
  return new Response(NULL_BODY.has(response.status) ? null : response.body, { status: response.status, statusText: response.statusText, headers });
};

// Stores a response in the cache, best effort (#609). Once the map's geodata and the rest of the
// app fill the origin's storage, a put can fail with a quota error; that must not reject the fetch
// that asked, or the failure is left as an unhandled rejection in the worker. The page still gets
// the response, and the file is fetched again the next time it is asked for.
/** @param {Cache} cache @param {string} url @param {Response} response */
const keep = (cache, url, response) => cache.put(url, response).catch(() => {});

// Navigations: app shell. The page comes from the current cache version, like
// every asset it loads, so a reload never mixes a new index.html with old
// scripts (#211). The root URL means index.html; the network is only asked for
// pages that aren't cached. The browser re-fetches sw.js on navigation, which is
// how a new version is found; it then waits for the user (see src/index.js).
// Everything else from this origin: cache first, since the cache holds one
// consistent version (replaced as a whole on update); files not precached (the
// other views, the lazy libraries, data/, demo/) are fetched, then kept for next time.
sw.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || !request.url.startsWith(sw.location.origin)) return;
  if (request.headers.has("range")) return;

  if (request.mode === "navigate") {
    const path = new URL(request.url).pathname;
    const isRoot = path.endsWith("/") || path.endsWith("/index.html");
    event.respondWith(
      caches.open(CACHE).then(cache => cache.match(isRoot ? INDEX : request, { ignoreSearch: true }))
        .then(hit => hit || fetch(request))
        .then(withAddedHeaders)
    );
    return;
  }
  // The map's geodata manifest (#504) is asked of the network first, and the cache only offline:
  // the detailed data is built apart from the app, so a site can get new tiles (in a new folder,
  // which the manifest names) without a new version of the app to fetch them with.
  if (GEODATA_MANIFEST.test(new URL(request.url).pathname)) {
    event.respondWith(caches.open(CACHE).then(cache => fetch(request).then(response => {
      if (response.ok && response.type === "basic") keep(cache, request.url.split("?")[0], response.clone());
      return response;
    }, () => cache.match(request, { ignoreSearch: true }).then(hit => hit || Response.error()))));
    return;
  }
  // data/ and demo/: the network first, the cache offline (see FRESH_FIRST). Stored under the
  // plain URL, as below; a failed answer from the server falls back to the cached copy too.
  if (FRESH_FIRST.test(new URL(request.url).pathname)) {
    const plain = new URL(request.url);
    plain.search = "";
    event.respondWith(caches.open(CACHE).then(cache => fetch(request, { cache: "no-cache" }).then(response => {
      if (response.ok && response.type === "basic") {
        keep(cache, plain.href, response.clone());
        return response;
      }
      return cache.match(plain.href).then(hit => hit || response);
    }, () => cache.match(plain.href).then(hit => hit || Response.error()))));
    return;
  }
  // A dedicated worker's script needs COEP when the page has it (#481)
  const isWorker = request.destination === "worker";

  event.respondWith(
    caches.open(CACHE).then(cache =>
      // The query string is ignored (#420): a file's bytes don't depend on it, and keying on it
      // left a copy in the cache for every variant (a ?v= or a cache-buster) a page ever asked for.
      // A file is stored under its plain URL, so the variants share one entry.
      cache.match(request, { ignoreSearch: true }).then(hit => hit || fetch(request).then(response => {
        if (response.ok && response.type === "basic") {
          const plain = new URL(request.url);
          plain.search = "";
          keep(cache, plain.href, response.clone());
        }
        return response;
      })).then(response => isWorker ? withAddedHeaders(response) : response))
  );
});
