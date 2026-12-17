// The service worker's precache list (#194, #343): the template has the markers
// build-sw.js fills in, the list it builds is the app shell (what startup loads, not
// the lazy libraries or the other views) and every file in it exists (a missing one makes cache.addAll, so the worker's
// install, fail), and the server never calls unversioned files immutable (#211).
// sw.js itself is generated and not committed (#325), so these render the
// template in memory. The list includes dist/, which needs `npm run bundle`.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const vm = require("node:vm");
const { shellList, backgroundList, viewFiles, viewNames, NOT_BACKGROUND, MAP_BOUNDARIES, appFiles, pageFiles, importsOf, cacheName, bundleFiles, render, templatePath, swPath, root, BEGIN, END } = require("../../scripts/build-sw.js");
const { minifyFile, MINIFIED } = require("../../scripts/build-site.js");
const { HASHED, readBundles } = require("../../scripts/bundle-names.js");

const template = fs.readFileSync(templatePath, "utf8");
const skip = fs.existsSync(path.join(root, "dist", "versions.json")) ? false : "dist/ is missing: run `npm run bundle`";

test("the template has one generated block, and the rest of the worker uses what it defines", () => {
  assert.strictEqual(template.split(BEGIN).length, 2);
  assert.strictEqual(template.split(END).length, 2);
  assert.ok(template.indexOf(BEGIN) < template.indexOf(END));
  assert.match(template, /caches\.open\(CACHE\)/);
  assert.match(template, /PRECACHE\.map/);
  assert.doesNotMatch(template, /const (CACHE|PRECACHE) =/, "the template must not define what is generated");
});

test("the page registers the worker at the site root, where build-sw.js writes it", () => {
  assert.strictEqual(path.relative(root, swPath), "sw.js");
  assert.match(fs.readFileSync(path.join(root, "src", "index.js"), "utf8"), /serviceWorker\.register\(scriptURL\("sw\.js"\)\)/);
});

test("every precached path exists, and the shell is rendered into the worker with a name for the whole app", { skip }, () => {
  const rendered = render(template);
  const listed = JSON.parse(rendered.match(/const PRECACHE = (\[[\s\S]*?\]);\n/)[1].replace(/,\s*\]$/, "]"));
  assert.ok(listed.length > 50);
  assert.deepStrictEqual(listed, shellList());
  assert.strictEqual(new Set(listed).size, listed.length);
  for (const file of listed) {
    assert.ok(fs.statSync(path.join(root, file), { throwIfNoEntry: false })?.isFile(), file + " is precached but missing");
  }
  // The name covers every file the app loads, so a changed view or lazy bundle is a new version
  assert.ok(rendered.includes('const CACHE = "' + cacheName(appFiles()) + '";'));
  assert.strictEqual(render(rendered), rendered, "rendering is not repeatable");
});

test("the shell and the list of bundles name hashed bundles only; the plain copies are for development (#355)", { skip }, () => {
  const rendered = render(template);
  const carried = JSON.parse(rendered.match(/const BUNDLES = (\[[\s\S]*?\]);\n/)[1].replace(/,\s*\]$/, "]"));
  assert.deepStrictEqual(carried, bundleFiles());
  assert.ok(carried.length >= 8, "the bundles are missing from the list");
  for (const file of carried) assert.match(file, HASHED, file + " is not a hashed name");
  for (const file of shellList().filter(f => f.startsWith("dist/bundle."))) assert.match(file, HASHED, file + " is precached under a plain name");
  assert.ok(shellList().includes(carried.find(f => /bundle\.primary\./.test(f) && f.endsWith(".js"))), "the page's bundle is not precached");
  assert.ok(!appFiles().includes("dist/bundle.primary.js"), "the plain copy is in the app's files");
  // A bundle's name is read from the manifest, offline too, so the manifest is precached
  assert.ok(shellList().includes("dist/bundles.json"), "the manifest is not in the shell");
});

