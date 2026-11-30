// The bundle names (#355): a bundle's file name holds a hash of its content, so the same
// bytes always get the same name and changed bytes get a new one; writing the bundles leaves
// no stale file behind; and dist/bundles.json lists exactly the files there are. The
// built-output checks need dist/ (`npm run bundle`).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { HASHED, PLAIN, digest, hashedName, writeBundles, readBundles, hashedPath, withBundleNames } = require("../../scripts/bundle-names.js");

const root = path.join(__dirname, "..", "..");
const skip = fs.existsSync(path.join(root, "dist", "bundles.json")) ? false : "dist/ is missing: run `npm run bundle`";

const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), "mt-bundles-"));
const sample = (primary = "console.log(1)") => ({
  primary: { js: Buffer.from(primary), css: Buffer.from("body{}") },
  xlsx: { js: Buffer.from("xlsx") }
});

test("a name is the same for the same bytes, and a new one when they change", () => {
  const bytes = Buffer.from("var a = 1;");
  assert.strictEqual(hashedName("primary", "js", bytes), hashedName("primary", "js", Buffer.from("var a = 1;")));
  assert.notStrictEqual(hashedName("primary", "js", bytes), hashedName("primary", "js", Buffer.from("var a = 2;")));
  assert.match(hashedName("primary", "js", bytes), /^bundle\.primary\.[0-9a-f]{10}\.js$/);
  assert.strictEqual(digest(bytes), require("crypto").createHash("sha256").update(bytes).digest("hex").slice(0, 10));
  // The same bytes under another name or extension are another file, not the same one
  assert.notStrictEqual(hashedName("primary", "js", bytes), hashedName("primary", "css", bytes));
});

test("the hashed pattern matches only hashed bundle paths", () => {
  assert.match("dist/bundle.primary.0123456789.js", HASHED);
  assert.match("dist/bundle.table.abcdef0123.css", HASHED);
  for (const plain of ["dist/bundle.primary.js", "dist/bundle.primary.css", "dist/bundle.primary.012345678.js",
    "dist/bundle.primary.0123456789.map", "dist/bundles.json", "dist/x/bundle.primary.0123456789.js", "dist/bundle.primary.ABCDEF0123.js"]) {
    assert.doesNotMatch(plain, HASHED, plain);
  }
  assert.match("dist/bundle.primary.js", PLAIN);
  assert.doesNotMatch("dist/bundle.primary.0123456789.js", PLAIN);
});

test("writing bundles names each by its content, and writes a manifest of exactly those files", () => {
  const dir = scratch();
  const manifest = writeBundles(dir, sample());
  assert.strictEqual(manifest.primary.js, hashedName("primary", "js", Buffer.from("console.log(1)")));
  assert.strictEqual(manifest.primary.css, hashedName("primary", "css", Buffer.from("body{}")));
  assert.strictEqual(manifest.xlsx.js, hashedName("xlsx", "js", Buffer.from("xlsx")));
  assert.deepStrictEqual(readBundles(dir), manifest);
  assert.strictEqual(fs.readFileSync(path.join(dir, manifest.primary.js), "utf8"), "console.log(1)");
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), [...Object.values(manifest).flatMap(parts => Object.values(parts)), "bundles.json"].sort());
});

test("writing the same bundles again changes nothing, and changed bytes make a new name", () => {
  const dir = scratch();
  const first = writeBundles(dir, sample());
  const files = fs.readdirSync(dir).sort();
  assert.deepStrictEqual(writeBundles(dir, sample()), first);
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), files);

  const second = writeBundles(dir, sample("console.log(2)"));
  assert.notStrictEqual(second.primary.js, first.primary.js);
  assert.strictEqual(second.primary.css, first.primary.css, "an unchanged bundle keeps its name");
  assert.strictEqual(second.xlsx.js, first.xlsx.js);
  assert.strictEqual(fs.readFileSync(path.join(dir, second.primary.js), "utf8"), "console.log(2)");
});

