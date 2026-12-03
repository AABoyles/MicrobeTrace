// @ts-check
// Tabulator is patched as it is bundled, to redraw a resized table on the next animation frame
// rather than inside its ResizeObserver callbacks, which WebKit reported as an uncaught error
// (#177). These check that the patch applies to the Tabulator installed, and that the build
// fails if it stops applying.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { patchTabulator } = require("../../scripts/patch-tabulator.js");

const root = path.join(__dirname, "..", "..");
const source = path.join(root, "node_modules", "tabulator-tables", "dist", "js", "tabulator_esm.mjs");

test("the Tabulator patch applies to the installed Tabulator", { skip: fs.existsSync(source) ? false : "Tabulator is not installed" }, () => {
  const patched = patchTabulator(fs.readFileSync(source, "utf8"));
  assert.strictEqual(patched.split("requestAnimationFrame(() => { if (!this.table.destroyed) this.redrawTable(); });").length - 1, 2);
  assert.doesNotMatch(patched.replace(/requestAnimationFrame\(\(\) => \{ if \(!this\.table\.destroyed\) this\.redrawTable\(\); \}\);/g, ""), /this\.redrawTable\(\);/);
});

test("the Tabulator patch fails the build where it doesn't apply", () => {
  assert.throws(() => patchTabulator("const nothing = 1;"), /not where the patch expects/);
  assert.throws(() => patchTabulator("this.redrawTable();"), /not where the patch expects/);
});

const manifest = path.join(root, "dist", "bundles.json");
test("the built table bundle has the patch", { skip: fs.existsSync(manifest) ? false : "dist/ is missing: run `npm run bundle`" }, () => {
  const built = fs.readFileSync(path.join(root, "dist", JSON.parse(fs.readFileSync(manifest, "utf8")).table.js), "utf8");
  assert.match(built, /requestAnimationFrame\(\(\)=>\{this\.table\.destroyed\|\|this\.redrawTable\(\)\}\)/);
});
