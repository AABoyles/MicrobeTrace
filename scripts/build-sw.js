#!/usr/bin/env node
// @ts-check
// Writes sw.js, the service worker (#194), from scripts/sw.template.js: the
// template's generated block is filled in with the app shell to precache (#343), the rest of the
// app to fetch in the background (#531) and the cache name.
// sw.js is not committed (#325), so this runs wherever the app is built
// (npm run cache, after npm run bundle, since dist/ is part of the list).
//
//   node scripts/build-sw.js
//
// The list is built from files that exist, so it cannot name a file that has
// gone (which would make cache.addAll, and so the worker's install, fail). The
// cache name ends in a hash of every file the app loads, not just the shell, by path and
// contents, so it changes exactly when something the worker serves changes, and a new worker
// (and the "new version" prompt) follows. Run it after changing any of them.
// The hash is of the bytes the browser is sent (#607). Here those are the files as they are
// in the repository, which is what development serves. The published site is different: its
// scripts are minified (build-site.js), so build-site.js renders its own sw.js with the
// published bytes, and its name changes when a minifier does, not only when the source does.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const { readBundles, hashedPath } = require("./bundle-names.js");

const root = path.join(__dirname, "..");
const swPath = path.join(root, "sw.js");
const templatePath = path.join(__dirname, "sw.template.js");
const BEGIN = "// BEGIN GENERATED (scripts/build-sw.js)";
const END = "// END GENERATED";

// Everything the app can load: top-level files, then directories whose files are all
// needed. data/ (8 MB of map boundaries) is left out: it is only for the map views, and
// the worker caches it the first time it is fetched instead. This is what the cache
// name is a hash of, so a change to any of it (a view, a lazy bundle) is a new version.
const FILES = ["index.html", "manifest.json", "favicon.ico", "humans.txt", "package.json"];
const DIRS = ["src", "dist", "vendor", "workers", "components", "fonts", "img"];
const skip = name => /\.(br|gz|md|map)$/.test(name);

function walk(dir) {
  const out = [];
  if (!fs.existsSync(path.join(root, dir))) {
    throw new Error(dir + "/ does not exist: run `npm ci && npm run bundle` first");
  }
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = dir + "/" + entry.name;
    if (entry.isDirectory()) out.push(...walk(rel));
    else if (entry.isFile() && !skip(entry.name)) out.push(rel);
  }
  return out;
}

function appFiles() {
  const list = [...FILES.filter(file => fs.existsSync(path.join(root, file))), ...DIRS.flatMap(walk)];
  return [...new Set(list)].sort();
}

// The app shell (#343): what a first visit needs to start, and to add a file in the
// Files view, which is what opens first. The worker fetches these when it installs, so
// the app then loads offline. The rest of the app (the other views, the lazy library
// bundles, cosmos.gl, the map's boundaries) is the background list below: the worker
// fetches it once the page has started and is idle (#531), so a first visit starts with
// only what it needs, and every view then opens offline too.
//
// The shell is spelled out, not "everything but a few files", so that a new file is
// lazy until someone decides it is not. It is:
//   - index.html and the files it names: its scripts, styles, icons and fonts;
//   - the ES modules those scripts import (a static `import ... from` is part of the
//     page's startup, and the Files view's; a dynamic import() is not followed);
//   - the primary library bundle, and the Files view (components/files.html and .js);
//   - workers/ and vendor/, bar cosmos.gl (the network view loads it when it opens): the
//     Files view starts them to parse and compute as soon as it is given data;
//   - fonts/, which the styles refer to, and img/ bar the install icons below.
//   - src/fragments/, the global dialogs kept out of index.html and fetched when they first open
//     (#663): they were part of the page, and must open offline as they did (Recover, at startup).
// The install icons (#353) and screenshots (#531) are the manifest's: the browser fetches them only
// to install the app, so they are left out of the shell and cached the first time they are fetched.
// They are read from manifest.json, so one added there is left out too.
// The favicons, the apple-touch-icon and any file index.html names stay in the shell.
const SHELL_DIRS = ["fonts", "img", "workers", "vendor", "src/fragments"];
// The bundles are named here by their plain names and listed as their hashed names (#355, bundle-names.js).
// dist/bundles.json is in the shell too: MT.loadLibrary reads it to find the lazy bundles, offline as well.
// package.json is not (#421): the page has the version written in, and doesn't fetch it.
const SHELL_FILES = [
  "index.html", "manifest.json", "favicon.ico", "humans.txt",
  "dist/bundle.primary.js", "dist/bundle.primary.css", "dist/bundles.json", "components/files.html", "components/files.js"
];
// workers/messages.js holds only the worker messages' types (#612): nothing loads it at run time.
const NOT_SHELL = ["vendor/cosmos.min.js", "workers/messages.js"];
const webManifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
const INSTALL_ICONS = [...(webManifest.icons || []), ...(webManifest.screenshots || [])].map(entry => path.posix.normalize(entry.src));

