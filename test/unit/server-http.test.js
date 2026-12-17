// @ts-check
// server.js on Node's own http module (#566): how it reads a request path, what it answers for each
// kind of file, conditional and range requests, the precompressed copies, the headers on every
// kind of response, /health and the HTTPS redirect. Each test serves a small site of its own
// from a temporary directory (the handler's siteDir), so none needs the built dist/.
const { test, before, after, mock } = require("node:test");
const assert = require("node:assert");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const { createHandler, resolveRequestPath, chooseEncoding, parseRange, trustFunction, contentType, securityHeaders, optionsFromEnv } = require("../../server.js");

const script = "export const answer = 42;\n".repeat(200);
const hashed = "bundle.primary.0123456789.js";
/** @type {Record<string, string | Buffer>} */
const files = {
  "index.html": "<!DOCTYPE html><title>site</title>",
  "src/app.js": script,
  "src/app.js.br": zlib.brotliCompressSync(script),
  "src/app.js.gz": zlib.gzipSync(script),
  "src/only-gzip.js": script,
  "src/only-gzip.js.gz": zlib.gzipSync(script),
  "src/mod.mjs": "export {};\n",
  "src/small.js": "1;\n",
  "manifest.webmanifest": "{}",
  "vendor/engine.wasm": Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9]),
  "fonts/icons.woff2": Buffer.from("wOF2-not-really"),
  "data/table.csv": "a,b\n1,2\n",
  "data/notes.txt": "hello\n",
  "data/unknown.microbetrace": "{}",
  "img/logo.svg": "<svg xmlns='http://www.w3.org/2000/svg'/>",
  "docs/index.html": "<!DOCTYPE html><title>docs</title>",
  "docs/a.txt": "a",
  ".hidden": "secret",
  ".git/config": "secret",
  "src/.env": "secret",
  ["dist/" + hashed]: script,
  ["dist/" + hashed + ".br"]: zlib.brotliCompressSync(script),
  "dist/bundles.json": "{}",
};
let dir;
let handler;
let server;
let base;
const quiet = () => {};

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mt-server-"));
  for (const [name, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), body);
  }
  // A file outside the site that a path out of it would reach, and a link to it inside
  fs.writeFileSync(path.join(dir, "..", "mt-outside.txt"), "outside");
  fs.symlinkSync(path.join(dir, "..", "mt-outside.txt"), path.join(dir, "data", "link.txt"));
  handler = createHandler({ siteDir: dir, log: quiet });
  server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve(undefined)));
  base = "http://127.0.0.1:" + /** @type {import("node:net").AddressInfo} */ (server.address()).port;
});
after(() => {
  server.close();
  handler.close();
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(path.join(dir, "..", "mt-outside.txt"), { force: true });
});

// A request with the path exactly as given (a URL object would tidy "..", even %2e%2e, away) and the body as bytes
/** @param {string} target @param {{ method?: string, headers?: Record<string, string> }} [options] */
function request(target, options = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port: new URL(base).port, path: target, method: options.method || "GET", headers: options.headers, agent: false }, res => {
      /** @type {Buffer[]} */
      const chunks = [];
      res.on("data", chunk => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on("error", reject);
    req.end();
  });
}
// http.request refuses a path with a space or control character: send those over a socket
/** @param {string} line */
function raw(line) {
  return new Promise(resolve => {
    const socket = require("node:net").connect(Number(new URL(base).port), "127.0.0.1", () => socket.write(`${line}\r\nHost: x\r\nConnection: close\r\n\r\n`));
    let text = "";
    socket.on("data", chunk => { text += chunk; });
    socket.on("close", () => resolve(text));
  });
}

