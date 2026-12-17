// Each scripts/patch-*.js finds the dependency file it patches by path. If a dependency moves
// that file, the patch would no longer be applied and nothing would say so, so bundle.js asks
// each plugin, once the builds are done, whether it patched a file, and fails if not (#610).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const esbuild = require("esbuild");
const { patchPlugin } = require("../../scripts/patch-plugin.js");
const { cosmosPatch } = require("../../scripts/patch-cosmos.js");
const { tidyTreePatch } = require("../../scripts/patch-tidytree.js");

function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mt-patch-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("a patch that matched no file fails the build", async t => {
  const dir = scratch(t);
  fs.writeFileSync(path.join(dir, "entry.js"), "console.log(1);\n");
  const plugin = patchPlugin("patch-moved", /[\\/]moved\.js$/, "js", source => source);
  await esbuild.build({ entryPoints: [path.join(dir, "entry.js")], bundle: true, write: false, logLevel: "silent", plugins: [plugin.plugin] });
  assert.throws(() => plugin.assertApplied(), /scripts\/patch-moved\.js matched no file/);
});

test("a patch that matched its file passes, and the file is patched", async t => {
  const dir = scratch(t);
  fs.writeFileSync(path.join(dir, "entry.js"), "import './dep.js';\n");
  fs.writeFileSync(path.join(dir, "dep.js"), "console.log('before');\n");
  const plugin = patchPlugin("patch-dep", /[\\/]dep\.js$/, "js", source => source.replace("before", "after"));
  const result = await esbuild.build({ entryPoints: [path.join(dir, "entry.js")], bundle: true, write: false, logLevel: "silent", plugins: [plugin.plugin] });
  assert.doesNotThrow(() => plugin.assertApplied());
  assert.deepStrictEqual([...plugin.patched], [path.join(dir, "dep.js")]);
  assert.match(result.outputFiles[0].text, /after/);
});

test("the cosmos.gl and TidyTree patches can say whether they applied", () => {
  for (const patch of [cosmosPatch, tidyTreePatch]) assert.strictEqual(typeof patch.assertApplied, "function");
});