test("no stale file is left behind: old hashes, and bundles that are no longer built", () => {
  const dir = scratch();
  const first = writeBundles(dir, sample());
  // A bundle from an earlier build with another name, and a file that is not a bundle
  fs.writeFileSync(path.join(dir, "bundle.geo.0123456789.js"), "old geo");
  fs.writeFileSync(path.join(dir, "bundle.old.js"), "unhashed and gone");
  fs.writeFileSync(path.join(dir, "versions.json"), "{}");
  writeBundles(dir, sample("console.log(3)"));
  const left = fs.readdirSync(dir).sort();
  assert.ok(!left.includes(first.primary.js), "the old hash of the page's bundle is still there");
  assert.ok(!left.includes("bundle.geo.0123456789.js"));
  assert.ok(!left.includes("bundle.old.js"));
  assert.ok(left.includes("versions.json"), "writeBundles removed a file it does not write");
  // What is left is exactly the manifest's files and the manifest
  const manifest = readBundles(dir);
  const expected = [...Object.values(manifest).flatMap(parts => Object.values(parts)), "bundles.json", "versions.json"].sort();
  assert.deepStrictEqual(left, expected);
});

test("a published or served page names the hashed bundles for every plain name in index.html (#355)", () => {
  const manifest = writeBundles(scratch(), sample());
  const html = '<link rel="stylesheet" href="dist/bundle.primary.css"><link rel="preload" as="script" href="dist/bundle.primary.js">' +
    '<script src="dist/bundle.primary.js"></script><a href="dist/bundles.json">x</a>';
  const out = withBundleNames(html, manifest);
  assert.ok(out.includes('href="dist/' + manifest.primary.css + '"'));
  assert.strictEqual(out.split('dist/' + manifest.primary.js).length - 1, 2);
  assert.ok(out.includes('href="dist/bundles.json"'), "the manifest is not a bundle");
  assert.doesNotMatch(out, /dist\/bundle\.primary\.(js|css)/, "a plain name is left");
});

test("hashedPath maps a plain bundle path to its file and leaves every other path alone", () => {
  const manifest = writeBundles(scratch(), sample());
  assert.strictEqual(hashedPath(manifest, "dist/bundle.primary.js"), "dist/" + manifest.primary.js);
  assert.strictEqual(hashedPath(manifest, "dist/bundle.primary.css"), "dist/" + manifest.primary.css);
  assert.strictEqual(hashedPath(manifest, "src/common.js"), "src/common.js");
  assert.strictEqual(hashedPath(manifest, "dist/bundles.json"), "dist/bundles.json");
  assert.throws(() => hashedPath(manifest, "dist/bundle.nope.js"), /not in dist\/bundles.json/);
});

test("the built dist/ names each bundle by its content, and holds nothing else of its own (#355)", { skip }, () => {
  const dist = path.join(root, "dist");
  const manifest = readBundles(dist);
  const listed = Object.values(manifest).flatMap(parts => Object.values(parts));
  assert.ok(listed.length >= 9, "the manifest lists too few bundles");
  for (const [name, parts] of Object.entries(manifest)) {
    for (const [ext, file] of Object.entries(parts)) {
      assert.match(file, new RegExp("^bundle\\." + name + "\\.[0-9a-f]{10}\\." + ext + "$"));
      const bytes = fs.readFileSync(path.join(dist, file));
      assert.strictEqual(file, hashedName(name, ext, bytes), file + " is not named by its content");
    }
  }
  const generated = fs.readdirSync(dist).filter(file => /^bundle\./.test(file)).sort();
  assert.deepStrictEqual(generated, [...listed].sort(), "dist/ has a bundle the manifest does not list");
  // index.html's plain names are not files in dist/: the page is served with the hashed ones
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  for (const [, name, ext] of html.matchAll(/dist\/bundle\.([a-z]+)\.(js|css)/g)) {
    assert.ok(manifest[name] && manifest[name][ext], "index.html names dist/bundle." + name + "." + ext + ", which is not built");
  }
});