test("resolveRequestPath reads a plain path into a key, and refuses what could leave the site (#566)", () => {
  const ok = (target, key, directory = false, search = "") => assert.deepStrictEqual(resolveRequestPath(target), { key, directory, search }, target);
  ok("/", "", true);
  ok("/src/app.js", "src/app.js");
  ok("/src/app.js?v=1&x=%2e%2e", "src/app.js", false, "?v=1&x=%2e%2e");
  ok("/docs/", "docs", true);
  ok("/?", "", true, "?");
  ok("//src/app.js", "src/app.js");
  ok("///", "", true);
  ok("/a%20b/c%2Bd", "a b/c+d");
  ok("/src%2fapp.js", "src/app.js");
  ok("/caf%C3%A9.txt", "café.txt");
  for (const target of [
    // Parent segments in every spelling
    "/../package.json", "/src/../package.json", "/src/..", "/..", "/%2e%2e/package.json", "/%2E%2E/package.json", "/.%2e/x", "/%2e./x",
    "/..%2fpackage.json", "/..%2Fpackage.json", "/src/%2e%2e%2fpackage.json", "/src%2f..%2f..%2fpackage.json",
    // Backslashes, raw or encoded
    "/..\\package.json", "/..%5cpackage.json", "/..%5Cpackage.json", "/src\\app.js", "/%5c%5cserver/share",
    // The current directory
    "/./src/app.js", "/src/./app.js", "/%2e/src/app.js", "/src/%2e",
    // Dotfiles, at any depth
    "/.git/config", "/.env", "/.hidden", "/src/.env", "/src/.git/config", "/.well-known/x", "/%2egit/config", "/src/%2eenv",
    // NUL and other control characters, raw or encoded
    "/src/app.js%00", "/%00", "/src/app.js%00.txt", "/src/app\u0000.js", "/src/app.js%0d%0a", "/src/%0a", "/%1f", "/%7f",
    // A double slash inside a path is no file name
    "/src//app.js", "/src//", "/a///b",
    // An undecodable escape
    "/%E0%A4%A", "/%", "/%zz", "/src/%c0%af",
    // Not an origin-form target
    "", "*", "http://evil.test/package.json", "evil.test:443", "src/app.js",
  ]) {
    const got = resolveRequestPath(target);
    assert.strictEqual(got, null, target);
  }
  // Decoded once only: double encoding names a file called "%2e%2e", which no file is
  assert.deepStrictEqual(resolveRequestPath("/%252e%252e/package.json"), { key: "%2e%2e/package.json", directory: false, search: "" });
  // Whatever resolves has no segment a file system would treat specially
  for (const target of ["/a/b", "/%41%2f%42", "//a/", "/a b", "/é"]) {
    const got = resolveRequestPath(target);
    assert.ok(got, target);
    for (const segment of got.key.split("/")) assert.ok(segment && !segment.startsWith(".") && !/[\\\u0000-\u001f]/.test(segment), target);
  }
});

test("a path out of the site, in any spelling, is a 404 and never reads outside it (#566)", async () => {
  const targets = [
    "/..%2fmt-outside.txt", "/%2e%2e/mt-outside.txt", "/src/../../mt-outside.txt", "/src/%2e%2e/%2e%2e/mt-outside.txt",
    "/..%5cmt-outside.txt", "/%252e%252e/mt-outside.txt", "/data/../../mt-outside.txt", "/data/link.txt", "/data/%2e%2e/index.html",
    "/.hidden", "/.git/config", "/src/.env", "/%2ehidden", "/src/app.js%00", "/%E0%A4%A", "/src/app.js/", "/index.html/",
    "/src", "/src/", "/nope", "/nope.js", "/data/", "/docs/a.txt/", "//..//mt-outside.txt",
  ];
  for (const target of targets) {
    const res = await request(target);
    assert.strictEqual(res.status, 404, target);
    assert.doesNotMatch(res.body.toString(), /outside|secret|<title>site/, target);
  }
  for (const line of ["GET /../mt-outside.txt HTTP/1.1", "GET /src/../../mt-outside.txt HTTP/1.1", "GET /a/b/../../mt-outside.txt HTTP/1.1", "GET http://evil.test/index.html HTTP/1.1", "GET * HTTP/1.1", "GET /%00 HTTP/1.1"]) {
    const text = String(await raw(line));
    assert.match(text, /^HTTP\/1\.1 404 /, line);
    assert.doesNotMatch(text, /outside|secret|<title>site/, line);
  }
});