// The background list (#531): the rest of the app, fetched after startup so that every view
// works offline, not only those opened once online. It is every file the app can load that the
// shell lacks, so a new file is fetched in the background unless it is named here as left out:
//   - the install icons and screenshots, which only an install fetches;
//   - package.json, which the page doesn't fetch (#421);
// and the map's base layer from data/ (its outlines and names), without which the map view's
// code would open offline on an empty map. The rest of data/ (the places nodes are placed by:
// cities, counties, ZIP codes and districts, 5 MB) and the detailed map data in geodata/
// (#504, 200 MB) stay cached on first use.
const NOT_BACKGROUND = [...INSTALL_ICONS, "package.json"];
const MAP_BOUNDARIES = ["data/countries.json", "data/states.json", "data/labels.json"];

function backgroundList() {
  const shell = new Set(shellList());
  const rest = appFiles().filter(file => !shell.has(file) && !NOT_BACKGROUND.includes(file));
  return [...rest, ...MAP_BOUNDARIES.filter(file => fs.existsSync(path.join(root, file)))].sort();
}

// The files index.html loads
function pageFiles() {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const manifest = readBundles();
  return [...html.matchAll(/(?:src|href)="((?:src|dist|vendor|fonts|img|workers|components)\/[^"?#]+)"/g)]
    .map(m => hashedPath(manifest, m[1]));
}

// The files a module imports statically, by their paths from the root
function importsOf(file) {
  const source = fs.readFileSync(path.join(root, file), "utf8");
  const found = [
    ...source.matchAll(/(?:^|[;\s])(?:import|export)\s[^'"`;]*?from\s*['"](\.{1,2}\/[^'"]+)['"]/g),
    ...source.matchAll(/(?:^|[;\s])import\s*['"](\.{1,2}\/[^'"]+)['"]/g)
  ];
  return found.map(m => path.posix.normalize(path.posix.join(path.posix.dirname(file), m[1])));
}

function shellList() {
  const pages = pageFiles();
  const manifest = readBundles();
  const shell = new Set([...SHELL_FILES.map(file => hashedPath(manifest, file)), ...pages]);
  // (The Files view is imported when the page opens, and it imports modules of src/ itself (#358))
  const queue = [...shell].filter(file => file.endsWith(".js") && (file.startsWith("src/") || file === "components/files.js"));
  for (const file of queue) {
    for (const imported of importsOf(file)) {
      if (!shell.has(imported)) {
        shell.add(imported);
        queue.push(imported);
      }
    }
  }
  for (const dir of SHELL_DIRS) walk(dir).forEach(file => shell.add(file));
  NOT_SHELL.forEach(file => shell.delete(file));
  // (An install icon that index.html names is still in the shell: pageFiles() added it above)
  INSTALL_ICONS.filter(file => !pages.includes(file)).forEach(file => shell.delete(file));
  // (Only files that exist: a missing one would fail the worker's install)
  return [...shell].filter(file => fs.existsSync(path.join(root, file)) && !skip(file)).sort();
}

// The bytes of a file as the repository has them (what development serves)
const sourceBytes = file => fs.readFileSync(path.join(root, file));

// The name is a hash of every file the app can load, not just the shell's, so that a
// changed view or lazy bundle (cached when first used) makes a new version too. `read` gives
// the bytes each file is served as: the published site passes its minified copies (#607).
function cacheName(list, read = sourceBytes) {
  const hash = crypto.createHash("sha256");
  for (const file of list) {
    hash.update(file + "\0");
    hash.update(read(file));
    hash.update("\0");
  }
  return "microbetrace-" + hash.digest("hex").slice(0, 12);
}

// The files each view needs to open, past the shell (#532): its markup and module, the modules
// that imports, the library bundles it names in `export const libraries`, and the scripts it
// loads itself (cosmos.gl, for the network). The worker tells the page which views it has every
// file of, so that offline the View menu can turn away the views it can't open. The shell is
// left out: it is cached whenever the worker is there. What a view loads only to export (the
// spreadsheet library, the file formats' writers) is left out too, since the view opens without it.
// VIEW_EXTRAS is what a view needs that its code doesn't say in a way read here: the map's library
// comes with its boundaries (MT.getMapData), and it draws nothing without them.
const VIEW_EXTRAS = { geo_map: { libraries: ["geo"], files: MAP_BOUNDARIES } };

function viewNames() {
  return fs.readdirSync(path.join(root, "components")).filter(file => file.endsWith(".js") && file !== "files.js")
    .map(file => file.slice(0, -3)).sort();
}

// The libraries a view declares, from its `export const libraries = [...]`
function declaredLibraries(file) {
  const match = /export const libraries = \[([^\]]*)\]/.exec(fs.readFileSync(path.join(root, file), "utf8"));
  return match ? [...match[1].matchAll(/['"]([a-z]+)['"]/g)].map(m => m[1]) : [];
}

// The scripts of vendor/ a view loads with a <script> of its own
function vendorScripts(file) {
  return [...fs.readFileSync(path.join(root, file), "utf8").matchAll(/scriptURL\(['"](vendor\/[^'"]+)['"]\)/g)].map(m => m[1]);
}

function viewFiles() {
  const shell = new Set(shellList());
  const bundles = readBundles();
  /** @type {Record<string, string[]>} */
  const views = {};
  for (const view of viewNames()) {
    const module = "components/" + view + ".js";
    const files = new Set(["components/" + view + ".html", module]);
    const queue = [module];
    for (const file of queue) {
      for (const imported of importsOf(file)) {
        if (!files.has(imported)) {
          files.add(imported);
          queue.push(imported);
        }
      }
    }
    const extras = VIEW_EXTRAS[view] || { libraries: [], files: [] };
    for (const name of [...declaredLibraries(module), ...extras.libraries]) {
      if (!bundles[name]) throw new Error(module + " needs the library " + name + ", which has no bundle");
      Object.values(bundles[name]).forEach(file => files.add("dist/" + file));
    }
    vendorScripts(module).forEach(file => files.add(file));
    extras.files.forEach(file => files.add(file));
    views[view] = [...files].filter(file => !shell.has(file)).sort();
  }
  return views;
}

// The hashed bundles of this version. A bundle's name holds its content, so the worker can
// take one from an older cache rather than fetch it again (#355)
function bundleFiles() {
  return Object.values(readBundles()).flatMap(parts => Object.values(parts)).map(file => "dist/" + file).sort();
}

function generatedBlock(read) {
  return [
    BEGIN,
    "const CACHE = " + JSON.stringify(cacheName(appFiles(), read)) + ";",
    "const PRECACHE = [",
    ...shellList().map(file => "  " + JSON.stringify(file) + ","),
    "];",
    "const BACKGROUND = [",
    ...backgroundList().map(file => "  " + JSON.stringify(file) + ","),
    "];",
    "const BUNDLES = [",
    ...bundleFiles().map(file => "  " + JSON.stringify(file) + ","),
    "];",
    "const VIEWS = {",
    ...Object.entries(viewFiles()).map(([view, files]) => "  " + JSON.stringify(view) + ": " + JSON.stringify(files) + ","),
    "};",
    END
  ].join("\n");
}

// `read` is the bytes each file is served as (see cacheName); the default is the repository's files
function render(source, read = sourceBytes) {
  const start = source.indexOf(BEGIN), end = source.indexOf(END);
  if (start < 0 || end < start) throw new Error("scripts/sw.template.js has no generated block");
  return source.slice(0, start) + generatedBlock(read) + source.slice(end + END.length);
}

module.exports = { shellList, backgroundList, viewFiles, viewNames, NOT_BACKGROUND, MAP_BOUNDARIES, appFiles, pageFiles, importsOf, cacheName, bundleFiles, render, sourceBytes, swPath, templatePath, root, BEGIN, END };

if (require.main === module) {
  const next = render(fs.readFileSync(templatePath, "utf8"));
  const current = fs.existsSync(swPath) ? fs.readFileSync(swPath, "utf8") : null;
  if (next !== current) {
    fs.writeFileSync(swPath, next);
    console.log("sw.js written");
  } else console.log("sw.js is up to date");
}
