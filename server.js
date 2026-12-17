#!/usr/bin/env node
// @ts-check

// Serves the app's static files with Node's own http module, so the project has no runtime
// dependency (#566; it was Express). Everything it needs is here: the headers on every response,
// the HTTPS redirect, /health, static files with Content-Type, ETag, Last-Modified, 304s and byte
// ranges, and the precompressed copies scripts/build-site.js writes.
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const crypto = require("node:crypto");
const { pipeline } = require("node:stream");

// A bundle whose name carries a hash of its content (dist/bundle.NAME.HASH.js or .css, #355).
// Its name always means the same bytes, so a browser may keep it for a year without asking again.
// This must match HASHED in scripts/bundle-names.js; test/unit/bundle-names.test.js checks that.
// The Docker image has no scripts/ directory, so it is written out here rather than required.
const HASHED_BUNDLE = /^\/dist\/bundle\.[a-z]+\.[0-9a-f]{10}\.(?:js|css)$/;

// ---------------------------------------------------------------------------
// 1. Security headers (every response, including 304s, 404s and errors)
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
  // No "preload": that asks browsers to hard-wire this host as HTTPS-only, which only the preload
  // list's submission (a commitment to every subdomain, for a year at least) should do (#609)
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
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

// ---------------------------------------------------------------------------
// 2. HTTPS redirect, opt-in (#210, #400): set FORCE_HTTPS=1 when running behind a
// proxy or load balancer that terminates TLS. Off by default, because run directly
// (e.g. `docker run -p 5000:5000`) nothing serves HTTPS and every request would
// redirect to a dead end. localhost is exempt, with or without a port.
//
// Whether a request arrived over HTTPS is what decides, and X-Forwarded-Proto is believed only
// from a peer that TRUST_PROXY says may be trusted: a hop count such as 1, true, false, or a list
// of addresses, subnets and the names loopback, linklocal and uniquelocal (what Express's "trust
// proxy" took, #566). With FORCE_HTTPS on and TRUST_PROXY unset it is 1, one proxy in front.
// Without it every request looked plain HTTP and the redirect never ended (#400).
// CANONICAL_HOST (such as maps.example.org) is the host the redirect goes to; when it
// is set, the Host header is never used for the target, so a forged one cannot make
// the server redirect elsewhere.
// ---------------------------------------------------------------------------
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

// The value of TRUST_PROXY from its text: a count, a boolean, or an address list left as text
/** @param {string} text @returns {boolean | number | string} */
function parseTrustProxy(text) {
  const value = String(text).trim();
  if (/^(true|yes|on)$/i.test(value)) return true;
  if (/^(false|no|off)$/i.test(value)) return false;
  if (/^\d+$/.test(value)) return Number(value);
  return value;
}

const TRUST_NAMES = {
  loopback: ["127.0.0.1/8", "::1/128"],
  linklocal: ["169.254.0.0/16", "fe80::/10"],
  uniquelocal: ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "fc00::/7"],
};

// A function that says whether the peer at an address may be believed about X-Forwarded-*. Only
// the first hop matters here (the nearest proxy sets X-Forwarded-Proto), so a count above zero
// trusts any peer, as Express's did. A list that is not addresses is an error at startup.
/** @param {boolean | number | string} setting @returns {(address: string | undefined) => boolean} */
function trustFunction(setting) {
  if (setting === true) return () => true;
  if (setting === false || setting === 0) return () => false;
  if (typeof setting === "number") return () => setting > 0;
  const list = new net.BlockList();
  for (const entry of String(setting).split(",").map(item => item.trim()).filter(Boolean)) {
    for (const item of TRUST_NAMES[/** @type {keyof typeof TRUST_NAMES} */ (entry)] || [entry]) {
      const [address, prefix] = item.split("/");
      const family = net.isIP(address);
      if (!family || (prefix !== undefined && !/^\d{1,3}$/.test(prefix))) throw new TypeError(`TRUST_PROXY: "${entry}" is not an address, a subnet or a count`);
      const type = family === 6 ? "ipv6" : "ipv4";
      if (prefix === undefined) list.addAddress(address, type);
      else list.addSubnet(address, Number(prefix), type);
    }
  }
  return address => {
    const family = address ? net.isIP(address) : 0;
    return family !== 0 && list.check(/** @type {string} */ (address), family === 6 ? "ipv6" : "ipv4");
  };
}