test("serves files with their content types, .wasm, .mjs, .webmanifest and fonts included (#566)", async () => {
  const expected = {
    "/": "text/html; charset=utf-8",
    "/index.html": "text/html; charset=utf-8",
    "/src/app.js": "text/javascript; charset=utf-8",
    "/src/mod.mjs": "text/javascript; charset=utf-8",
    "/manifest.webmanifest": "application/manifest+json; charset=utf-8",
    "/vendor/engine.wasm": "application/wasm",
    "/fonts/icons.woff2": "font/woff2",
    "/data/table.csv": "text/csv; charset=utf-8",
    "/data/notes.txt": "text/plain; charset=utf-8",
    "/data/unknown.microbetrace": "application/octet-stream",
    "/img/logo.svg": "image/svg+xml",
    "/dist/bundles.json": "application/json; charset=utf-8",
  };
  for (const [url, type] of Object.entries(expected)) {
    const res = await request(url, { headers: { "accept-encoding": "identity" } });
    assert.strictEqual(res.status, 200, url);
    assert.strictEqual(res.headers["content-type"], type, url);
    assert.strictEqual(Number(res.headers["content-length"]), res.body.length, url);
    assert.strictEqual(res.headers["accept-ranges"], "bytes", url);
    assert.match(res.headers["etag"] || "", /^W\/"[0-9a-f]+-[0-9a-f]+"$/, url);
    assert.ok(Date.parse(res.headers["last-modified"] || ""), url);
    assert.strictEqual(res.headers["cache-control"], "no-cache", url);
  }
  assert.strictEqual(contentType("/x/app.JS"), "text/javascript; charset=utf-8");
  assert.strictEqual(contentType("noextension"), "application/octet-stream");
  assert.deepStrictEqual((await request("/vendor/engine.wasm")).body, files["vendor/engine.wasm"]);
  // A directory with an index.html answers for its slash, and sends the browser there without it
  assert.match((await request("/docs/")).body.toString(), /<title>docs/);
  const redirect = await request("/docs?x=1");
  assert.strictEqual(redirect.status, 301);
  assert.strictEqual(redirect.headers.location, "/docs/?x=1");
  // The body echoes nothing of the request: the address is in Location only (CodeQL js/reflected-xss)
  const reflected = await request("/docs?%3Cscript%3Ealert(1)%3C/script%3E");
  assert.strictEqual(reflected.status, 301);
  assert.strictEqual(reflected.body.toString(), "Moved Permanently.");
  assert.strictEqual((await request("//docs")).headers.location, "/docs/", "a double slash never makes a redirect to another host");
});

test("a hashed bundle is immutable, also compressed and on a 304; a 404 for one is not (#211, #355)", async () => {
  const url = "/dist/" + hashed;
  const immutable = "public, max-age=31536000, immutable";
  const first = await request(url, { headers: { "accept-encoding": "br" } });
  assert.strictEqual(first.headers["cache-control"], immutable);
  assert.strictEqual(first.headers["content-encoding"], "br");
  const again = await request(url, { headers: { "accept-encoding": "br", "if-none-match": first.headers.etag || "" } });
  assert.strictEqual(again.status, 304);
  assert.strictEqual(again.headers["cache-control"], immutable);
  const missing = await request("/dist/bundle.primary.9999999999.js");
  assert.strictEqual(missing.status, 404);
  assert.strictEqual(missing.headers["cache-control"], "no-cache");
  for (const other of ["/src/app.js", "/index.html", "/dist/bundles.json"]) assert.strictEqual((await request(other)).headers["cache-control"], "no-cache", other);
});

