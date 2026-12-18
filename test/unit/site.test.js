// The files published to GitHub Pages (#196): the app and what it fetches at
// run time, and nothing else from the repository.
const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const { siteFiles, publishedPackageJson } = require("../../scripts/build-site.js");
const { shellList, appFiles, root } = require("../../scripts/build-sw.js");

// Needs the built files (dist/, fonts/, sw.js): npm run bundle && npm run cache (#325)
const fs = require("fs");
const built = ["dist/versions.json", "sw.js"].every(file => fs.existsSync(path.join(root, file)));
const skip = built ? false : "dist/ or sw.js is missing: run `npm run bundle && npm run cache`";
const files = built ? siteFiles() : [];

// The site in _site/, if `npm run site` has built it, and whether it is still the repository's (#655):
// _site/ is gitignored and only rebuilt by hand, so a build left from before a file was added or
// changed lists files it lacks, or bytes the repository no longer has. The checks of it skip a stale
// build, saying why, rather than fail on what the build is missing.
const site = path.join(root, "_site");
function staleSite() {
  const worker = path.join(site, "sw.js");
  if (!fs.existsSync(worker)) return "_site/ has not been built (npm run site)";
  const builtAt = fs.statSync(worker).mtimeMs;
  for (const file of [...appFiles(), "index.html"]) {
    if (!fs.existsSync(path.join(site, file))) return "_site/ is stale (it lacks " + file + "): run `npm run site` to check it";
    const source = path.join(root, file);
    if (fs.existsSync(source) && fs.statSync(source).mtimeMs > builtAt) return "_site/ is stale (" + file + " changed since): run `npm run site` to check it";
  }
  return false;
}

test("the published package.json names the build commit, and the repository's does not (#202)", () => {
  const saved = process.env.GIT_COMMIT;
  process.env.GIT_COMMIT = "abcdef0123";
  try {
    const published = JSON.parse(publishedPackageJson(path.join(root, "package.json")));
    assert.strictEqual(published.commit, "abcdef0");
    assert.strictEqual(published.version, require(path.join(root, "package.json")).version);
  } finally {
    if (saved === undefined) delete process.env.GIT_COMMIT; else process.env.GIT_COMMIT = saved;
  }
  assert.strictEqual(require(path.join(root, "package.json")).commit, undefined);
});

test("the site includes the app shell and the files it fetches at run time", { skip }, () => {
  for (const file of [...shellList(), ...appFiles()]) assert.ok(files.includes(file), file + " is part of the app but not published");
  for (const file of ["sw.js", "package.json", "robots.txt", "demo/Demo_outbreak_session.microbetrace",
    "data/countries.json", "data/states.json", "data/counties.csv",
    "data/zipcodes.csv", "data/cities.csv", "data/labels.json",
    "data/districts.json", "data/districts/KEN.csv"]) {
    assert.ok(files.includes(file), file + " is not published");
  }
});

test("the site leaves out tests, docs, build and server files", { skip }, () => {
  const forbidden = /^(test|docs|scripts|node_modules|\.github)\/|^(server\.js|Dockerfile|package-lock\.json)$|\.md$/;
  const leaked = files.filter(file => forbidden.test(file));
  assert.deepStrictEqual(leaked, []);
});

// The published index.html names the bundles by their hashed names, and keeps the module
// preloads (#352, #355). The committed index.html keeps the plain names that development serves.
test("the published page names every bundle by its hashed name, and keeps its preloads (#352, #355)", { skip }, t => {
  const { withModulePreloads, startupModules } = require("../../scripts/build-site.js");
  const { readBundles, withBundleNames } = require("../../scripts/bundle-names.js");
  const manifest = readBundles();
  const committed = fs.readFileSync(path.join(root, "index.html"), "utf8");
  assert.doesNotMatch(committed, /bundle\.primary\.[0-9a-f]{10}/, "the committed index.html names a hashed bundle");

  const checkPage = (html, label) => {
    const refs = html.match(/dist\/bundle\.[a-z]+[^"']*/g) || [];
    assert.ok(refs.length >= 3, label + ": the page names too few bundles");
    for (const ref of refs) assert.match(ref, /^dist\/bundle\.[a-z]+\.[0-9a-f]{10}\.(js|css)$/, label + ": " + ref + " is not hashed");
    assert.ok(html.includes('href="dist/' + manifest.primary.css + '"'), label + ": the stylesheet is not the hashed one");
    assert.ok(html.includes('src="dist/' + manifest.primary.js + '"'), label + ": the script is not the hashed one");
    assert.ok(html.includes('rel="preload" as="script" href="dist/' + manifest.primary.js + '"'), label + ": the bundle's preload is not the hashed one");
    const preloads = html.match(/<link rel="modulepreload" href="[^"]+">/g) || [];
    assert.strictEqual(preloads.length, startupModules().length, label + ": the module preloads are missing");
    assert.ok(preloads.length > 10);
  };
  checkPage(withModulePreloads(withBundleNames(committed, manifest), startupModules()), "the rewrite");
  // What build-site.js writes: also the version (#421) and the Files view's preload
  const { publishedIndex } = require("../../scripts/build-site.js");
  const published = publishedIndex(committed, manifest);
  checkPage(published, "publishedIndex");
  const { version } = require(path.join(root, "package.json"));
  assert.match(published, new RegExp('<span id="version" data-version="' + version.replace(/\./g, "\\.") + '"'));
  assert.ok(published.includes('<link rel="preload" as="fetch" crossorigin href="components/files.html">'));
  // The site, if it has been built (npm run site) and is not stale (#655)
  const stale = staleSite();
  if (stale) t.diagnostic(stale);
  else checkPage(fs.readFileSync(path.join(site, "index.html"), "utf8"), "_site/index.html");
});

// The worker a build publishes names the bytes it serves, so a minifier's change is a new version (#607):
// its cache name is the hash of the published files in _site, which the test reads back.
test("the published worker's cache name hashes the published bytes, not the repository's (#607)", t => {
  const stale = staleSite();
  if (stale) return void t.skip(stale);
  const worker = path.join(site, "sw.js");
  const { cacheName, appFiles: list } = require("../../scripts/build-sw.js");
  const name = fs.readFileSync(worker, "utf8").match(/const CACHE = "([^"]+)";/)[1];
  assert.strictEqual(name, cacheName(list(), file => fs.readFileSync(path.join(site, file))));
  assert.notStrictEqual(name, cacheName(list()), "the published scripts are minified, so the name must differ from the repository's");
});