test("the shell is the app's startup, not the whole app (#343)", { skip }, () => {
  const shell = shellList(), all = appFiles();
  // What a first visit needs
  // (The page's bundles are listed by their hashed names, which are what the page loads in production (#355))
  const primary = readBundles().primary;
  for (const file of ["index.html", "dist/" + primary.js, "dist/" + primary.css, "components/files.html",
    "components/files.js", "src/common.js", "src/views.js", "src/formats/shared.js", "src/webmcp.js", "src/webmcp/tool-index.js",
    "workers/parse-links.js", "vendor/papaparse.mjs", "fonts/bootstrap-icons.woff2"]) {
    assert.ok(shell.includes(file), file + " is needed at startup but not in the shell");
  }
  // What is cached when first used: the lazy libraries, the other views, cosmos.gl, and the
  // WebMCP tools, which src/webmcp.js imports only when WebMCP is turned on (#351)
  const lazy = fs.readdirSync(path.join(root, "dist")).filter(f => /^bundle\.(?!primary)/.test(f)).map(f => "dist/" + f);
  assert.ok(lazy.length >= 5, "the lazy bundles are missing");
  for (const file of [...lazy, "vendor/cosmos.min.js", "components/network.html", "components/network.js", "components/table.js",
    "src/webmcp/index.js", "src/webmcp/core.js", "src/webmcp/query/get-status.js", "src/webmcp/style/set-palette.js"]) {
    assert.ok(all.includes(file), file + " is not in the app");
    assert.ok(!shell.includes(file), file + " is precached, but it is loaded when first used");
  }
  for (const file of shell) assert.ok(all.includes(file), file + " is in the shell but not the app");
  const bytes = list => list.reduce((sum, file) => sum + fs.statSync(path.join(root, file)).size, 0);
  assert.ok(bytes(shell) < 0.6 * bytes(all), "the shell is most of the app");
});

test("the install icons are cached when first fetched, and the favicons are in the shell (#353)", { skip }, () => {
  // The browser fetches the manifest's icons only when the app is installed, so they are not
  // precached: they are cached the first time they are fetched, as lazy files are
  const shell = shellList();
  const installIcons = ["img/android-chrome-192x192.png", "img/android-chrome-512x512.png", "img/maskable-512x512.png"];
  for (const file of installIcons) {
    assert.ok(appFiles().includes(file), file + " is not in the app");
    assert.ok(!shell.includes(file), file + " is precached, but only an install fetches it");
  }
  for (const file of ["img/favicon-32x32.png", "img/favicon-48x48.png", "img/apple-touch-icon.png"]) {
    assert.ok(shell.includes(file), file + " is not precached, but the page's icons are");
  }
});

// Chrome's richer install dialog needs screenshots in the manifest: a wide one for desktops and one
// without form_factor for phones (#531). Each is a PNG of the size the manifest gives, and like the
// install icons only an install fetches them, so they are in neither the shell nor the background list.
test("the manifest has a wide and a narrow screenshot of their stated sizes, cached only when fetched (#531)", { skip }, () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
  const shots = manifest.screenshots || [];
  assert.ok(shots.some(shot => shot.form_factor === "wide"), "no wide screenshot, for desktops");
  assert.ok(shots.some(shot => shot.form_factor !== "wide"), "no narrow screenshot, for phones");
  const shell = shellList(), background = backgroundList();
  for (const shot of shots) {
    assert.strictEqual(shot.type, "image/png");
    assert.ok(shot.label, shot.src + " has no label");
    const png = fs.readFileSync(path.join(root, shot.src));
    assert.strictEqual(png.toString("latin1", 1, 4), "PNG", shot.src + " is not a PNG");
    const [width, height] = [png.readUInt32BE(16), png.readUInt32BE(20)];
    assert.strictEqual(shot.sizes, width + "x" + height, shot.src + " is " + width + "x" + height);
    // Chrome's limits: each side 320 to 3840 pixels, the long side at most 2.3 times the short
    assert.ok(Math.min(width, height) >= 320 && Math.max(width, height) <= 3840 && Math.max(width, height) / Math.min(width, height) <= 2.3);
    assert.strictEqual(shot.form_factor === "wide", width > height, shot.src + "'s form_factor doesn't match its shape");
    assert.ok(!shell.includes(shot.src) && !background.includes(shot.src), shot.src + " is fetched before an install asks for it");
  }
});