test("conditional requests: If-None-Match and If-Modified-Since give a 304 with no body (#566)", async () => {
  const first = await request("/src/small.js");
  const { etag, "last-modified": modified } = first.headers;
  assert.ok(etag && modified);
  const notModified = async headers => {
    const res = await request("/src/small.js", { headers });
    assert.strictEqual(res.status, 304, JSON.stringify(headers));
    assert.strictEqual(res.body.length, 0);
    assert.strictEqual(res.headers.etag, etag);
    assert.strictEqual(res.headers["last-modified"], modified);
    assert.strictEqual(res.headers["cache-control"], "no-cache");
    assert.strictEqual(res.headers["content-type"], undefined);
    assert.strictEqual(res.headers["content-length"], undefined);
    assert.strictEqual(res.headers["content-security-policy"], securityHeaders["Content-Security-Policy"], "a 304 has the security headers");
  };
  await notModified({ "if-none-match": etag });
  await notModified({ "if-none-match": String(etag).slice(2) });
  await notModified({ "if-none-match": '"other", ' + etag });
  await notModified({ "if-none-match": "*" });
  await notModified({ "if-modified-since": String(modified) });
  await notModified({ "if-none-match": etag, "if-modified-since": String(modified) });
  const full = async headers => assert.strictEqual((await request("/src/small.js", { headers })).status, 200, JSON.stringify(headers));
  await full({ "if-none-match": '"other"' });
  await full({ "if-modified-since": "Thu, 01 Jan 1970 00:00:00 GMT" });
  await full({ "if-modified-since": "garbage" });
  // If-None-Match decides over If-Modified-Since, and a reload ("no-cache") always gets the file
  await full({ "if-none-match": '"other"', "if-modified-since": String(modified) });
  await full({ "if-none-match": etag, "cache-control": "no-cache" });
  assert.strictEqual((await request("/src/small.js", { method: "HEAD", headers: { "if-none-match": etag } })).status, 304);
  // A 304 for a copy is about that copy: the file's own tag does not match it
  const br = await request("/src/app.js", { headers: { "accept-encoding": "br" } });
  assert.strictEqual((await request("/src/app.js", { headers: { "accept-encoding": "br", "if-none-match": br.headers.etag || "" } })).status, 304);
  assert.strictEqual((await request("/src/app.js", { headers: { "accept-encoding": "identity", "if-none-match": br.headers.etag || "" } })).status, 200);
  // Preconditions that fail are a 412
  assert.strictEqual((await request("/src/small.js", { headers: { "if-match": '"other"' } })).status, 412);
  assert.strictEqual((await request("/src/small.js", { headers: { "if-match": etag } })).status, 200);
  assert.strictEqual((await request("/src/small.js", { headers: { "if-unmodified-since": "Thu, 01 Jan 1970 00:00:00 GMT" } })).status, 412);
});

test("TRUST_PROXY defaults to one proxy, the setting FORCE_HTTPS behind a proxy needs (#400, #609)", () => {
  assert.strictEqual(optionsFromEnv({ FORCE_HTTPS: "1" }).trustProxy, 1);
  assert.strictEqual(optionsFromEnv({ FORCE_HTTPS: "1", TRUST_PROXY: "false" }).trustProxy, false);
});

test("HSTS does not ask for preload: that is a commitment made by submitting the domain (#609)", () => {
  assert.strictEqual(securityHeaders["Strict-Transport-Security"], "max-age=31536000; includeSubDomains");
});

test("HEAD answers with the headers of a GET and no body; other methods are a 405 that names GET and HEAD (#566, #609)", async () => {
  for (const url of ["/", "/src/app.js", "/health", "/nope", "/vendor/engine.wasm"]) {
    const get = await request(url);
    const head = await request(url, { method: "HEAD" });
    assert.strictEqual(head.status, get.status, url);
    assert.strictEqual(head.body.length, 0, url);
    assert.strictEqual(head.headers["content-length"], get.headers["content-length"], url);
    assert.strictEqual(head.headers["content-type"], get.headers["content-type"], url);
    assert.strictEqual(head.headers.etag, get.headers.etag, url);
  }
  for (const method of ["POST", "PUT", "DELETE", "PATCH", "OPTIONS"]) {
    for (const url of ["/", "/src/app.js", "/health", "/nope"]) {
      const res = await request(url, { method });
      assert.strictEqual(res.status, 405, method + " " + url);
      assert.strictEqual(res.headers.allow, "GET, HEAD", method + " " + url);
      assert.strictEqual(res.headers["x-content-type-options"], "nosniff");
    }
  }
});