/** @param {http.IncomingMessage} req @param {string} name */
const header = (req, name) => {
  const value = req.headers[name];
  return Array.isArray(value) ? value.join(", ") : value;
};

// Where a request that did not arrive over HTTPS should go, as "https://" plus the host plus
// the URL it asked for; null when it is fine as it is (secure, from localhost, or with no host).
// The host it goes to is either CANONICAL_HOST or the request's own Host header, and that one must
// look like a host: a Host with a path or user name in it is refused (a bad request) rather than
// made into a redirect to somewhere else.
/**
 * @param {http.IncomingMessage} req
 * @param {{ canonicalHost?: string, trusted: (address: string | undefined) => boolean }} options
 * @returns {{ location: string } | { bad: true } | null}
 */
function httpsRedirectFor(req, options) {
  const trusted = options.trusted(req.socket.remoteAddress);
  let protocol = /** @type {any} */ (req.socket).encrypted ? "https" : "http";
  const forwardedProto = header(req, "x-forwarded-proto");
  if (trusted && forwardedProto) protocol = forwardedProto.split(",")[0].trim();
  if (protocol === "https") return null;
  // The name the client used: X-Forwarded-Host from a trusted proxy, else Host, without its port
  const forwardedHost = header(req, "x-forwarded-host");
  const named = (trusted && forwardedHost ? forwardedHost : header(req, "host") || "").split(",")[0].trim();
  const offset = named[0] === "[" ? named.indexOf("]") + 1 : 0;
  const colon = named.indexOf(":", offset);
  const hostname = (colon === -1 ? named : named.slice(0, colon)).toLowerCase();
  if (LOCAL_HOSTS.has(hostname)) return null;
  const canonical = (options.canonicalHost || "").trim();
  const host = canonical || header(req, "host");
  if (!host) return null;
  if (!canonical && !/^(?:[a-z0-9._~-]+|\[[0-9a-f:.]+\])(?::\d{1,5})?$/i.test(host)) return { bad: true };
  return { location: encodeUrl("https://" + host + req.url) };
}

