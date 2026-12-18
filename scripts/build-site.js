#!/usr/bin/env node
// @ts-check
// Copies exactly the files the deployed app needs into _site/, for the GitHub
// Pages deploy (#196). Everything else in the repository (tests, docs, build
// scripts, server and Docker files) stays out of the public site.
//
//   node scripts/build-site.js [outDir] [--no-compress]   (default: _site)
//
// Needs dist/ and fonts/, so run `npm ci && npm run bundle` first (#325). The app shell comes
// from the service worker's precache list, so the two cannot drift apart. The worker
// (sw.js) is rendered here from the bytes published, so its cache name is a hash of what the
// browser is sent, minified scripts included (#607). On top of that, the site needs the
// map boundary files it caches on first use, the demo session and its pieces (loaded by
// #demo and the WebMCP demo tool), package.json (the version shown in the app is written into
// index.html, #421, but a page served from the repository by another server reads it here) and robots.txt.
//
// It also writes a Brotli (.br) and a gzip (.gz) copy of each text file, which server.js
// sends to browsers that accept them (#350). server.js compresses nothing itself, so
// without these the Docker image sent every file uncompressed. GitHub Pages compresses
// on its own and ignores them, so its deploy passes --no-compress: the copies would make
// the upload almost half as big again, and Pages would publish them as files.
const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");
const { promisify } = require("util");
const { execFileSync } = require("child_process");
const esbuild = require("esbuild");
const { appFiles, importsOf, render, sourceBytes, root, templatePath } = require("./build-sw.js");
// The published index.html names each bundle by its hashed file name (#355), so a browser can cache
// the bundle for good (withBundleNames, bundle-names.js). The committed one keeps the plain names.
const { readBundles, withBundleNames } = require("./bundle-names.js");

// sw.js is not copied: it is rendered from the published files (publishedSite, #607)
const EXTRA_FILES = ["sw.js", "robots.txt", "package.json", "demo/Demo_outbreak_session.microbetrace",
  // the pieces the WebMCP load_demo tool can fetch one at a time
  "demo/Demo_outbreak_EdgeList.csv", "demo/Demo_outbreak_NodeList.csv", "demo/Demo_outbreak_Sequences.fas",
  "demo/Demo_outbreak_DistanceMatrix.csv", "demo/Demo_outbreak_PhylogeneticTree.nwk"];
// geodata/ is the map's detailed data (#504), built by scripts/build-geodata.js, or only the
// placeholder manifest that says it isn't installed
const EXTRA_DIRS = ["data", "geodata"];

function filesIn(dir) {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true })
    .flatMap(entry => {
      const rel = dir + "/" + entry.name;
      // Notes such as data/README.md describe the files; the app doesn't fetch them
      return entry.isDirectory() ? filesIn(rel) : entry.isFile() && !entry.name.endsWith(".md") ? [rel] : [];
    });
}

function siteFiles() {
  require("./build-geodata.js").writePlaceholder();
  const list = [...appFiles(), ...EXTRA_FILES, ...EXTRA_DIRS.flatMap(filesIn)];
  return [...new Set(list)].sort();
}

// The commit the site is built from, shown after the version in Help > About (#202).
// GIT_COMMIT wins (the Docker build passes it, since its context has no .git); otherwise
// git is asked. Null when neither is available, and the About dialog shows only the version.
function buildCommit() {
  if (process.env.GIT_COMMIT) return process.env.GIT_COMMIT.slice(0, 7);
  try {
    return execFileSync("git", ["rev-parse", "--short=7", "HEAD"], { cwd: root, stdio: ["ignore", "pipe", "ignore"] })
      .toString().trim() || null;
  } catch {
    return null;
  }
}

// The copy of package.json in the site carries the commit; the repository's stays as it is
function publishedPackageJson(source) {
  const pkg = JSON.parse(fs.readFileSync(source, "utf8"));
  const commit = buildCommit();
  if (commit) pkg.commit = commit;
  return JSON.stringify(pkg, null, 2) + "\n";
}