test("byte ranges: one range is a 206, several or malformed ones the whole file, an impossible one a 416 (#566)", async () => {
  const wasm = /** @type {Buffer} */ (files["vendor/engine.wasm"]);
  const get = headers => request("/vendor/engine.wasm", { headers });
  const part = await get({ range: "bytes=0-3" });
  assert.strictEqual(part.status, 206);
  assert.deepStrictEqual(part.body, wasm.subarray(0, 4));
  assert.strictEqual(part.headers["content-range"], `bytes 0-3/${wasm.length}`);
  assert.strictEqual(part.headers["content-length"], "4");
  assert.strictEqual(part.headers["content-type"], "application/wasm");
  assert.deepStrictEqual((await get({ range: "bytes=-5" })).body, wasm.subarray(wasm.length - 5));
  assert.deepStrictEqual((await get({ range: "bytes=5-" })).body, wasm.subarray(5));
  assert.deepStrictEqual((await get({ range: `bytes=${wasm.length - 2}-99999` })).body, wasm.subarray(wasm.length - 2), "an end past the file stops at the file");
  for (const range of ["bytes=0-1,4-5", "bytes=abc", "items=0-1", "bytes=", "bytes=-"]) {
    const res = await get({ range });
    assert.strictEqual(res.status, 200, range);
    assert.deepStrictEqual(res.body, wasm, range);
  }
  for (const range of ["bytes=99999-", "bytes=9-0", "bytes=-0", `bytes=${wasm.length}-`]) {
    const res = await get({ range });
    assert.strictEqual(res.status, 416, range);
    assert.strictEqual(res.headers["content-range"], `bytes */${wasm.length}`);
    assert.match(res.body.toString(), /Something went wrong/);
    assert.strictEqual(res.headers["x-content-type-options"], "nosniff");
  }
  // If-Range with another tag or date means the client's copy is stale: the whole file
  const { etag, "last-modified": modified } = (await get({})).headers;
  assert.strictEqual((await get({ range: "bytes=0-1", "if-range": String(etag) })).status, 206);
  assert.strictEqual((await get({ range: "bytes=0-1", "if-range": '"other"' })).status, 200);
  assert.strictEqual((await get({ range: "bytes=0-1", "if-range": String(modified) })).status, 206);
  assert.strictEqual((await get({ range: "bytes=0-1", "if-range": "Thu, 01 Jan 1970 00:00:00 GMT" })).status, 200);
  assert.strictEqual((await request("/vendor/engine.wasm", { method: "HEAD", headers: { range: "bytes=0-3" } })).headers["content-length"], "4");
  assert.deepStrictEqual(parseRange("bytes=2-4", 10), { start: 2, end: 4 });
  assert.strictEqual(parseRange("bytes=2-4", 0), "unsatisfiable");
  assert.strictEqual(parseRange(undefined, 10), null);
});

