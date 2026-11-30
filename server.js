#!/usr/bin/env node

const express = require("express");
const fs = require("fs");
const path = require("path");
const redirectToHTTPS = require("express-http-to-https").redirectToHTTPS;
const expressStaticGzip = require("express-static-gzip");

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
  "Strict-Transport-Security":
    "max-age=31536000; includeSubDomains; preload",
  "Content-Security-Policy":
    "default-src 'self'; " +
    "script-src 'self' 'wasm-unsafe-eval'; " +
    "connect-src 'self'; " +
    "img-src 'self' data:; " +
    "style-src 'self' 'unsafe-inline'; " +
    "manifest-src 'self'; font-src 'self'; " +
    "base-uri 'none'; form-action 'none'; object-src 'none';",
};

for (const [key, value] of Object.entries(securityHeaders)) {
  app.use((req, res, next) => {
    res.setHeader(key, value);
    next();
  });
}

// ---------------------------------------------------------------------------
// 2. HTTPS redirect, opt-in (#210): set FORCE_HTTPS=1 when running behind a
// proxy or load balancer that terminates TLS and sets X-Forwarded-Proto. Off by
// default, because run directly (e.g. `docker run -p 5000:5000`) nothing serves
// HTTPS and every request would redirect to a dead end. localhost is exempt.
// ---------------------------------------------------------------------------
if (/^(1|true|yes|on)$/i.test(process.env.FORCE_HTTPS || "")) {
  app.use(redirectToHTTPS([/^localhost:\d*$/, /^127\.0\.0\.1:\d*$/], [], 301));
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
// path, which may be a .br or .gz sibling of the bundle (expressStaticGzip), so that is stripped.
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
// 6. Static file serving (Brotli / Gzip), only for files the app needs (#210)
// A path outside the served set is a 404, never index.html: a missing .js file
// must not answer with HTML (a service worker could cache it under a script
// URL). expressStaticGzip then finds .br/.gz siblings of the files that pass.
// "/" is served as index.html by the static middleware; the app has no
// client-side routes (it uses the #hash only), so nothing else falls back to it.
// ---------------------------------------------------------------------------
if (served) {
  // The development server answers for index.html with the hashed bundle names, as the published
  // page has (#355): the committed file names the plain ones, which are not built. The page is
  // made once and again whenever index.html or dist/bundles.json changes (an edit, or a rebuild while
  // the server runs), not on each request, so a request never reads the disk (CodeQL). The watchers
  // poll, which survives a rebuild replacing the files, and don't keep the process alive.
  const { withBundleNames, readBundles } = require("./scripts/bundle-names.js");
  const sources = [path.join(root, "index.html"), path.join(root, "dist", "bundles.json")];
  // (The page and the error that stopped it being made are kept apart, so only the page is ever sent:
  // the error goes to the error handler, which logs it and shows a fixed message.)
  let page = null;
  let pageError = null;
  const makePage = () => {
    try {
      page = withBundleNames(fs.readFileSync(sources[0], "utf8"), readBundles());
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

app.use(
  expressStaticGzip(root, {
    enableBrotli: true,
    orderPreference: ["br", "gz"],
    serveStatic: {
      index: "index.html",
      setHeaders: (res, file) => {
        if (isHashedBundle(file)) res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      },
    },
  })
);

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
  res.status(500).type("html").send(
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
  app.listen(PORT, () => {
    console.log(`MicrobeTrace server running on port ${PORT}`);
    console.log(
      `Environment: ${process.env.NODE_ENV || "production"}`
    );
  });
}

module.exports = app;
