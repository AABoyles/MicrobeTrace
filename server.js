#!/usr/bin/env node
// @ts-check

const express = require("express");
const fs = require("fs");
const path = require("path");

// What is served (#210). Either SITE_DIR, a directory holding exactly the
// published files (the Docker image builds one with scripts/build-site.js), or,
// when it is not set, the repository itself restricted to siteFiles(): the same
// list the GitHub Pages deploy publishes, so the two cannot drift apart. Tests,
// docs, package-lock.json, Dockerfile, server.js and node_modules stay private.
const SITE_DIR = process.env.SITE_DIR ? path.resolve(__dirname, process.env.SITE_DIR) : null;
const root = SITE_DIR || __dirname;
const served = SITE_DIR ? null : new Set(require("./scripts/build-site.js").siteFiles());

// A bundle whose name carries a hash of its content (dist/bundle.NAME.HASH.js or .css, #355).
// Its name always means the same bytes, so a browser may keep it for a year without asking again.
// This must match HASHED in scripts/bundle-names.js; test/unit/bundle-names.test.js checks that.
// The Docker image has no scripts/ directory, so it is written out here rather than required.
const HASHED_BUNDLE = /^\/dist\/bundle\.[a-z]+\.[0-9a-f]{10}\.(?:js|css)$/;

const app = express();

// ---------------------------------------------------------------------------
// Remove X-Powered-By header (security: don't reveal the framework)
// ---------------------------------------------------------------------------
app.disable("x-powered-by");

// ---------------------------------------------------------------------------
// 1. Security headers (every response)
// ---------------------------------------------------------------------------
const securityHeaders = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  "Referrer-Policy": "no-referrer",
  // Cuts the page off from windows that opened it or that it opens (#487). Nothing in the app
  // uses window.opener or opens a window it talks to (the framed-page notice link is noopener).
  "Cross-Origin-Opener-Policy": "same-origin",
  // With COOP, makes the page cross-origin isolated (#481), so the distance workers can share
  // the sequences in a SharedArrayBuffer rather than each get a copy. require-corp would block
  // a resource from another origin that doesn't opt in, but the CSP already allows none: every
  // script, worker, WebAssembly module, font, style and data file is this server's. The service
  // worker (scripts/sw.template.js) adds the same headers where a host can't send them (Pages).
  "Cross-Origin-Embedder-Policy": "require-corp",
  // Turns off every feature the app never uses (#487), checked by grepping the code: no camera,
  // location, payment, device or fullscreen API is called. clipboard-write stays on for the
  // network view's "copy" menu item (navigator.clipboard.writeText in components/network.js).
  "Permissions-Policy":
    "accelerometer=(), bluetooth=(), camera=(), display-capture=(), fullscreen=(), " +
    "geolocation=(), gyroscope=(), hid=(), magnetometer=(), microphone=(), midi=(), " +
    "payment=(), serial=(), usb=(), clipboard-write=(self)",
  "Strict-Transport-Security":
    "max-age=31536000; includeSubDomains; preload",
  "Content-Security-Policy":
    "default-src 'self'; " +
    "script-src 'self' 'wasm-unsafe-eval'; " +
    "connect-src 'self'; " +
    "img-src 'self' data:; " +
    // No 'unsafe-inline' for styles (#488): injected markup can't carry a <style> block or a
    // style attribute. Script still sets styles through element.style, which CSP allows.
    "style-src 'self'; " +
    "manifest-src 'self'; font-src 'self'; " +
    "worker-src 'self'; " +
    // frame-ancestors is only honoured in a header: a <meta> CSP ignores it, so index.html's copy
    // leaves it out and test/unit/server.test.js allows that one difference (#487).
    "frame-ancestors 'self'; " +
    "base-uri 'none'; form-action 'none'; object-src 'none'; " +
    // Trusted Types (#486): no HTML or script URL from a plain string, only from
    // the policies in src/trusted.js
    "require-trusted-types-for 'script'; trusted-types microbetrace default;",
};

for (const [key, value] of Object.entries(securityHeaders)) {
  app.use((req, res, next) => {
    res.setHeader(key, value);
    next();
  });
}