test("sends the Brotli or gzip copy by Accept-Encoding, with Vary, and the file's own type (#350, #566)", async () => {
  const inflate = res => ({ br: zlib.brotliDecompressSync, gzip: zlib.gunzipSync })[res.headers["content-encoding"]](res.body).toString();
  const br = await request("/src/app.js", { headers: { "accept-encoding": "gzip, deflate, br" } });
  assert.strictEqual(br.headers["content-encoding"], "br");
  assert.strictEqual(br.headers.vary, "Accept-Encoding");
  assert.strictEqual(br.headers["content-type"], "text/javascript; charset=utf-8");
  assert.strictEqual(inflate(br), script);
  assert.strictEqual(Number(br.headers["content-length"]), br.body.length);
  const gz = await request("/src/app.js", { headers: { "accept-encoding": "gzip" } });
  assert.strictEqual(gz.headers["content-encoding"], "gzip");
  assert.strictEqual(inflate(gz), script);
  for (const encoding of [undefined, "identity", "br;q=0, gzip;q=0", "deflate", ""]) {
    const plain = await request("/src/app.js", { headers: encoding === undefined ? {} : { "accept-encoding": encoding } });
    assert.strictEqual(plain.headers["content-encoding"], undefined, String(encoding));
    assert.strictEqual(plain.headers.vary, "Accept-Encoding", "the file itself varies too: " + encoding);
    assert.strictEqual(plain.body.toString(), script);
  }
  assert.strictEqual((await request("/src/app.js", { headers: { "accept-encoding": "br;q=0, gzip" } })).headers["content-encoding"], "gzip");
  assert.strictEqual((await request("/src/app.js", { headers: { "accept-encoding": "*" } })).headers["content-encoding"], "br");
  assert.strictEqual((await request("/src/app.js", { headers: { "accept-encoding": "gzip;q=0.9, br;q=0.5" } })).headers["content-encoding"], "gzip");
  // Only a gzip copy: a browser that takes only Brotli gets the file
  assert.strictEqual((await request("/src/only-gzip.js", { headers: { "accept-encoding": "br" } })).headers["content-encoding"], undefined);
  assert.strictEqual((await request("/src/only-gzip.js", { headers: { "accept-encoding": "br, gzip" } })).headers["content-encoding"], "gzip");
  // A file with no copies says nothing about encodings
  const small = await request("/src/small.js", { headers: { "accept-encoding": "br" } });
  assert.strictEqual(small.headers["content-encoding"], undefined);
  assert.strictEqual(small.headers.vary, undefined);
  // The page itself has no copy here, a copy of an unknown type is still octet-stream, and the copies are not served as files
  assert.strictEqual((await request("/", { headers: { "accept-encoding": "br" } })).headers["content-encoding"], undefined);
  for (const url of ["/src/app.js.br", "/src/app.js.gz", "/dist/" + hashed + ".br"]) assert.strictEqual((await request(url)).status, 404, url);
  assert.strictEqual(chooseEncoding("br;q=0.4, gzip;q=0.5", ["br", "gzip"]), "gzip");
  assert.strictEqual(chooseEncoding("gzip, identity;q=2", ["br", "gzip"]), null);
  // A copy that has gone since the server started: the file is sent in its place
  fs.rmSync(path.join(dir, "src", "only-gzip.js.gz"));
  const gone = await request("/src/only-gzip.js", { headers: { "accept-encoding": "gzip" } });
  assert.strictEqual(gone.status, 200);
  assert.strictEqual(gone.headers["content-encoding"], undefined);
  assert.strictEqual(gone.body.toString(), script);
});

test("every response has the security headers: 200, 206, 301, 304, 404, 412, 416 and 500 (#566)", async () => {
  const etag = (await request("/src/small.js")).headers.etag || "";
  const responses = {
    200: await request("/src/small.js"),
    206: await request("/vendor/engine.wasm", { headers: { range: "bytes=0-1" } }),
    301: await request("/docs"),
    304: await request("/src/small.js", { headers: { "if-none-match": etag } }),
    404: await request("/nope"),
    412: await request("/src/small.js", { headers: { "if-match": '"x"' } }),
    416: await request("/src/small.js", { headers: { range: "bytes=999-" } }),
    health: await request("/health"),
    head: await request("/", { method: "HEAD" }),
    post: await request("/", { method: "POST" }),
  };
  const mocked = mock.method(fs.promises, "stat", async () => { throw Object.assign(new Error("disk on fire: /secret/path"), { code: "EIO" }); });
  try {
    responses[500] = await request("/src/small.js");
  } finally {
    mocked.mock.restore();
  }
  for (const [name, res] of Object.entries(responses)) {
    assert.strictEqual(String(res.status), /^\d+$/.test(name) ? name : String(res.status));
    for (const [key, value] of Object.entries(securityHeaders)) assert.strictEqual(res.headers[key.toLowerCase()], value, `${name}: ${key}`);
    assert.strictEqual(res.headers["x-powered-by"], undefined, name);
    assert.ok(res.headers["cache-control"], name + " says how it may be cached");
    assert.ok(res.headers.date, name);
  }
  // The 404 and the error page are fixed pages, never cached for long, and tell nothing about the failure
  assert.match(responses[404].body.toString(), /404 - Not Found/);
  assert.strictEqual(responses[404].headers["content-type"], "text/html; charset=utf-8");
  assert.strictEqual(responses[404].headers["cache-control"], "no-cache");
  assert.strictEqual(responses[500].headers["cache-control"], "no-cache");
  assert.match(responses[500].body.toString(), /Something went wrong/);
  assert.doesNotMatch(responses[500].body.toString(), /EIO|disk|secret/);
  assert.strictEqual(responses[500].headers["content-encoding"], undefined);
  // The wasm engine is the one script that needs this in the CSP (#481)
  assert.match(String(responses[200].headers["content-security-policy"]), /script-src 'self' 'wasm-unsafe-eval'/);
});