// The ES modules the page imports at startup (#352): the page's module scripts, the Files
// view (it opens at startup, as shellList() in build-sw.js lists it), and what they import
// statically. A browser finds a module's imports only after it has fetched the module, so
// without preloading these they arrive one level of the graph per round trip. Workers are
// not in the graph (new Worker() doesn't import them), and a dynamic import() isn't followed,
// so the lazy views, the WebMCP tools and the lazy bundles stay out. Only the files of
// src/ and components/files.js come from the page's modules; workers/flat-tree.js and
// workers/cells.js are the worker helpers also imported on the main thread (by
// links-clusters.js and the formats), so they are in.
function startupModules() {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const queue = [...html.matchAll(/<script type="module" src="([^"]+)"/g)].map(m => m[1]);
  queue.push("components/files.js");
  const found = [];
  while (queue.length) {
    const file = queue.shift();
    if (found.includes(file)) continue;
    found.push(file);
    queue.push(...importsOf(file));
  }
  return found;
}

// The published index.html with a modulepreload tag for each of the modules, at the end of
// <head>: before the first module script (which is at the end of <body>), so the fetches start
// while the page is still parsing. The committed index.html has none, so development is
// unchanged. The preloads are same-origin, so the page's CSP (#208) allows them as it does the scripts.
function withModulePreloads(html, modules) {
  const tags = modules.map(file => `  <link rel="modulepreload" href="${file}">\n`).join("");
  const head = html.indexOf("</head>");
  if (head < 0 || html.indexOf("</head>", head + 1) >= 0) throw new Error("index.html needs exactly one </head>");
  return html.slice(0, head) + tags + html.slice(head);
}

// The Files view's HTML, fetched by views.js once the page's modules have run (#421). Without a
// preload its request starts only then, a round trip after the last module arrives. `crossorigin`
// makes the preload's request match fetch()'s (CORS mode, same-origin credentials), so the
// browser uses it; without it, the preload is fetched and then thrown away.
const VIEW_PRELOAD = '  <link rel="preload" as="fetch" crossorigin href="components/files.html">\n';

function withViewPreload(html) {
  const head = html.indexOf("</head>");
  if (head < 0 || html.indexOf("</head>", head + 1) >= 0) throw new Error("index.html needs exactly one </head>");
  return html.slice(0, head) + VIEW_PRELOAD + html.slice(head);
}

// The version (and the commit, when there is one) written into Help > About's <span id="version">,
// so startup needn't fetch package.json for it (#421). src/index.js reads the data attributes.
// server.js writes it in for development too, without the commit.
const VERSION_SPAN = '<span id="version"></span>';
const escapeHtml = text => String(text).replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";");

function withVersion(html, version, commit) {
  const at = html.indexOf(VERSION_SPAN);
  if (at < 0 || html.indexOf(VERSION_SPAN, at + 1) >= 0) throw new Error("index.html needs exactly one " + VERSION_SPAN);
  const shown = commit ? version + " (" + commit + ")" : version;
  const span = '<span id="version" data-version="' + escapeHtml(version) + '"' +
    (commit ? ' data-commit="' + escapeHtml(commit) + '"' : "") + ">" + escapeHtml(shown) + "</span>";
  return html.slice(0, at) + span + html.slice(at + VERSION_SPAN.length);
}

const appVersion = () => JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;

// The index.html the site publishes: the hashed bundle names (#355), the version and commit
// (#421), and the preloads (#352, #421)
function publishedIndex(html, manifest) {
  return withViewPreload(withModulePreloads(withVersion(withBundleNames(html, manifest), appVersion(), buildCommit()), startupModules()));
}

// The app's own scripts and stylesheet, as published: without their comments and spaces (#421). They are most
// of what a first visit downloads (about 290 KB of 495 KB, compressed), more than the libraries'
// bundle, because they are served as written. Each file is minified on its own, with no bundling,
// so the modules, their import paths and the preloads above stay as they are, and development
// serves the source as it is. Names are kept: renaming them saves about 4% more, and would
// change what a stack trace or a function's name says. Unlike a bundle, nothing is left out.
// The stylesheets in src/css/ are minified too: they block the first paint. Nothing is lowered for older browsers.
const MINIFIED = /^(src|components|workers)\/.+\.(m?js|css)$/;
function minifyFile(code, file) {
  const options = file.endsWith(".css")
    ? { loader: /** @type {const} */ ("css"), minify: true }
    : { loader: /** @type {const} */ ("js"), minifyWhitespace: true, minifySyntax: true };
  return esbuild.transformSync(code, { ...options, legalComments: "none", sourcefile: file }).code;
}