// ---------------------------------------------------------------------------
// 2. HTTPS redirect, opt-in (#210, #400): set FORCE_HTTPS=1 when running behind a
// proxy or load balancer that terminates TLS. Off by default, because run directly
// (e.g. `docker run -p 5000:5000`) nothing serves HTTPS and every request would
// redirect to a dead end. localhost is exempt, with or without a port.
//
// req.secure is what decides, and Express sets it from X-Forwarded-Proto only when
// "trust proxy" says the proxy may be believed. TRUST_PROXY sets that (a hop count
// such as 1, true, false, or an address list such as loopback; see Express's
// "trust proxy"); with FORCE_HTTPS on and TRUST_PROXY unset it is 1, one proxy in
// front. Without it every request looked plain HTTP and the redirect never ended (#400).
// CANONICAL_HOST (such as maps.example.org) is the host the redirect goes to; when it
// is set, the Host header is never used for the target, so a forged one cannot make
// the server redirect elsewhere.
// ---------------------------------------------------------------------------
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

// The value Express wants for "trust proxy" from the text of TRUST_PROXY
function parseTrustProxy(text) {
  const value = String(text).trim();
  if (/^(true|yes|on)$/i.test(value)) return true;
  if (/^(false|no|off)$/i.test(value)) return false;
  if (/^\d+$/.test(value)) return Number(value);
  return value;
}

// Middleware that sends a request that did not arrive over HTTPS to the https:// URL of the same page
function httpsRedirect(canonicalHost) {
  const canonical = (canonicalHost || "").trim();
  return (req, res, next) => {
    if (req.secure) return next();
    const hostname = String(req.hostname || "").toLowerCase();
    if (LOCAL_HOSTS.has(hostname)) return next();
    const host = canonical || req.headers.host;
    if (!host) return next();
    res.redirect(301, "https://" + host + req.originalUrl);
  };
}

if (/^(1|true|yes|on)$/i.test(process.env.FORCE_HTTPS || "")) {
  app.set("trust proxy", parseTrustProxy(process.env.TRUST_PROXY || "1"));
  app.use(httpsRedirect(process.env.CANONICAL_HOST));
}

// ---------------------------------------------------------------------------
// 3. Cache-Control headers (#211, #355)
// Only the hashed bundles are "immutable": their names change with their contents (#355),
// so a browser holding one never needs to ask again. Everything else (index.html, src/*.js,
// the plain copy of the page's bundle, fonts/, vendor/ ... are all served at fixed URLs)
// may not be: a browser holding such a copy would ignore a deployed fix for a year. "no-cache"
// lets browsers keep a copy but revalidate it every time; the static middleware below adds
// ETag and Last-Modified, so an unchanged file costs a 304 with no body. (The service
// worker, sw.js, handles offline use.)
// ---------------------------------------------------------------------------
// Every response starts as "no-cache". A hashed bundle is made immutable by the static middleware's
// setHeaders below, which runs only when it sends a file, so a 404 for a hashed name is never cached
// for a year, and no request path is used to look at the disk here (CodeQL, #355).
app.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-cache");
  next();
});

// Whether the file the static middleware is sending is a hashed bundle. It is given the file's own
// path, which may be the .br or .gz copy of the bundle (sendCompressed below), so that is stripped.
function isHashedBundle(file) {
  const rel = "/" + path.relative(root, file).split(path.sep).join("/");
  return HASHED_BUNDLE.test(rel.replace(/\.(?:br|gz)$/, ""));
}

// ---------------------------------------------------------------------------
// 4. Access logging
// ---------------------------------------------------------------------------
app.use((req, res, next) => {
  const start = Date.now();
  res.on("finish", () => {
    console.log(
      `${new Date().toISOString()} ${req.method} ${req.originalUrl} ${res.statusCode} ${res.getHeader("content-length") || 0}B - ${Date.now() - start}ms`
    );
  });
  next();
});

// ---------------------------------------------------------------------------
// 5. Health check endpoint (before static serving)
// ---------------------------------------------------------------------------
app.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});

