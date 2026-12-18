// The published index.html preloads the modules the page imports at startup (#352), so they
// arrive in parallel instead of one import level per round trip. These check the list and the
// tags written into the published copy (scripts/build-site.js), without a build.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { startupModules, withModulePreloads, withViewPreload, withVersion } = require("../../scripts/build-site.js");
const { importsOf, shellList, root } = require("../../scripts/build-sw.js");

const committed = fs.readFileSync(path.join(root, "index.html"), "utf8");
const modules = startupModules();
const published = withModulePreloads(committed, modules);
const tags = [...published.matchAll(/<link rel="modulepreload" href="([^"]+)">/g)].map(m => m[1]);

test("every module the page imports at startup gets exactly one modulepreload tag (#352)", () => {
  for (const file of ["src/mt.js", "src/index.js", "src/webmcp.js", "src/common.js", "src/views.js", "components/files.js"]) {
    assert.ok(modules.includes(file), file + " is imported at startup but not listed");
  }
  assert.deepStrictEqual(tags, modules, "the tags are the startup modules, once each, in order");
  assert.strictEqual(new Set(tags).size, tags.length);
});

test("the list is closed under static imports, and every module is in the app shell", () => {
  const shell = new Set(shellList());
  for (const file of modules) {
    assert.ok(shell.has(file), file + " is preloaded but is not in the app shell");
    for (const imported of importsOf(file)) {
      assert.ok(modules.includes(imported), file + " imports " + imported + ", which is not preloaded");
    }
  }
});

test("no lazy module is preloaded: other views, WebMCP tools, lazy bundles, fonts and images stay out", () => {
  assert.ok(!tags.includes("src/webmcp/index.js"), "the WebMCP tool index is loaded only when WebMCP is on (#351)");
  // (src/webmcp/core/ is the core's own parts, which src/webmcp.js imports at startup, #667)
  assert.ok(!tags.some(tag => tag.startsWith("src/webmcp/") && tag !== "src/webmcp/tool-index.js" && tag !== "src/webmcp/context.js" && !tag.startsWith("src/webmcp/core/")),
    "a WebMCP tool is preloaded (only the index, the small context module and the core's parts load at startup, #613, #667)");
  assert.ok(!tags.includes("src/webmcp/core.js"), "the tools' helper module is preloaded, but only the tools import it");
  assert.ok(!tags.some(tag => tag.startsWith("components/") && tag !== "components/files.js" && !tag.startsWith("components/files/")), "a view other than the Files view (or its helper modules, #614) is preloaded");
  assert.ok(!tags.some(tag => tag.startsWith("dist/") || tag.startsWith("vendor/") || tag.startsWith("fonts/") || tag.startsWith("img/")),
    "a bundle, vendor file, font or image is preloaded");
  // Workers are started with new Worker(), so only the helpers that the main thread also imports are in the graph
  assert.deepStrictEqual(tags.filter(tag => tag.startsWith("workers/")).sort(), ["workers/cells.js", "workers/flat-tree.js"],
    "only workers/flat-tree.js (links-clusters.js imports it) and workers/cells.js (the formats import it, #410) are preloaded");
});

test("the preloads are same-origin and come in <head>, before the first module script", () => {
  for (const tag of tags) assert.ok(!/^([a-z]+:|\/\/)/i.test(tag) && !tag.startsWith("/"), tag + " is not a relative, same-origin path");
  const first = published.indexOf('rel="modulepreload"');
  assert.ok(first > 0, "no modulepreload tag");
  assert.ok(first < published.indexOf('<script type="module"'), "a preload comes after the first module script");
  assert.ok(first < published.indexOf("</head>"), "a preload is outside <head>");
  assert.ok(published.indexOf("</head>") < published.indexOf("<body"), "</head> is not before <body>");
});

test("the committed index.html has no preloads, so development is unchanged", () => {
  assert.ok(!committed.includes("modulepreload"));
});

test("the transform refuses a page without exactly one </head>", () => {
  assert.throws(() => withModulePreloads("<html><body></body></html>", modules), /exactly one <\/head>/);
  assert.throws(() => withModulePreloads("<head></head><head></head>", modules), /exactly one <\/head>/);
  assert.throws(() => withViewPreload("<html><body></body></html>"), /exactly one <\/head>/);
});

// The Files view's HTML is preloaded in <head> (#421), with crossorigin so that views.js's fetch() uses it
test("the published page preloads the Files view's HTML for fetch()", () => {
  const page = withViewPreload(committed);
  const tag = '<link rel="preload" as="fetch" crossorigin href="components/files.html">';
  assert.ok(page.indexOf(tag) > 0 && page.indexOf(tag) < page.indexOf("</head>"));
  assert.ok(!committed.includes(tag));
});

// The version is written into the page (#421), so startup doesn't fetch package.json for it
test("the version and commit are written into Help > About's version span, escaped", () => {
  assert.ok(committed.includes('<span id="version"></span>'), "the committed page leaves the version empty");
  const page = withVersion(committed, "1.2.3", "abc1234");
  assert.ok(page.includes('<span id="version" data-version="1.2.3" data-commit="abc1234">1.2.3 (abc1234)</span>'));
  assert.ok(withVersion(committed, "1.2.3", null).includes('<span id="version" data-version="1.2.3">1.2.3</span>'));
  assert.ok(withVersion(committed, '1"<b>', null).includes('data-version="1&#34;&#60;b&#62;">1&#34;&#60;b&#62;</span>'));
  assert.throws(() => withVersion("<p></p>", "1.2.3"), /exactly one/);
});

test("the app shell leaves out package.json, which the page no longer fetches (#421)", () => {
  assert.ok(!shellList().includes("package.json"));
});