test("/health says only that it is ok, with or without a slash or query, for GET and HEAD (#566)", async () => {
  for (const url of ["/health", "/health/", "/health?x=1"]) {
    const res = await request(url);
    assert.strictEqual(res.status, 200, url);
    assert.deepStrictEqual(JSON.parse(res.body.toString()), { status: "ok" });
    assert.strictEqual(res.headers["content-type"], "application/json; charset=utf-8");
    assert.strictEqual(res.headers["cache-control"], "no-cache");
  }
  assert.strictEqual((await request("/health", { method: "POST" })).status, 405);
  assert.strictEqual((await request("/health/x")).status, 404);
});

test("the access log says what was asked and answered", async () => {
  const lines = [];
  const logged = createHandler({ siteDir: dir, log: line => lines.push(line) });
  const local = http.createServer(logged);
  await new Promise(resolve => local.listen(0, "127.0.0.1", () => resolve(undefined)));
  try {
    const port = /** @type {import("node:net").AddressInfo} */ (local.address()).port;
    await new Promise(resolve => http.get(`http://127.0.0.1:${port}/nope?q=1`, res => { res.resume(); res.on("end", resolve); }));
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.match(lines[0], /^\S+ GET \/nope\?q=1 404 141B - \d+ms$/);
  } finally {
    local.close();
    logged.close();
  }
});

test("optionsFromEnv reads the variables the server answers to (#210, #400)", () => {
  assert.deepStrictEqual(optionsFromEnv({}), { siteDir: null, forceHttps: false, trustProxy: 1, canonicalHost: undefined });
  const set = optionsFromEnv({ SITE_DIR: "_site", FORCE_HTTPS: "Yes", TRUST_PROXY: "loopback", CANONICAL_HOST: "maps.example.org" });
  assert.strictEqual(set.siteDir, path.resolve(__dirname, "../..", "_site"));
  assert.strictEqual(set.forceHttps, true);
  assert.strictEqual(set.trustProxy, "loopback");
  assert.strictEqual(set.canonicalHost, "maps.example.org");
  assert.strictEqual(optionsFromEnv({ FORCE_HTTPS: "0" }).forceHttps, false);
});

test("trustFunction: counts, booleans, addresses, subnets and names; a bad entry is an error at startup (#566)", () => {
  assert.strictEqual(trustFunction(true)("203.0.113.9"), true);
  assert.strictEqual(trustFunction(false)("127.0.0.1"), false);
  assert.strictEqual(trustFunction(0)("127.0.0.1"), false);
  assert.strictEqual(trustFunction(2)("203.0.113.9"), true);
  const loopback = trustFunction("loopback");
  assert.ok(loopback("127.0.0.1") && loopback("127.1.2.3") && loopback("::1") && loopback("::ffff:127.0.0.1"));
  assert.ok(!loopback("10.0.0.1") && !loopback(undefined));
  const list = trustFunction("203.0.113.9, 10.0.0.0/8, uniquelocal");
  assert.ok(list("203.0.113.9") && list("10.200.0.1") && list("192.168.1.1") && list("fd00::1"));
  assert.ok(!list("203.0.113.10") && !list("8.8.8.8"));
  for (const bad of ["not-an-address", "10.0.0.0/x", "loopbak"]) assert.throws(() => trustFunction(bad), TypeError, bad);
});

test("the server refuses to start if the site directory is missing, rather than serving the repository", () => {
  assert.throws(() => createHandler({ siteDir: path.join(dir, "no-such-dir"), log: quiet }), /ENOENT/);
});