// ---------------------------------------------------------------------------
// 6. Static file serving, only for files the app needs (#210), compressed when it can be
// A path outside the served set is a 404, never index.html: a missing .js file
// must not answer with HTML (a service worker could cache it under a script
// URL). "/" is served as index.html by the static middleware; the app has no
// client-side routes (it uses the #hash only), so nothing else falls back to it.
// ---------------------------------------------------------------------------
if (served) {
  // The development server answers for index.html with the hashed bundle names, as the published
  // page has (#355): the committed file names the plain ones, which are not built. The page is
  // made once and again whenever index.html, dist/bundles.json or package.json changes (an edit, or a rebuild while
  // the server runs), not on each request, so a request never reads the disk (CodeQL). The watchers
  // poll, which survives a rebuild replacing the files, and don't keep the process alive.
  // The version is written into the page as the published one has it (#421), but without the commit.
  const { withBundleNames, readBundles } = require("./scripts/bundle-names.js");
  const { withVersion, appVersion } = require("./scripts/build-site.js");
  const sources = [path.join(root, "index.html"), path.join(root, "dist", "bundles.json"), path.join(root, "package.json")];
  // (The page and the error that stopped it being made are kept apart, so only the page is ever sent:
  // the error goes to the error handler, which logs it and shows a fixed message.)
  let page = null;
  let pageError = null;
  const makePage = () => {
    try {
      page = withVersion(withBundleNames(fs.readFileSync(sources[0], "utf8"), readBundles()), appVersion());
      pageError = null;
    } catch (err) {
      page = null;
      pageError = err;
    }
  };
  makePage();
  for (const file of sources) fs.watchFile(file, { interval: 500, persistent: false }, makePage);
  app.get(["/", "/index.html"], (_req, res, next) => {
    if (page === null) return next(pageError || new Error("index.html could not be made"));
    res.type("html").send(page);
  });
  app.use((req, res, next) => {
    let pathname;
    try {
      pathname = decodeURIComponent(req.path);
    } catch {
      return notFound(req, res);
    }
    const file = pathname.replace(/^\/+/, "");
    if (file === "" || served.has(file)) return next();
    return notFound(req, res);
  });
}

