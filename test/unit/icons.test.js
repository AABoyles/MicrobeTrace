// The Bootstrap Icons are cut down to the ones the app draws (#353). scripts/bundle.js keeps
// only the icon rules for the bi-* names in index.html, src/ and components/ (plus its
// RUNTIME_ICONS), and subsets the woff2 to their glyphs. These fail when the app draws an icon
// the built CSS doesn't define, which would show as an empty space. They need dist/ and
// fonts/ (`npm run bundle`).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { usedIconNames, RUNTIME_ICONS, ICON_FONT } = require("../../scripts/bundle.js");

const root = path.join(__dirname, "..", "..");
const skip = fs.existsSync(path.join(root, "dist", "versions.json")) ? false : "dist/ is missing: run `npm run bundle`";
const css = () => fs.readFileSync(path.join(root, "dist", require("../../scripts/bundle-names.js").readBundles().primary.css), "utf8");
// cssnano writes ::before as :before, so both spellings count
const ruleFor = name => new RegExp("\\.bi-" + name + ":{1,2}before\\{content:\"\\\\[0-9a-f]{4}\"\\}").exec(css());

test("every Bootstrap Icon the app draws has a rule in the built CSS", { skip }, () => {
  const names = [...usedIconNames()];
  assert.ok(names.length >= 20, "the scan found only " + names.length + " icons");
  const missing = names.filter(name => !ruleFor(name));
  assert.deepStrictEqual(missing, [], "the app uses these icons, but the built CSS doesn't define them: " + missing.join(", "));
});

test("the built CSS holds the icons the app uses, and no others", { skip }, () => {
  const defined = [...css().matchAll(/\.bi-([a-z0-9-]+):{1,2}before\{/g)].map(m => m[1]).sort();
  assert.deepStrictEqual(defined, [...usedIconNames()].sort());
});

test("the run-time icon names are in the scan", () => {
  for (const name of RUNTIME_ICONS) assert.ok(usedIconNames().has(name), name + " is in RUNTIME_ICONS but not in the icon list");
});

test("no source file builds an icon name at run time outside RUNTIME_ICONS", { skip }, () => {
  // A name made from a string ("bi-" + name, `bi-${name}`) is invisible to the scan. Such a file must
  // list the names it can produce in RUNTIME_ICONS (scripts/bundle.js), and then this test has to be
  // changed on purpose. The [class*="bi-"] selector in src/ui.js is not a name, and isn't flagged.
  const built = /bi-\$\{|\bbi-['"`]\s*\+|\+\s*['"`]bi-/;
  const dirs = ["index.html", "src", "components"];
  const files = [];
  const walk = rel => {
    const full = path.join(root, rel);
    if (fs.statSync(full).isFile()) return files.push(rel);
    for (const entry of fs.readdirSync(full, { withFileTypes: true })) walk(rel + "/" + entry.name);
  };
  dirs.forEach(walk);
  const hits = files.filter(file => built.test(fs.readFileSync(path.join(root, file), "utf8")));
  assert.deepStrictEqual(hits, [], "these files build a bi-* icon name at run time: " + hits.join(", "));
});

test("the icon font is the subset woff2, and the full woff is not shipped (#353)", { skip }, () => {
  const font = path.join(root, "fonts", "bootstrap-icons.woff2");
  assert.ok(fs.existsSync(font), "fonts/bootstrap-icons.woff2 is missing");
  assert.strictEqual(fs.readFileSync(font).subarray(0, 4).toString("latin1"), "wOF2");
  assert.ok(fs.statSync(font).size < 0.1 * fs.statSync(ICON_FONT).size, "the font is not subset: it is nearly as large as the full one");
  assert.ok(!fs.existsSync(path.join(root, "fonts", "bootstrap-icons.woff")), "fonts/bootstrap-icons.woff should not be shipped");
});

test("the font is named by its plain path, with no query and no woff fallback (#353)", { skip }, () => {
  // The stylesheet is in dist/, so the URL is relative to it; quotes are optional once minified
  const face = css().match(/@font-face\{[^}]*\}/)[0].replace(/"/g, "");
  assert.strictEqual(face, "@font-face{font-display:block;font-family:bootstrap-icons;src:url(../fonts/bootstrap-icons.woff2) format(woff2)}");
  assert.ok(fs.existsSync(path.join(root, "dist", "../fonts/bootstrap-icons.woff2")));
});