// Text compresses well; images, fonts (woff2 is already compressed) and anything this
// small don't gain enough to be worth a second request path
const COMPRESSIBLE = /\.(js|mjs|css|html|json|csv|svg|txt|wasm|nwk|fas|microbetrace)$/i;
const MIN_BYTES = 1024;
const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);

// Writes file.br and file.gz beside each compressible file in dir, keeping a copy only
// when it is smaller than the file. The output depends only on the input (gzip's header
// has no time in it), so a rebuild writes the same bytes. Returns the files it tried.
async function compressSite(dir, files) {
  const targets = files.filter(file => COMPRESSIBLE.test(file) && fs.statSync(path.join(dir, file)).size >= MIN_BYTES);
  const compressOne = async file => {
    const source = path.join(dir, file);
    const data = fs.readFileSync(source);
    const [br, gz] = await Promise.all([
      brotli(data, { params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: zlib.constants.BROTLI_MAX_QUALITY,
        [zlib.constants.BROTLI_PARAM_SIZE_HINT]: data.length,
      } }),
      gzip(data, { level: zlib.constants.Z_BEST_COMPRESSION }),
    ]);
    if (br.length < data.length) fs.writeFileSync(source + ".br", br);
    if (gz.length < data.length) fs.writeFileSync(source + ".gz", gz);
  };
  // A few at a time: Brotli's best quality is slow on the large bundles, and runs off the main thread
  const queue = [...targets];
  const workers = Array.from({ length: Math.min(os.availableParallelism(), queue.length) }, async () => {
    while (queue.length) await compressOne(queue.shift());
  });
  await Promise.all(workers);
  return targets;
}

// The bytes a file is published as. Everything but the few files rewritten here is the file as it is.
function publishedContent(file, manifest) {
  if (file === "package.json") return Buffer.from(publishedPackageJson(path.join(root, file)));
  if (file === "index.html") return Buffer.from(publishedIndex(fs.readFileSync(path.join(root, file), "utf8"), manifest));
  if (MINIFIED.test(file)) return Buffer.from(minifyFile(fs.readFileSync(path.join(root, file), "utf8"), file));
  return sourceBytes(file);
}

// The published bytes of each file, read once: the file written and the one the service worker's
// cache name hashes are the same (#607). A file is minified at most once.
function publishedReader(manifest) {
  const cache = new Map();
  return file => {
    if (!cache.has(file)) cache.set(file, publishedContent(file, manifest));
    return cache.get(file);
  };
}

// The service worker as published: the template with the cache name of the published bytes (#607).
// Its precache and background lists are the repository's, which name the same files.
function publishedServiceWorker(read) {
  return render(fs.readFileSync(templatePath, "utf8"), read);
}

module.exports = { siteFiles, publishedPackageJson, compressSite, minifyFile, MINIFIED, startupModules, withModulePreloads, withViewPreload, withVersion, appVersion, publishedIndex, publishedContent, publishedReader, publishedServiceWorker };

async function main() {
  const args = process.argv.slice(2);
  const unknown = args.filter(arg => arg.startsWith("-") && arg !== "--no-compress");
  if (unknown.length) {
    console.error("Unknown option: " + unknown.join(", "));
    process.exit(1);
  }
  const out = path.resolve(root, args.find(arg => !arg.startsWith("-")) || "_site");
  if (out === root || !out.startsWith(root + path.sep)) {
    console.error("Refusing to write outside the repository or over it: " + out);
    process.exit(1);
  }
  fs.rmSync(out, { recursive: true, force: true });
  const files = siteFiles();
  const read = publishedReader(readBundles());
  for (const file of files) {
    // The worker is written after the files it names (below)
    if (file === "sw.js") continue;
    const dest = path.join(out, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, read(file));
  }
  fs.writeFileSync(path.join(out, "sw.js"), publishedServiceWorker(read));
  console.log("Copied " + files.length + " files to " + path.relative(root, out) + "/");
  if (args.includes("--no-compress")) return;
  const compressed = await compressSite(out, files);
  console.log("Compressed " + compressed.length + " of them (.br and .gz)");
}

if (require.main === module) main().catch(error => { console.error(error); process.exit(1); });