// A URL with every character that doesn't belong in one percent-encoded and existing %XX left alone
/** @param {string} url */
const encodeUrl = url => url.replace(/[^\x21-\x7e]|["<>\\^`{}]/g, ch => encodeURIComponent(ch));

// ---------------------------------------------------------------------------
// 3. Request paths (#566). Only files listed at startup are ever sent, so a request's path is
// looked up in a set and never used to look at the disk (CodeQL, #355); this reads it into the key
// to look up, and refuses anything that could mean a place outside the served files first.
// ---------------------------------------------------------------------------

// A request target (path and query) read into { key, directory, search }: the path decoded and
// split into segments, with no empty, "." or ".." segment, none that starts with a dot (so no
// dotfiles or .git), and no NUL, control character or backslash, decoded or not: so %2e%2e,
// %2f and %5c can't smuggle one in. Leading slashes are dropped ("//a" is "/a"); a doubled one
// inside the path is refused. directory is true for "/" and a path that ends in a slash. Null for
// a target that is not an origin-form path or can't be read; the caller answers 404.
/** @param {string} target @returns {{ key: string, directory: boolean, search: string } | null} */
function resolveRequestPath(target) {
  if (typeof target !== "string" || target[0] !== "/") return null;
  const question = target.indexOf("?");
  const raw = question === -1 ? target : target.slice(0, question);
  const search = question === -1 ? "" : target.slice(question);
  let decoded;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (/[\u0000-\u001f\u007f\\]/.test(decoded)) return null;
  const trimmed = decoded.replace(/^\/+/, "");
  const directory = trimmed === "" || trimmed.endsWith("/");
  const segments = trimmed === "" ? [] : (directory ? trimmed.slice(0, -1) : trimmed).split("/");
  if (segments.some(segment => segment === "" || segment.startsWith("."))) return null;
  return { key: segments.join("/"), directory, search };
}

// ---------------------------------------------------------------------------
// 4. Content types. A table of what the app serves rather than a library: what is not here is
// application/octet-stream, which with nosniff is a download and never a script.
// ---------------------------------------------------------------------------
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".tsv": "text/tab-separated-values; charset=utf-8",
  ".xml": "application/xml",
  ".geojson": "application/geo+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/vnd.microsoft.icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".zip": "application/zip",
  ".gz": "application/gzip",
  ".pdf": "application/pdf",
};
/** @param {string} file */
const contentType = file => /** @type {Record<string, string>} */ (TYPES)[path.extname(file).toLowerCase()] || "application/octet-stream";

// ---------------------------------------------------------------------------
// 5. Precompressed copies (#350). The .br and .gz copies scripts/build-site.js writes beside the
// site's text files, as a map from each file to the encodings it has a copy in, best first.
// ---------------------------------------------------------------------------
const ENCODINGS = [["br", ".br"], ["gzip", ".gz"]];

// The copies among files (a set of paths relative to the root, no leading slash)
/** @param {Set<string>} files @returns {Map<string, string[]>} */
function compressedCopies(files) {
  const copies = new Map();
  for (const file of files) {
    const encodings = ENCODINGS.filter(([, ext]) => files.has(file + ext)).map(([encoding]) => encoding);
    if (encodings.length) copies.set(file, encodings);
  }
  return copies;
}

// The encoding to send, of those a file has a copy in, for a request's Accept-Encoding header, or
// null for the file itself. The client's q-values decide; on a tie the smaller copy (Brotli) wins.
// "*" stands for any encoding not named, and a q of 0 refuses one. Identity (the file itself) wins
// only when the client names it with a higher q than every copy it would take.
/** @param {string | undefined} header @param {string[]} encodings @returns {string | null} */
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

// ---------------------------------------------------------------------------
// 6. Conditional and range requests, as the library this replaces answered them (#566)
// ---------------------------------------------------------------------------
const httpDate = (/** @type {string} */ text) => Date.parse(text);

// The entity tags and dates a request names against the ones a response has: true when the
// client's copy is current, so a 304 will do. A "Cache-Control: no-cache" request asks for the
// real thing; If-None-Match decides over If-Modified-Since where both are sent.
/** @param {http.IncomingMessage} req @param {{ ETag?: string, "Last-Modified"?: string }} headers */
function isFresh(req, headers) {
  const modifiedSince = header(req, "if-modified-since");
  const noneMatch = header(req, "if-none-match");
  if (!modifiedSince && !noneMatch) return false;
  if (/(?:^|,)\s*no-cache\s*(?:,|$)/.test(header(req, "cache-control") || "")) return false;
  if (noneMatch && noneMatch !== "*") {
    const etag = headers.ETag;
    if (!etag) return false;
    const tags = noneMatch.split(",").map(tag => tag.trim());
    if (!tags.some(tag => tag === etag || tag === "W/" + etag || "W/" + tag === etag)) return false;
  }
  if (modifiedSince) {
    const modified = headers["Last-Modified"];
    if (!modified || !(httpDate(modified) <= httpDate(modifiedSince))) return false;
  }
  return true;
}

// Whether If-Match or If-Unmodified-Since rules the request out (a 412)
/** @param {http.IncomingMessage} req @param {{ ETag?: string, "Last-Modified"?: string }} headers */
function failsPrecondition(req, headers) {
  const match = header(req, "if-match");
  if (match) {
    const etag = headers.ETag;
    if (!etag) return true;
    if (match.trim() !== "*" && match.split(",").map(tag => tag.trim()).every(tag => tag !== etag && tag !== "W/" + etag && "W/" + tag !== etag)) return true;
  }
  const unmodifiedSince = httpDate(header(req, "if-unmodified-since") || "");
  if (!Number.isNaN(unmodifiedSince)) {
    const modified = httpDate(headers["Last-Modified"] || "");
    if (Number.isNaN(modified) || modified > unmodifiedSince) return true;
  }
  return false;
}

// The bytes a Range header asks of a file of size bytes: { start, end } (both included), "unsatisfiable"
// (a 416), or null to send the whole file (no Range, another unit, several ranges, or a header that
// isn't a range at all)
/** @param {string | undefined} text @param {number} size @returns {{ start: number, end: number } | "unsatisfiable" | null} */
function parseRange(text, size) {
  const match = /^\s*bytes=(.*)$/i.exec(text || "");
  if (!match) return null;
  const specs = match[1].split(",");
  if (specs.length !== 1) return null;
  const parts = /^\s*(\d*)\s*-\s*(\d*)\s*$/.exec(specs[0]);
  if (!parts || (parts[1] === "" && parts[2] === "")) return null;
  let start;
  let end;
  if (parts[1] === "") {
    // The last N bytes
    const count = Number(parts[2]);
    if (count === 0) return "unsatisfiable";
    start = Math.max(0, size - count);
    end = size - 1;
  } else {
    start = Number(parts[1]);
    end = parts[2] === "" ? size - 1 : Math.min(Number(parts[2]), size - 1);
  }
  return start > end || start >= size ? "unsatisfiable" : { start, end };
}

// ---------------------------------------------------------------------------
// 7. The handler
// ---------------------------------------------------------------------------
const NOT_FOUND = "<!DOCTYPE html><html><head><title>404</title></head>" +
  "<body><h1>404 - Not Found</h1>" +
  '<p><a href="/">Return to MicrobeTrace</a></p></body></html>';
// The body of every redirect. The new address is in the Location header, which is what clients
// follow; the body names no part of the request, so nothing the client sent is echoed back (#566,
// CodeQL's js/reflected-xss).
const MOVED = "Moved Permanently.";
// The body of every error, so nothing about what went wrong reaches the client (#442)
const ERROR_PAGE = "<!DOCTYPE html><html><head><title>Error</title></head>" +
  "<body><h1>Something went wrong</h1>" +
  "<p>Please try refreshing the page.</p></body></html>";

// What the server is set up with from its environment
/** @param {NodeJS.ProcessEnv} env */
function optionsFromEnv(env) {
  return {
    siteDir: env.SITE_DIR ? path.resolve(__dirname, env.SITE_DIR) : null,
    forceHttps: /^(1|true|yes|on)$/i.test(env.FORCE_HTTPS || ""),
    trustProxy: parseTrustProxy(env.TRUST_PROXY || "1"),
    canonicalHost: env.CANONICAL_HOST,
  };
}

// Makes the request handler for http.createServer. Options: siteDir, a directory holding exactly the
// published files (the Docker image builds one with scripts/build-site.js), or, when it is null, the
// repository itself restricted to siteFiles(): the same list the GitHub Pages deploy publishes, so
// the two cannot drift apart. Tests, docs, package-lock.json, Dockerfile, server.js and node_modules
// stay private (#210). forceHttps, trustProxy and canonicalHost are section 2's; log is where the
// access log goes (console.log by default). The files are listed once, here: one added later is not
// served until the server restarts. close() on the handler stops the development page's watchers.
/**
 * @param {{ siteDir?: string | null, forceHttps?: boolean, trustProxy?: boolean | number | string,
 *   canonicalHost?: string, log?: (line: string) => void }} [options]
 */
function createHandler(options = {}) {
  const siteDir = options.siteDir || null;
  const root = siteDir || __dirname;
  const log = options.log || (line => console.log(line));
  const trusted = trustFunction(options.trustProxy ?? 1);

  /** @type {Set<string>} */
  let files;
  /** @type {(() => void)[]} */
  const onClose = [];
  /** @type {{ body: Buffer, etag: string } | null} */
  let page = null;
  /** @type {unknown} */
  let pageError = null;
  if (siteDir) {
    files = new Set(fs.readdirSync(root, { recursive: true, withFileTypes: true })
      .filter(entry => entry.isFile())
      .map(entry => path.relative(root, path.join(entry.parentPath, entry.name)).split(path.sep).join("/")));
  } else {
    files = new Set(require("./scripts/build-site.js").siteFiles());
    // The development server answers for index.html with the hashed bundle names, as the published
    // page has (#355): the committed file names the plain ones, which are not built. The page is
    // made once and again whenever index.html, dist/bundles.json or package.json changes (an edit, or a
    // rebuild while the server runs), not on each request, so a request never reads the disk (CodeQL).
    // The watchers poll, which survives a rebuild replacing the files, and don't keep the process
    // alive. The version is written into the page as the published one has it (#421), but without
    // the commit. (The page and the error that stopped it being made are kept apart, so only the
    // page is ever sent: the error is logged and the client sees a fixed message.)
    const { withBundleNames, readBundles } = require("./scripts/bundle-names.js");
    const { withVersion, appVersion } = require("./scripts/build-site.js");
    const sources = [path.join(root, "index.html"), path.join(root, "dist", "bundles.json"), path.join(root, "package.json")];
    const makePage = () => {
      try {
        const body = Buffer.from(withVersion(withBundleNames(fs.readFileSync(sources[0], "utf8"), readBundles()), appVersion()));
        page = { body, etag: 'W/"' + body.length.toString(16) + "-" + crypto.createHash("sha1").update(body).digest("base64").slice(0, 27) + '"' };
        pageError = null;
      } catch (err) {
        page = null;
        pageError = err;
      }
    };
    makePage();
    for (const file of sources) {
      fs.watchFile(file, { interval: 500, persistent: false }, makePage);
      onClose.push(() => fs.unwatchFile(file, makePage));
    }
  }
  const copies = compressedCopies(files);
  // The copies themselves are not served under their own names (the page asks for the file and the
  // server picks the copy), so a request for one is a 404, as it is in the development server
  const copyNames = new Set([...copies.keys()].flatMap(file => ENCODINGS.filter(([encoding]) => copies.get(file)?.includes(encoding)).map(([, ext]) => file + ext)));

  /** @param {http.ServerResponse} res @param {number} status @param {Record<string, string | number>} headers @param {string | Buffer} [body] */
  function reply(res, status, headers, body) {
    res.writeHead(status, headers);
    res.end(body);
  }
  /** @param {http.IncomingMessage} req @param {http.ServerResponse} res @param {number} status @param {string} type @param {string | Buffer} body @param {Record<string, string | number>} [extra] */
  function sendBody(req, res, status, type, body, extra = {}) {
    reply(res, status, { "Content-Type": type, "Content-Length": Buffer.byteLength(body), ...extra }, req.method === "HEAD" ? undefined : body);
  }
  /** @param {http.IncomingMessage} req @param {http.ServerResponse} res */
  const notFound = (req, res) => sendBody(req, res, 404, "text/html; charset=utf-8", NOT_FOUND);
  // A fixed page, with the status the failure carries (a bad Range is a 416, a Host that is no host a 400)
  /** @param {http.IncomingMessage} req @param {http.ServerResponse} res @param {unknown} err @param {number} [status] @param {Record<string, string | number>} [extra] */
  function fail(req, res, err, status = 500, extra = {}) {
    if (err) console.error(`${new Date().toISOString()} ERROR: ${err instanceof Error ? err.message : String(err)}`);
    if (res.headersSent) {
      res.destroy();
      return;
    }
    sendBody(req, res, status, "text/html; charset=utf-8", ERROR_PAGE, extra);
  }

  // Sends a file from files: the copy in the encoding the client takes, or the file itself, with the
  // type of the file it is a copy of. A file with copies varies by Accept-Encoding, whatever is sent.
  /** @param {http.IncomingMessage} req @param {http.ServerResponse} res @param {string} key */
  async function sendFile(req, res, key) {
    const encodings = copies.get(key);
    const encoding = encodings ? chooseEncoding(header(req, "accept-encoding"), encodings) : null;
    /** @type {[string, string | null][]} */
    const candidates = [[key, null]];
    if (encoding) candidates.unshift([key + /** @type {string[]} */ (ENCODINGS.find(([name]) => name === encoding))[1], encoding]);
    for (const [name, used] of candidates) {
      let stat;
      try {
        stat = await fs.promises.stat(path.join(root, name));
      } catch (err) {
        // A copy that was listed at startup and has gone: send the file itself, as if there were no
        // copy. Anything else (permissions, a failing disk) is the server's fault: a 500
        if (/** @type {NodeJS.ErrnoException} */ (err).code === "ENOENT" || /** @type {NodeJS.ErrnoException} */ (err).code === "ENOTDIR") continue;
        throw err;
      }
      if (!stat.isFile()) continue;
      /** @type {Record<string, string | number>} */
      const headers = { "Content-Type": contentType(key), "Accept-Ranges": "bytes" };
      if (encodings) headers.Vary = "Accept-Encoding";
      if (used) headers["Content-Encoding"] = used;
      // Only a hashed bundle is immutable, and only when a file is sent, so a 404 for a hashed name is never cached for a year
      if (isHashedBundle(key)) headers["Cache-Control"] = "public, max-age=31536000, immutable";
      headers["Last-Modified"] = stat.mtime.toUTCString();
      headers.ETag = 'W/"' + stat.size.toString(16) + "-" + stat.mtime.getTime().toString(16) + '"';
      return respondWithFile(req, res, name, stat.size, headers);
    }
    return notFound(req, res);
  }

  /** @param {http.IncomingMessage} req @param {http.ServerResponse} res @param {string} name @param {number} size @param {Record<string, string | number>} headers */
  function respondWithFile(req, res, name, size, headers) {
    const tags = /** @type {{ ETag: string, "Last-Modified": string }} */ (headers);
    if (failsPrecondition(req, tags)) return fail(req, res, null, 412);
    if (isFresh(req, tags)) {
      // A 304 carries the validators and caching headers, not the entity's own
      const kept = { ...headers };
      delete kept["Content-Type"];
      delete kept["Content-Encoding"];
      return reply(res, 304, kept);
    }
    let range = null;
    const wanted = header(req, "range");
    if (wanted) {
      // If-Range names the copy the range was worked out against: a different one gets the whole file
      const ifRange = header(req, "if-range");
      const current = !ifRange || (ifRange.includes('"') ? ifRange.includes(String(headers.ETag)) : httpDate(String(headers["Last-Modified"])) <= httpDate(ifRange));
      if (current) range = parseRange(wanted, size);
    }
    if (range === "unsatisfiable") return fail(req, res, null, 416, { ...(headers.Vary ? { Vary: headers.Vary } : {}), "Accept-Ranges": "bytes", "Content-Range": `bytes */${size}` });
    let status = 200;
    let first = 0;
    let last = size - 1;
    if (range) {
      status = 206;
      first = range.start;
      last = range.end;
      headers["Content-Range"] = `bytes ${first}-${last}/${size}`;
    }
    headers["Content-Length"] = size === 0 ? 0 : last - first + 1;
    res.writeHead(status, headers);
    if (req.method === "HEAD" || size === 0) return void res.end();
    pipeline(fs.createReadStream(path.join(root, name), { start: first, end: last }), res, err => {
      if (err) fail(req, res, err);
    });
  }

  // Whether the file at key is a hashed bundle (#355), and the page's own headers
  /** @param {string} key */
  const isHashedBundle = key => HASHED_BUNDLE.test("/" + key);

  /** @param {http.IncomingMessage} req @param {http.ServerResponse} res */
  async function route(req, res) {
    if (options.forceHttps) {
      const redirect = httpsRedirectFor(req, { canonicalHost: options.canonicalHost, trusted });
      if (redirect && "bad" in redirect) return fail(req, res, null, 400);
      if (redirect && "location" in redirect) {
        return sendBody(req, res, 301, "text/plain; charset=utf-8", MOVED, { Location: redirect.location });
      }
    }
    // Only GET and HEAD read anything; the app has no other use of the server. A 405 says the
    // method is known to be wrong for this URL, which a 404 would not (#609), and Allow lists the
    // ones that are right
    if (req.method !== "GET" && req.method !== "HEAD") {
      return sendBody(req, res, 405, "text/plain; charset=utf-8", "Method Not Allowed.", { Allow: "GET, HEAD" });
    }
    const target = resolveRequestPath(req.url || "");
    if (!target) return notFound(req, res);
    // Health check, before the static files
    if (target.key === "health") return sendBody(req, res, 200, "application/json; charset=utf-8", JSON.stringify({ status: "ok" }));
    const key = target.directory ? (target.key ? target.key + "/" : "") + "index.html" : target.key;
    // A path outside the served set is a 404, never index.html: a missing .js file must not answer
    // with HTML (a service worker could cache it under a script URL). The app has no client-side
    // routes (it uses the #hash only), so nothing falls back to the page.
    if (!files.has(key) || copyNames.has(key)) {
      // A directory asked for without its slash goes to the slash, as a web server does
      if (!target.directory && files.has(key + "/index.html")) {
        const location = "/" + target.key.split("/").map(encodeURIComponent).join("/") + "/" + target.search;
        return sendBody(req, res, 301, "text/plain; charset=utf-8", MOVED, { Location: location });
      }
      return notFound(req, res);
    }
    if (!siteDir && key === "index.html") {
      if (!page) return fail(req, res, pageError || new Error("index.html could not be made"));
      const headers = { "Content-Type": "text/html; charset=utf-8", ETag: page.etag };
      if (isFresh(req, headers)) return reply(res, 304, { ETag: page.etag });
      return sendBody(req, res, 200, headers["Content-Type"], page.body, { ETag: page.etag });
    }
    return sendFile(req, res, key);
  }

  /** @type {http.RequestListener} */
  const handler = (req, res) => {
    const start = Date.now();
    for (const [name, value] of Object.entries(securityHeaders)) res.setHeader(name, value);
    // Every response starts as "no-cache" (#211, #355): a browser may keep a copy but must revalidate it.
    // Only a hashed bundle, sent as a file, says otherwise
    res.setHeader("Cache-Control", "no-cache");
    res.on("finish", () => {
      log(`${new Date().toISOString()} ${req.method} ${req.url} ${res.statusCode} ${res.getHeader("content-length") || 0}B - ${Date.now() - start}ms`);
    });
    route(req, res).catch(err => fail(req, res, err));
  };
  return Object.assign(handler, { close: () => { for (const stop of onClose) stop(); } });
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
if (require.main === module) {
  const PORT = process.env.PORT || 5000;
  const server = http.createServer(createHandler(optionsFromEnv(process.env)));
  server.listen(PORT, () => {
    console.log(`MicrobeTrace server running on port ${PORT}`);
    console.log(
      `Environment: ${process.env.NODE_ENV || "production"}`
    );
  });
  // Docker stops a container with SIGTERM and kills it after a grace period; as PID 1 node
  // ignores the signal unless it handles it. Stop taking connections, let the open ones finish,
  // and give up after 10 seconds (#442).
  const shutdown = (/** @type {string} */ signal) => {
    console.log(`${new Date().toISOString()} ${signal} received, shutting down`);
    server.close(() => process.exit(0));
    server.closeIdleConnections();
    setTimeout(() => process.exit(1), 10000).unref();
  };
  for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => shutdown(signal));
}

// What the tests call. (The service worker adds some of the headers where the host can't;
// test/unit/sw.test.js compares them, #481)
module.exports = {
  createHandler, optionsFromEnv, resolveRequestPath, chooseEncoding, parseRange, parseTrustProxy, trustFunction,
  httpsRedirectFor, securityHeaders, contentType,
};
