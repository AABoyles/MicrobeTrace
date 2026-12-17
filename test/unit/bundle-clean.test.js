// bundle.js removes the files an earlier build left in vendor/ and fonts/ that this one no
// longer makes, since build-sw.js and build-site.js serve and precache every file there (#610).
// It removes only files of the kinds it writes, never a directory or another kind of file.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { GENERATED_FILES, GENERATED_KINDS, removeStale } = require("../../scripts/bundle.js");

const root = path.join(__dirname, "..", "..");

test("removeStale removes only stale files of the kinds the build writes", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mt-clean-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const name of ["cosmos.min.js", "old-library.mjs", "old.wasm", "notes.txt"]) fs.writeFileSync(path.join(dir, name), "x");
  fs.mkdirSync(path.join(dir, "kept.js"));
  const removed = removeStale(dir, ["cosmos.min.js"], GENERATED_KINDS.vendor);
  assert.deepStrictEqual(removed.sort(), ["old-library.mjs", "old.wasm"]);
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), ["cosmos.min.js", "kept.js", "notes.txt"]);
});

test("removeStale takes the old woff from fonts/ (#353)", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mt-clean-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "bootstrap-icons.woff2"), "x");
  fs.writeFileSync(path.join(dir, "bootstrap-icons.woff"), "x");
  assert.deepStrictEqual(removeStale(dir, GENERATED_FILES.fonts, GENERATED_KINDS.fonts), ["bootstrap-icons.woff"]);
});

test("removeStale does nothing where the directory is missing", () => {
  assert.deepStrictEqual(removeStale(path.join(os.tmpdir(), "mt-clean-missing-" + process.pid), [], GENERATED_KINDS.vendor), []);
});

// The list must name every file the build writes there, or the next build would remove one
test("the built vendor/ and fonts/ hold exactly the files bundle.js lists", { skip: fs.existsSync(path.join(root, "vendor", "cosmos.min.js")) ? false : "vendor/ is missing: run `npm run bundle`" }, () => {
  for (const dir of Object.keys(GENERATED_FILES)) {
    const built = fs.readdirSync(path.join(root, dir)).filter(name => GENERATED_KINDS[dir].test(name)).sort();
    assert.deepStrictEqual(built, [...GENERATED_FILES[dir]].sort(), dir);
  }
});
