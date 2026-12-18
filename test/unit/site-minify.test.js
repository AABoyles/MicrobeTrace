// @ts-check
// The app's own scripts and stylesheet are minified as they are published (#421), one file at a
// time: the module structure, the import paths and the text in templates stay as they were.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { minifyFile, MINIFIED } = require("../../scripts/build-site.js");

const root = path.join(__dirname, "..", "..");

test("the app's scripts and stylesheet are minified, and the built libraries and the service worker are not", () => {
  for (const file of ["src/index.js", "src/formats/fasta.js", "src/css/components/legends.css", "components/files.js", "workers/cells.js"]) {
    assert.ok(MINIFIED.test(file), file);
  }
  for (const file of ["sw.js", "dist/bundle.primary.js", "vendor/tn93.mjs", "index.html", "components/files.html", "src/README.md"]) {
    assert.ok(!MINIFIED.test(file), file);
  }
});

test("a minified module keeps its imports, exports, names and template text, and loses its comments", () => {
  const source = [
    "// @ts-check",
    "// Why this module exists (#1)",
    "import { html } from './trusted.js';",
    "/** @param {string} name */",
    "export function greeting(name) {",
    "  // a comment inside",
    "  const greetingText = 'Hello, ' + name;",
    "  return html`<p class=\"a  b\">  ${greetingText}  </p>`;",
    "}",
    ""
  ].join("\n");
  const out = minifyFile(source, "src/example.js");
  assert.ok(out.length < source.length * 0.7, out);
  assert.doesNotMatch(out, /@ts-check|Why this module|a comment inside|@param/);
  assert.match(out, /import\s*\{\s*html\s*\}\s*from\s*"\.\/trusted\.js"/);
  assert.match(out, /export function greeting\(name\)/);
  assert.match(out, /greetingText/);
  // (Whitespace inside a template is the template's)
  assert.match(out, /html`<p class="a {2}b"> {2}\$\{greetingText\} {2}<\/p>`/);
});

test("the app's own modules all minify, and keep their exports", async () => {
  const files = ["src", "components", "workers"].flatMap(dir => fs.readdirSync(path.join(root, dir), { recursive: true })
    .map(name => dir + "/" + String(name).split(path.sep).join("/")))
    .filter(file => MINIFIED.test(file) && file.endsWith(".js"));
  assert.ok(files.length > 100, String(files.length));
  const esbuild = require("esbuild");
  for (const file of files) {
    const source = fs.readFileSync(path.join(root, file), "utf8");
    const exportsOf = code => {
      const meta = esbuild.buildSync({ stdin: { contents: code, loader: "js", sourcefile: file }, write: false, metafile: true, bundle: false, format: "esm", outdir: "x" }).metafile;
      return Object.values(meta.outputs)[0].exports.sort();
    };
    assert.deepStrictEqual(exportsOf(minifyFile(source, file)), exportsOf(source), file);
  }
});

test("the stylesheet loses its comments and keeps its rules", () => {
  const css = "/* The page */\n:root {\n  --mt-page: #f8f9fa;\n}\n@container view (max-width: 30rem) {\n  .view-controls { flex-wrap: wrap; }\n}\n";
  const out = minifyFile(css, "src/css/objects.css");
  assert.doesNotMatch(out, /The page/);
  assert.match(out, /--mt-page:\s*#f8f9fa/);
  assert.match(out, /@container view \(max-width:\s*30rem\)/);
  // The published copy of a stylesheet is smaller, once built
  const site = path.join(root, "_site", "src", "css", "components", "legends.css");
  if (fs.existsSync(site)) assert.ok(fs.statSync(site).size < fs.statSync(path.join(root, "src", "css", "components", "legends.css")).size);
});