// The .br and .gz copies scripts/build-site.js writes beside the site's text files (#350), as a map
// from each file's URL path to the encodings it has a copy in, best first. They are listed once, at
// startup, from the files the server may send: the development server's list has none (they are only
// built into _site/), so it no longer walks the whole repository, node_modules and all, looking for
// them. A request's path is only ever looked up in this map, never used to look at the disk.
const ENCODINGS = [["br", ".br"], ["gzip", ".gz"]];
function compressedCopies() {
  const files = served ? [...served] : fs.readdirSync(root, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => path.relative(root, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"));
  const present = new Set(files);
  const copies = new Map();
  for (const file of present) {
    const encodings = ENCODINGS.filter(([, ext]) => present.has(file + ext)).map(([encoding]) => encoding);
    if (encodings.length) copies.set("/" + file, encodings);
  }
  return copies;
}
const copies = compressedCopies();

// The encoding to send, of those a file has a copy in, for a request's Accept-Encoding header, or
// null for the file itself. The client's q-values decide; on a tie the smaller copy (Brotli) wins.
// "*" stands for any encoding not named, and a q of 0 refuses one. Identity (the file itself) wins
// only when the client names it with a higher q than every copy it would take.
function chooseEncoding(header, encodings) {
  const q = new Map();
  for (const part of (header || "").split(",")) {
    const [name, ...params] = part.split(";").map(item => item.trim().toLowerCase());
    if (!name) continue;
    const weight = params.map(param => /^q=([0-9.]+)$/.exec(param)).find(Boolean);
    const value = weight ? Number(weight[1]) : 1;
    q.set(name, Number.isFinite(value) ? value : 0);
  }
  let best = null;
  let bestQ = 0;
  for (const encoding of encodings) {
    const value = q.has(encoding) ? q.get(encoding) : q.get("*") ?? 0;
    if (value > bestQ) [best, bestQ] = [encoding, value];
  }
  return best && (q.get("identity") ?? 0) <= bestQ ? best : null;
}

// Sends the chosen copy by pointing the static middleware at it, and says what it is: the encoding,
// and the type of the file it is a copy of (looked up from that file's name, so a name the type list
// doesn't know is application/octet-stream, as it is when the file itself is sent). Every response
// for a file with copies varies by Accept-Encoding, so a cache never hands one client another's.
function sendCompressed(req, res, next) {
  let pathname;
  try {
    pathname = decodeURIComponent(req.path);
  } catch {
    return next();
  }
  const file = pathname.endsWith("/") ? pathname + "index.html" : pathname;
  const encodings = copies.get(file);
  if (!encodings) return next();
  res.vary("Accept-Encoding");
  const encoding = chooseEncoding(req.get("Accept-Encoding"), encodings);
  if (!encoding) return next();
  const original = req.url;
  const search = original.includes("?") ? original.slice(original.indexOf("?")) : "";
  const urlPath = req.path.endsWith("/") ? req.path + "index.html" : req.path;
  req.url = urlPath + ENCODINGS.find(([name]) => name === encoding)[1] + search;
  res.setHeader("Content-Encoding", encoding);
  res.type(path.extname(file) || "application/octet-stream");
  staticFiles(req, res, err => {
    // The copy was listed at startup but has gone: send the file itself, as if there were no copy
    req.url = original;
    res.removeHeader("Content-Encoding");
    res.removeHeader("Content-Type");
    next(err);
  });
}

const staticFiles = express.static(root, {
  index: "index.html",
  setHeaders: (res, file) => {
    if (isHashedBundle(file)) res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
  },
});
app.use(sendCompressed, staticFiles);

// ---------------------------------------------------------------------------
// 7. Explicit 404 for anything that reaches here
// ---------------------------------------------------------------------------
function notFound(_req, res) {
  res.setHeader("Cache-Control", "no-cache");
  res.status(404).type("html").send(
    "<!DOCTYPE html><html><head><title>404</title></head>" +
    "<body><h1>404 - Not Found</h1>" +
    '<p><a href="/">Return to MicrobeTrace</a></p></body></html>'
  );
}
app.use(notFound);

// ---------------------------------------------------------------------------
// 8. Global error handler — no stack traces to clients
// ---------------------------------------------------------------------------
app.use((err, _req, res, _next) => {
  console.error(`${new Date().toISOString()} ERROR: ${err.message}`);
  res.setHeader("Cache-Control", "no-cache");
  // A status the error carries (a bad Range is a 416, a malformed path a 400) is passed on; the body
  // stays the same fixed page, so nothing about the error reaches the client (#442)
  const status = [err.status, err.statusCode].find(code => Number.isInteger(code) && code >= 400 && code < 600) || 500;
  res.status(status).type("html").send(
    "<!DOCTYPE html><html><head><title>Error</title></head>" +
    "<body><h1>Something went wrong</h1>" +
    "<p>Please try refreshing the page.</p></body></html>"
  );
});

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
if (require.main === module) {
  const PORT = process.env.PORT || 5000;
  const server = app.listen(PORT, () => {
    console.log(`MicrobeTrace server running on port ${PORT}`);
    console.log(
      `Environment: ${process.env.NODE_ENV || "production"}`
    );
  });
  // Docker stops a container with SIGTERM and kills it after a grace period; as PID 1 node
  // ignores the signal unless it handles it. Stop taking connections, let the open ones finish,
  // and give up after 10 seconds (#442).
  const shutdown = signal => {
    console.log(`${new Date().toISOString()} ${signal} received, shutting down`);
    server.close(() => process.exit(0));
    server.closeIdleConnections();
    setTimeout(() => process.exit(1), 10000).unref();
  };
  for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => shutdown(signal));
}

// The app is the export, with the helpers on it (the tests call them as app.httpsRedirect and so on).
// (The service worker adds some of these where the host can't; test/unit/sw.test.js compares them, #481)
module.exports = Object.assign(app, { httpsRedirect, parseTrustProxy, securityHeaders });
