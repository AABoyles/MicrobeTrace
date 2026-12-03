// @ts-check
// TidyTree is patched as it is bundled, to size its ruler's background with CSS rather than
// `calc()` in an SVG attribute, which WebKit reports as an error (#177). These check that the
// patch applies to the TidyTree installed, and that the build fails if it stops applying.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { patchTidyTree } = require("../../scripts/patch-tidytree.js");

const root = path.join(__dirname, "..", "..");
const source = path.join(root, "node_modules", "tidytree", "src", "main.ts");

test("the TidyTree patch applies to the installed TidyTree", { skip: fs.existsSync(source) ? false : "TidyTree is not installed" }, () => {
  const patched = patchTidyTree(fs.readFileSync(source, "utf8"));
  assert.doesNotMatch(patched, /\.attr\("(width|height)", `calc\(/);
  assert.match(patched, /\.style\("height", null\)\.style\("width", `calc\(100% - /);
  assert.match(patched, /\.style\("width", null\)\.style\("height", `calc\(100% - /);
});

test("the TidyTree patch fails the build where it doesn't apply", () => {
  assert.throws(() => patchTidyTree("const nothing = 1;"), /not where the patch expects/);
});

const manifest = path.join(root, "dist", "bundles.json");
test("the built tree bundle has the patch", { skip: fs.existsSync(manifest) ? false : "dist/ is missing: run `npm run bundle`" }, () => {
  const built = fs.readFileSync(path.join(root, "dist", JSON.parse(fs.readFileSync(manifest, "utf8")).tree.js), "utf8");
  assert.doesNotMatch(built, /attr\("(width|height)",`calc\(/);
  assert.match(built, /style\("width",`calc\(100% - /);
});