test("the shell follows the modules index.html loads", { skip }, () => {
  assert.ok(importsOf("src/mt.js").includes("src/common.js"));
  assert.ok(importsOf("src/common.js").includes("src/views.js"));
  assert.ok(importsOf("src/formats/index.js").includes("src/formats/fasta.js"));
  const shell = shellList();
  const local = pageFiles();
  assert.ok(local.length > 5);
  for (const file of local) assert.ok(shell.includes(file), file + " is loaded by index.html but not precached");
  // Every module the shell's modules (and the Files view) import statically is in the shell
  for (const file of shell.filter(f => (f.startsWith("src/") || f === "components/files.js") && f.endsWith(".js"))) {
    for (const imported of importsOf(file)) assert.ok(shell.includes(imported), file + " imports " + imported + ", which is not in the shell");
  }
});

test("server.js marks only the hashed bundles immutable, and everything else no-cache (#211, #355)", () => {
  const server = fs.readFileSync(path.join(root, "server.js"), "utf8");
  const code = server.replace(/\/\/.*$/gm, "");
  // One place sets immutable, and it is the hashed-bundle test: an unhashed file cannot reach it
  assert.strictEqual(code.match(/"public, max-age=31536000, immutable"/g).length, 1, "immutable is set in more than one place");
  // ...set as a file is sent (so never on a 404), for a file whose name is hashed
  assert.match(code, /if \(isHashedBundle\(key\)\) headers\["Cache-Control"\] = "public, max-age=31536000, immutable";/);
  assert.match(code, /const isHashedBundle = key => HASHED_BUNDLE\.test\(/);
  // The server's copy of the pattern is the one bundle-names.js defines (the Docker image cannot require it)
  const serverPattern = /const HASHED_BUNDLE = \/(.+)\/;/.exec(server)[1];
  assert.strictEqual(serverPattern, HASHED.source.replace("^", "^\\/"));
  assert.match(server, /setHeader\("Cache-Control", "no-cache"\)/);
});

test("the worker ignores the query string for files, so variants don't pile up in the cache (#420)", () => {
  assert.match(template, /cache\.match\(request, \{ ignoreSearch: true \}\)/);
  assert.match(template, /plain\.search = ""/);
  assert.doesNotMatch(template, /cache\.put\(request,/, "a response is stored under the request's own URL, query and all");
});

// A first visit had downloaded the shell twice: once for the page, then again for the worker,
// which bypassed the HTTP cache (#421). The install revalidates instead, and the page registers
// the worker only once it has loaded, so the install doesn't compete with the page's own files.
test("the install revalidates the shell rather than downloading it again, after the page has loaded (#421)", () => {
  assert.match(template, /cache\.addAll\([^\n]*new Request\(url, \{ cache: "no-cache" \}\)/);
  const index = fs.readFileSync(path.join(root, "src", "index.js"), "utf8");
  assert.match(index, /addEventListener\("load", \(\) => resolve\(register\(\)\), \{ once: true \}\)/);
});

// GitHub Pages can't send the headers that make the page cross-origin isolated, so the worker
// adds them to the page and to the workers' scripts it serves (#481). Its helper is run here on
// its own, taken from the template.
const isolation = () => {
  const start = template.indexOf("const ADDED_HEADERS = {");
  const end = template.indexOf("// Navigations: app shell.");
  assert.ok(start > 0 && end > start, "the template defines ADDED_HEADERS and withAddedHeaders before the fetch handler");
  const context = vm.createContext({ Response, Headers, Set, Object });
  vm.runInContext(template.slice(start, end) + "\nthis.ADDED_HEADERS = ADDED_HEADERS; this.withAddedHeaders = withAddedHeaders;", context);
  return context;
};

test("the worker adds the server's COOP, COEP and Permissions-Policy (#481)", { skip }, () => {
  const { ADDED_HEADERS } = isolation();
  const server = require("../../server.js").securityHeaders;
  assert.deepStrictEqual(Object.keys(ADDED_HEADERS).sort(), ["Cross-Origin-Embedder-Policy", "Cross-Origin-Opener-Policy", "Permissions-Policy"]);
  for (const [name, value] of Object.entries(ADDED_HEADERS)) assert.strictEqual(value, server[name], name + " differs from server.js's");
});

test("the worker adds only the headers a response lacks, and keeps its body and status (#481)", async () => {
  const { withAddedHeaders } = isolation();
  // None, as on GitHub Pages: all three are added, and the body, status and other headers kept
  const plain = new Response("<!DOCTYPE html><title>page</title>", { status: 200, statusText: "OK", headers: { "content-type": "text/html", "x-other": "1" } });
  const added = withAddedHeaders(plain);
  assert.strictEqual(added.status, 200);
  assert.strictEqual(added.statusText, "OK");
  assert.strictEqual(added.headers.get("content-type"), "text/html");
  assert.strictEqual(added.headers.get("x-other"), "1");
  assert.strictEqual(added.headers.get("cross-origin-opener-policy"), "same-origin");
  assert.strictEqual(added.headers.get("cross-origin-embedder-policy"), "require-corp");
  assert.match(added.headers.get("permissions-policy"), /camera=\(\)/);
  assert.strictEqual(await added.text(), "<!DOCTYPE html><title>page</title>");
  // One the server sent is left as it is
  const some = withAddedHeaders(new Response("x", { headers: { "Cross-Origin-Embedder-Policy": "credentialless" } }));
  assert.strictEqual(some.headers.get("cross-origin-embedder-policy"), "credentialless");
  assert.strictEqual(some.headers.get("cross-origin-opener-policy"), "same-origin");
  // Every one there already: the response itself, not a copy
  const all = new Response("x", { headers: { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp", "Permissions-Policy": "camera=()" } });
  assert.strictEqual(withAddedHeaders(all), all);
  // A 404 keeps its status; a status with no body gets none
  assert.strictEqual(withAddedHeaders(new Response("missing", { status: 404 })).status, 404);
  const notModified = withAddedHeaders(new Response(null, { status: 304 }));
  assert.strictEqual(notModified.status, 304);
  assert.strictEqual(notModified.body, null);
  // An error (a failed fetch) or nothing is passed on
  const error = Response.error();
  assert.strictEqual(withAddedHeaders(error), error);
  assert.strictEqual(withAddedHeaders(undefined), undefined);
});

test("the worker adds the headers to the page and to workers' scripts, not to what is cached (#481)", () => {
  assert.match(template, /\.then\(hit => hit \|\| fetch\(request\)\)\s*\.then\(withAddedHeaders\)/);
  assert.match(template, /const isWorker = request\.destination === "worker";/);
  assert.match(template, /isWorker \? withAddedHeaders\(response\) : response/);
  // What is stored is the response as it came
  assert.doesNotMatch(template, /cache\.put\([^)]*withAddedHeaders/);
});

// The worker stores what it fetches on use, and a full cache (a quota error, once the map's geodata
// fills the origin's storage) must not reject the fetch (#609). Its helper is run here on its own.
test("the worker's cache writes on use are best effort: a quota error does not reject the fetch (#609)", async () => {
  const start = template.indexOf("const keep = ");
  const end = template.indexOf("\n", start) + 1;
  assert.ok(start > 0, "the template defines keep before the fetch handler");
  const context = vm.createContext({ Response, Headers, Set, Object, Promise, DOMException });
  vm.runInContext(template.slice(start, end) + "\nthis.keep = keep;", context);
  const full = { put: async () => { throw new DOMException("the quota has been exceeded", "QuotaExceededError"); } };
  // The put's failure is caught: the promise resolves, so nothing is left unhandled
  await context.keep(full, "https://example.org/geodata/x.json", new Response("x"));
  const stored = [];
  await context.keep({ put: async (url, response) => { stored.push([url, await response.text()]); } }, "https://example.org/a.js", new Response("y"));
  assert.deepStrictEqual(stored, [["https://example.org/a.js", "y"]]);
  // The fetch handler stores only through keep; a bare put is left only where a failure must fail the step
  const fetchStart = template.indexOf('sw.addEventListener("fetch"');
  const fetchEnd = template.indexOf("\n});", fetchStart);
  assert.ok(fetchStart > 0 && fetchEnd > fetchStart);
  assert.doesNotMatch(template.slice(fetchStart, fetchEnd), /cache\.put\(/);
  assert.match(template, /keep\(cache, r\.url, response\)/);
});

// The map's detailed tiles (#504) are kept on use and carried into a new version, since their
// folder names their build; the manifest that names the folder is asked of the network first.
test("the worker carries the map's tiles across updates, and fetches their manifest first (#504)", () => {
  const pattern = name => new RegExp(new RegExp("const " + name + " = /(.+)/;").exec(template)[1]);
  const carried = pattern("CARRIED"), manifest = pattern("GEODATA_MANIFEST");
  assert.ok(carried.test("/MicrobeTrace/geodata/ne-5.1.2-0123456789/land/3/4/2.json"));
  assert.ok(carried.test("/data/countries.json"));
  assert.ok(!carried.test("/geodata/manifest.json"), "the manifest must not be carried into a new version");
  assert.ok(manifest.test("/MicrobeTrace/geodata/manifest.json"));
  assert.ok(!manifest.test("/geodata/ne-5.1.2-0123456789/land/3/4/2.json"));
  // Network first: the cache answers only when the fetch fails
  assert.match(template, /GEODATA_MANIFEST\.test\([^\n]*\{\s*event\.respondWith\(caches\.open\(CACHE\)\.then\(cache => fetch\(request\)/);
});

// The data/ and demo/ files are asked of the network first, so a copy kept from an older build
// (the demo session before #297) is replaced once online, and the cached copy answers offline
test("the worker asks the network first for data/ and demo/, and the cache offline", () => {
  const fresh = new RegExp(/const FRESH_FIRST = \/(.+)\/;/.exec(template)[1]);
  for (const file of ["/demo/Demo_outbreak_session.microbetrace", "/MicrobeTrace/data/cities.csv", "/data/countries.json"]) assert.ok(fresh.test(file), file);
  for (const file of ["/src/data.js", "/geodata/ne-5.1.2-0123456789/land/3/4/2.json", "/components/geo_map.js"]) assert.ok(!fresh.test(file), file);
  // Revalidated with the server, stored under the plain URL, and the cache only when the fetch fails or the server errs
  assert.match(template, /FRESH_FIRST\.test\([^\n]*\{[\s\S]{0,200}fetch\(request, \{ cache: "no-cache" \}\)/);
  assert.match(template, /return cache\.match\(plain\.href\)\.then\(hit => hit \|\| response\);/);
  assert.match(template, /\(\) => cache\.match\(plain\.href\)\.then\(hit => hit \|\| Response\.error\(\)\)/);
  // Before the cache-first answer for everything else
  assert.ok(template.indexOf("FRESH_FIRST.test(") < template.indexOf("cache.match(request, { ignoreSearch: true }).then(hit => hit || fetch(request)"));
});

// The rest of the app is fetched in the background once the page has started (#531), so every
// view opens offline. Every file the app can load is in the shell, in the background list, or left
// out by name, so a new file can't be forgotten; the map's boundaries come along, its places don't.
test("the shell and the background list are the whole app, with the map's boundaries (#531)", { skip }, () => {
  const shell = shellList(), background = backgroundList();
  const rendered = render(template);
  const listed = JSON.parse(rendered.match(/const BACKGROUND = (\[[\s\S]*?\]);\n/)[1].replace(/,\s*\]$/, "]"));
  assert.deepStrictEqual(listed, background);
  for (const file of background) {
    assert.ok(!shell.includes(file), file + " is in the shell and the background list");
    assert.ok(fs.statSync(path.join(root, file), { throwIfNoEntry: false })?.isFile(), file + " is in the background list but missing");
  }
  for (const file of appFiles()) {
    assert.ok(shell.includes(file) || background.includes(file) || NOT_BACKGROUND.includes(file), file + " is in neither list, and not left out by name");
  }
  for (const file of ["components/network.js", "components/geo_map.html", "vendor/cosmos.min.js", "src/places.js", "src/webmcp/index.js",
    "dist/" + readBundles().xlsx.js, "dist/" + readBundles().sankey.js, ...MAP_BOUNDARIES]) {
    assert.ok(background.includes(file), file + " is not fetched in the background");
  }
  for (const file of ["img/android-chrome-192x192.png", "package.json", "data/cities.csv", "data/zipcodes.csv", "data/districts.json"]) {
    assert.ok(!background.includes(file), file + " is fetched in the background, but it is cached on first use");
  }
  assert.ok(!background.some(file => file.startsWith("geodata/") || file.startsWith("data/districts/")), "the detailed map data is fetched in the background");
});

test("the worker saves the rest when the page asks, not while it activates (#531)", () => {
  assert.match(template, /data\.type === "SAVE_FOR_OFFLINE"/);
  assert.match(template, /event\.waitUntil\(saveForOffline\(/);
  assert.match(template, /new Request\(url, \{ cache: "no-cache", priority: "low" \}\)/);
  // Warming on activate holds up the page's requests, so it leaves the background list to the page
  assert.match(template, /!backgroundUrls\.has\(url\)/);
  // A newer version's files must not go into this version's cache
  assert.match(template, /const newerVersion = \(\) => !!\(sw\.registration\.installing \|\| sw\.registration\.waiting\);/);
  const index = fs.readFileSync(path.join(root, "src", "index.js"), "utf8");
  assert.match(index, /watchOffline\(byId\("offline-status"\), \{ registered, fromCache: hadController \}\)/);
});

// Offline, the worker tells the page which views it has every file of (#532). Each view's list is
// what it needs past the shell: its markup and module, what that imports, its libraries' bundles
// and the scripts it loads itself; and it is all in the background list, so once that is saved
// every view can open.
test("the worker knows each view's files, and all of them are saved in the background (#532)", { skip }, () => {
  const views = viewFiles(), shell = shellList(), background = backgroundList();
  const rendered = render(template);
  const block = rendered.match(/const VIEWS = \{\n([\s\S]*?)\n\};\n/)[1];
  assert.deepStrictEqual(JSON.parse("{" + block.replace(/,\s*$/, "") + "}"), views);
  assert.deepStrictEqual(Object.keys(views), viewNames());
  assert.ok(viewNames().length >= 15 && !viewNames().includes("files"));
  const bundles = readBundles();
  for (const [view, files] of Object.entries(views)) {
    assert.ok(files.includes("components/" + view + ".html") && files.includes("components/" + view + ".js"), view + " lacks its own files");
    for (const file of files) {
      assert.ok(!shell.includes(file), view + " lists " + file + ", which the shell has");
      assert.ok(background.includes(file), view + " needs " + file + ", which isn't saved in the background");
    }
    // Every file it imports, past the shell, is listed
    for (const imported of importsOf("components/" + view + ".js")) assert.ok(shell.includes(imported) || files.includes(imported), view + " imports " + imported);
    // and the bundles of the libraries it names, which it can't open without
    const declared = /export const libraries = \[([^\]]*)\]/.exec(fs.readFileSync(path.join(root, "components", view + ".js"), "utf8"));
    for (const name of declared ? [...declared[1].matchAll(/'([a-z]+)'/g)].map(m => m[1]) : []) {
      for (const file of Object.values(bundles[name])) assert.ok(files.includes("dist/" + file), view + " lacks the " + name + " library");
    }
  }
  assert.ok(views.network.includes("vendor/cosmos.min.js"));
  assert.ok(views.table.includes("src/table.js"), "the table's module is missing");
  for (const file of ["dist/" + bundles.geo.js, "data/countries.json", "data/states.json", "data/labels.json"]) assert.ok(views.geo_map.includes(file), file);
  // What a view loads only to export isn't needed to open it
  assert.ok(!views.table.includes("dist/" + bundles.xlsx.js));
  assert.match(template, /data\.type === "VIEWS_SAVED"/);
});

// The cache name is a hash of the bytes the browser is sent, so a change in what the published
// site serves (here, a minifier's output) is a new version even when the source is the same (#607).
test("a changed minified file changes the cache name, and the same bytes give the same name (#607)", () => {
  const list = ["src/index.js", "src/mt.js", "components/files.js"].filter(file => MINIFIED.test(file));
  const source = file => fs.readFileSync(path.join(root, file));
  const minified = file => Buffer.from(minifyFile(fs.readFileSync(path.join(root, file), "utf8"), file));
  const published = cacheName(list, minified);
  assert.notStrictEqual(published, cacheName(list), "the published bytes are minified, so their name differs from the source's");
  assert.strictEqual(cacheName(list, minified), published, "the name is not repeatable");
  assert.strictEqual(cacheName(list, source), cacheName(list));
  // Another minifier's output for one file: the same source, different served bytes
  const upgraded = file => file === "src/mt.js" ? Buffer.concat([minified(file), Buffer.from("\n")]) : minified(file);
  assert.notStrictEqual(cacheName(list, upgraded), published, "a changed minified file kept the cache name");
});

