// cosmos.gl is patched as it is bundled, to start watching its canvas's size on
// the next animation frame rather than inside luma.gl's ResizeObserver callback,
// which WebKit reported as an uncaught error (#431). These check that the patch
// applies to the cosmos.gl installed, and that the build fails if it stops applying.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { patchCosmos } = require("../../scripts/patch-cosmos.js");

const root = path.join(__dirname, "..", "..");
const source = path.join(root, "node_modules", "@cosmos.gl", "graph", "dist", "index.js");

test("the cosmos.gl patch applies to the installed cosmos.gl", { skip: fs.existsSync(source) ? false : "cosmos.gl is not installed" }, () => {
  const patched = patchCosmos(fs.readFileSync(source, "utf8"));
  assert.match(patched, /requestAnimationFrame\(\(\) => \{ if \(!this\._isDestroyed && this\.resizeObserver\) this\.resizeObserver\.observe\(this\.canvas\); \}\)/);
  assert.doesNotMatch(patched, /, this\.resizeObserver\.observe\(this\.canvas\)\);/);
});

test("the cosmos.gl patch fails the build where it doesn't apply", () => {
  assert.throws(() => patchCosmos("const nothing = 1;"), /not where the patch expects/);
});

test("the built cosmos.gl has the patch", { skip: fs.existsSync(path.join(root, "vendor", "cosmos.min.js")) ? false : "vendor/ is missing: run `npm run bundle`" }, () => {
  const built = fs.readFileSync(path.join(root, "vendor", "cosmos.min.js"), "utf8");
  assert.match(built, /requestAnimationFrame\(\(\)=>\{!this\._isDestroyed&&this\.resizeObserver&&this\.resizeObserver\.observe\(this\.canvas\)\}\)/);
});
