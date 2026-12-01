// The published index.html preloads the modules the page imports at startup (#352), so they
// arrive in parallel instead of one import level per round trip. These check the list and the
// tags written into the published copy (scripts/build-site.js), without a build.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { startupModules, withModulePreloads } = require("../../scripts/build-site.js");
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
  assert.ok(!tags.some(tag => tag.startsWith("src/webmcp/") && tag !== "src/webmcp/tool-index.js"), "a WebMCP tool is preloaded");
  assert.ok(!tags.some(tag => tag.startsWith("components/") && tag !== "components/files.js"), "a view other than the Files view is preloaded");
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
});
