// @ts-check
// The names of the built bundles (#355). Each bundle is written as dist/bundle.NAME.HASH.js
// (or .css), where HASH is a short sha256 of its content. A name then always means the same
// bytes, so the server can send it as immutable and the service worker can keep it across
// updates (#211). dist/bundles.json maps each NAME to its file names; MT.loadLibrary (src/export.js)
// reads it, and so do the published page's rewrite (build-site.js) and the worker's precache
// list (build-sw.js).
//
// index.html is committed and names the page's own bundle by its plain name, dist/bundle.primary.js,
// which is not built. Both the published page (build-site.js) and the development server (server.js)
// serve it with the hashed names instead, through the same rewrite (withBundleNames). A plain copy
// in dist/ was tried and dropped: a development page loads the plain name before the worker has
// control of it, so the copy was never cached and the app did not start offline (#355).
//
// This file is required by bundle.js, build-sw.js, build-site.js and the unit tests. server.js
// keeps its own copy of HASHED (the Docker image has no scripts/ directory to require it from),
// and test/unit/bundle-names.test.js checks the two agree.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

// A hashed bundle, relative to the repository root. server.js sends these as immutable.
const HASHED = /^dist\/bundle\.[a-z]+\.[0-9a-f]{10}\.(?:js|css)$/;
// A plain bundle name, such as index.html's dist/bundle.primary.js
const PLAIN = /^dist\/bundle\.([a-z]+)\.(js|css)$/;
// Names bundle.js can write into dist/, hashed or plain, so that the ones it no longer makes are removed
const GENERATED = /^bundle\.[a-z]+(?:\.[0-9a-f]{10})?\.(?:js|css)$/;

// The first 10 hex digits of the sha256 of the bytes
function digest(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex").slice(0, 10);
}

function hashedName(name, ext, bytes) {
  return "bundle." + name + "." + digest(bytes) + "." + ext;
}

// `built` maps each bundle name to its files by extension: { primary: { js: Buffer, css: Buffer }, xlsx: { js: Buffer } }.
// Writes the hashed files and dist/bundles.json into `dir`, and removes any generated file it no
// longer makes (an old hash, a bundle that was renamed). Returns the manifest, which maps each name
// to its file names (relative to dir).
function writeBundles(dir, built) {
  const manifest = {};
  const files = new Map();
  for (const name of Object.keys(built).sort()) {
    manifest[name] = {};
    for (const ext of Object.keys(built[name]).sort()) {
      const bytes = built[name][ext];
      const file = hashedName(name, ext, bytes);
      manifest[name][ext] = file;
      files.set(file, bytes);
    }
  }
  fs.mkdirSync(dir, { recursive: true });
  for (const file of fs.readdirSync(dir)) {
    if (GENERATED.test(file) && !files.has(file)) fs.rmSync(path.join(dir, file));
  }
  for (const [file, bytes] of files) fs.writeFileSync(path.join(dir, file), bytes);
  fs.writeFileSync(path.join(dir, "bundles.json"), JSON.stringify(manifest, null, 2) + "\n");
  return manifest;
}

// The manifest bundle.js wrote into `dir` (dist/ by default), or an error that says how to make it
function readBundles(dir = path.join(__dirname, "..", "dist")) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, "bundles.json"), "utf8"));
  } catch {
    throw new Error("dist/bundles.json is missing or unreadable: run `npm run bundle`");
  }
}

// The path of a file in the manifest, relative to the repository root: dist/bundle.primary.js
// becomes its hashed name, and anything that is not a plain bundle path is returned unchanged
function hashedPath(manifest, rel) {
  const match = PLAIN.exec(rel);
  if (!match) return rel;
  const file = manifest[match[1]] && manifest[match[1]][match[2]];
  if (!file) throw new Error(rel + " is not in dist/bundles.json");
  return "dist/" + file;
}

// The page's HTML with each plain bundle name replaced by its hashed name (#355). The committed
// index.html names the plain ones; the published page and the development server serve this.
function withBundleNames(html, manifest) {
  return html.replace(/dist\/bundle\.[a-z]+\.(?:js|css)(?=["'])/g, rel => hashedPath(manifest, rel));
}

module.exports = { HASHED, PLAIN, digest, hashedName, writeBundles, readBundles, hashedPath, withBundleNames };
