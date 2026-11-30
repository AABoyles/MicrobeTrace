#!/usr/bin/env node
// Builds dist/, fonts/ and the generated files in vendor/ from node_modules (run
// `npm ci` first). The output is not committed (#325): CI, the Docker build and
// the Pages deploy run this, and `npm start` runs it when dist/ is missing or its
// recorded inputsHash is out of date (scripts/ensure-built.js, #345). Run it (npm run bundle)
// after changing a dependency or this file. Bundles are reproducible (#200).
//
// Plain Node with no shelling out, so it builds the same on Windows (#328).

const fs = require('fs');
const os = require('os');
const path = require('path');
const esbuild = require('esbuild');
const subsetFont = require('subset-font');
const minifyCss = require('./minify-css');
const writeVersions = require('./write-versions');
const { inputsHash } = require('./inputs-hash');
const { writeBundles } = require('./bundle-names');

process.chdir(path.join(__dirname, '..'));

// Each bundle is built from an entry module in scripts/entries/ (#342), which
// imports the libraries and assigns the globals the app uses. esbuild bundles and
// minifies it, so code the app never reaches is dropped.
//
// primary is loaded with the page and holds what the shell and the Files view need
// at once: change it with index.html, components/files.html or src/index.js. Every
// other bundle is lazy (#324): MT.loadLibrary (src/export.js) fetches it, and its
// stylesheet, the first time a feature needs it, and src/views.js lists the ones
// each view needs before it opens. To add a library, put it in the bundle that
// loads when it is first used, or add a bundle (an entry module and a line here;
// the lazy ones with styles are also named in LIBRARY_STYLES in src/export.js).
//
// Stylesheets are joined and minified separately. Entries starting with 'tmp:' are
// files built into the scratch directory (see build() below); the rest are paths
// under the repo.
const bundles = [
  {
    name: 'primary',
    styles: [
      'node_modules/bootstrap/dist/css/bootstrap.min.css',
      'node_modules/golden-layout/dist/css/goldenlayout-base.css',
      'tmp:goldenlayout-theme.css',
      'node_modules/tom-select/dist/css/tom-select.bootstrap5.min.css',
      'tmp:bootstrap-icons.css'
    ]
  },
  // spreadsheets and zip files
  { name: 'xlsx', lazy: true, styles: [] },
  // Tabulator, for the table views and the recall dialog
  {
    name: 'table',
    lazy: true,
    styles: [
      'node_modules/tabulator-tables/dist/css/tabulator.min.css',
      'node_modules/tabulator-tables/dist/css/tabulator_bootstrap5.min.css'
    ]
  },
  { name: 'sankey', lazy: true, styles: [] },
  { name: 'tree', lazy: true, styles: [] },
  { name: 'alignment', lazy: true, styles: [] },
  // d3-geo, for the map view (and the rewinding of its map data) (#354)
  { name: 'geo', lazy: true, styles: [] },
  // d3-force, for the bubbles view (#354)
  { name: 'force', lazy: true, styles: [] }
];

// Every package whose code ends up in dist/ or vendor/
const versionedPackages = [
  '@cosmos.gl/graph', 'alignment-viewer', 'bioseq', 'bootstrap', 'bootstrap-icons',
  // All of d3 is in the tree bundle (TidyTree imports it); the other bundles import d3's
  // packages one by one (#354)
  'd3', 'd3-array', 'd3-axis', 'd3-color', 'd3-drag', 'd3-force', 'd3-format', 'd3-geo', 'd3-interpolate',
  'd3-polygon', 'd3-quadtree', 'd3-scale', 'd3-scale-chromatic', 'd3-selection', 'd3-shape', 'd3-time',
  'd3-time-format', 'd3-timer', 'd3-transition', 'd3-zoom',
  'd3-sankey', 'd3-symbol-extra', 'golden-layout', 'html5sortable', 'jszip',
  'papaparse', 'patristic', 'tabulator-tables', 'tidytree', 'tom-select', 'xlsx'
];

// Joins stylesheets with a newline after each, like `cat` plus `printf`. Joined as
// bytes, as cat did, so an input that isn't valid UTF-8 is copied unchanged.
function concat(files, tmp, separator) {
  return Buffer.concat(files.flatMap(f => {
    const file = f.startsWith('tmp:') ? path.join(tmp, f.slice(4)) : f;
    return [fs.readFileSync(file), Buffer.from(separator)];
  }));
}

// Copies an ES module library into vendor/ without its source map comment, as the map
// is not copied with it (a browser would look for it and report a 404)
function copyModule(from, to) {
  fs.writeFileSync(to, fs.readFileSync(from, 'utf8').replace(/^\/\/# sourceMappingURL=.*$/m, '').trimEnd() + '\n');
}

// vendor/bx_distance_models.js is wasm-pack's `--target no-modules` build, which defines
// `let wasm_bindgen = ...` and cannot be imported. Rather than rebuild it as a module
// (that needs Rust and wasm-pack), the module is that same file with its exports added,
// so there is one build and the two cannot differ (#334). Initialise it with
// `await init({ module_or_path })`, where module_or_path is the .wasm's URL in a browser
// and its bytes in Node.
function moduleBx() {
  fs.writeFileSync('vendor/bx_distance_models.mjs',
    fs.readFileSync('vendor/bx_distance_models.js', 'utf8').trimEnd() +
    '\n\nexport default wasm_bindgen;\nexport const { SequenceSet, Links } = wasm_bindgen;\n');
}

// The Bootstrap Icons the app draws (#353). The shipped stylesheet (about 85 KB of its
// 337 KB of icon rules) and woff2 font (134 KB) hold ~2,000 icons, and the app draws about
// two dozen. So the stylesheet keeps only the icon rules for names the app uses, and the
// font is subset to their glyphs. A name is found by scanning the app's files for bi-* names
// (usedIconNames), plus RUNTIME_ICONS for the ones a scan cannot see. test/unit/icons.test.js
// checks the built CSS against the same list.
const ICON_ROOT = path.join(__dirname, '..');
const ICON_CSS = path.join(ICON_ROOT, 'node_modules/bootstrap-icons/font/bootstrap-icons.min.css');
const ICON_FONT = path.join(ICON_ROOT, 'node_modules/bootstrap-icons/font/fonts/bootstrap-icons.woff2');
const ICON_SOURCES = ['index.html', 'src', 'components'];
// Icons that no scan of the markup finds. main.css draws the section arrow by its code point
// (content: "\F282", which is bi-chevron-down), not by class name. geo_map.js swaps the
// play and pause classes of one button when it runs, so a helper could name either one; the
// scan finds both literals today, and they are listed so the font keeps them if that changes.
const RUNTIME_ICONS = ['chevron-down', 'play-fill', 'pause-fill'];

// Every file under a directory (or the file itself), relative to the repo root
function listFiles(rel) {
  const full = path.join(ICON_ROOT, rel);
  if (fs.statSync(full).isFile()) return [rel];
  return fs.readdirSync(full, { withFileTypes: true }).flatMap(entry => listFiles(rel + '/' + entry.name));
}

// The names of the icons the app uses: each bi-* name in ICON_SOURCES, and RUNTIME_ICONS.
// The lookbehind stops a match inside a longer word, and "bi-" alone (as in the
// [class*="bi-"] selector in src/ui.js) names nothing.
function usedIconNames() {
  const names = new Set(RUNTIME_ICONS);
  for (const source of ICON_SOURCES) {
    for (const file of listFiles(source)) {
      const text = fs.readFileSync(path.join(ICON_ROOT, file), 'utf8');
      for (const m of text.matchAll(/(?<![\w-])bi-([a-z0-9]+(?:-[a-z0-9]+)*)/g)) names.add(m[1]);
    }
  }
  return names;
}

// The icon stylesheet with only the rules for `names`, and the glyphs those icons draw. Every
// other rule (the comment, @font-face and the base .bi rule) is kept. The font URL drops its
// ?hash query and the woff fallback: the service worker precaches fonts/bootstrap-icons.woff2
// by its plain path, so a request with a query would miss it, and nothing else reads the woff.
function iconStylesheet(names) {
  const css = fs.readFileSync(ICON_CSS, 'utf8').replace(
    /url\("fonts\/bootstrap-icons\.woff2\?[0-9a-f]+"\) format\("woff2"\),url\("fonts\/bootstrap-icons\.woff\?[0-9a-f]+"\) format\("woff"\)/,
    'url("../fonts/bootstrap-icons.woff2") format("woff2")');
  if (css.includes('woff?')) throw new Error('bootstrap-icons.min.css names its fonts differently than bundle.js expects');
  // The rules are split out so that a rule this script doesn't recognise fails the build,
  // rather than being dropped or kept by mistake
  const rules = css.match(/[^{}]*\{[^{}]*\}/g);
  if (rules.join('') !== css) throw new Error('bootstrap-icons.min.css has text bundle.js does not parse');
  const kept = [], codepoints = new Map();
  for (const rule of rules) {
    const m = /^\.bi-([a-z0-9-]+)::before\{content:"\\([0-9a-f]{4})"\}$/.exec(rule);
    if (!m) {
      if (/\.bi-[a-z0-9-]+::before\{/.test(rule)) throw new Error('bootstrap-icons.min.css has an icon rule bundle.js does not parse: ' + rule);
      kept.push(rule);
      continue;
    }
    codepoints.set(m[1], m[2]);
    if (names.has(m[1])) kept.push(rule);
  }
  for (const name of names) {
    // A name the font doesn't have draws nothing; the unit test fails the build on it, so this is only a note
    if (!codepoints.has(name)) console.warn(`bootstrap-icons has no icon named "${name}"`);
  }
  const glyphs = [...names].filter(name => codepoints.has(name))
    .map(name => String.fromCodePoint(parseInt(codepoints.get(name), 16))).join('');
  return { css: kept.join(''), glyphs };
}

// Writes fonts/bootstrap-icons.woff2 with only the glyphs in `glyphs`. subset-font uses
// harfbuzz compiled to WebAssembly, so it needs no native build (#353).
async function writeIconFont(glyphs) {
  const font = await subsetFont(fs.readFileSync(ICON_FONT), glyphs, { targetFormat: 'woff2' });
  fs.writeFileSync(path.join(ICON_ROOT, 'fonts', 'bootstrap-icons.woff2'), font);
}

async function build(tmp) {
  // golden-layout's theme refers to its icons by relative path; inline them
  await esbuild.build({
    entryPoints: ['node_modules/golden-layout/dist/css/themes/goldenlayout-light-theme.css'],
    bundle: true, loader: { '.png': 'dataurl' }, logLevel: 'warning',
    outfile: path.join(tmp, 'goldenlayout-theme.css')
  });

  // Bootstrap Icons' stylesheet finds its fonts beside it; the bundle's are in fonts/ (#353)
  const icons = iconStylesheet(usedIconNames());
  fs.writeFileSync(path.join(tmp, 'bootstrap-icons.css'), icons.css);

  // What each bundle is, by name and extension; writeBundles names the files by their content (#355)
  const built = {};

  console.log('Assembling Stylesheets...');
  for (const b of bundles) {
    if (b.styles.length) fs.writeFileSync(path.join(tmp, b.name + '.css'), concat(b.styles, tmp, '\n'));
  }

  console.log('Minifying Stylesheets...');
  for (const b of bundles) {
    if (!b.styles.length) continue;
    const minified = path.join(tmp, 'min-' + b.name + '.css');
    await minifyCss(path.join(tmp, b.name + '.css'), minified);
    built[b.name] = { css: fs.readFileSync(minified) };
  }

  console.log('Copying Unbundlable Dependencies...');
  fs.mkdirSync('vendor', { recursive: true });
  fs.mkdirSync('fonts', { recursive: true });
  // The libraries the workers import (#334). Workers are module workers, so each is an ES
  // module: bioseq and patristic ship one, papaparse is UMD only and is wrapped by esbuild,
  // and bx-distance-models is wrapped by moduleBx() below.
  copyModule('node_modules/bioseq/dist/index.js', 'vendor/bioseq.mjs');
  copyModule('node_modules/patristic/dist/patristic.mjs', 'vendor/patristic.mjs');
  await esbuild.build({
    stdin: { contents: "import Papa from 'papaparse'; export default Papa;", resolveDir: process.cwd() },
    bundle: true, minify: true, format: 'esm', target: 'es2020', legalComments: 'eof',
    logLevel: 'warning', outfile: 'vendor/papaparse.mjs'
  });
  moduleBx();
  // cosmos.gl (3.6 shifts its many-body grid every tick itself, so it needs no patch)
  await esbuild.build({
    entryPoints: ['node_modules/@cosmos.gl/graph/dist/index.js'],
    bundle: true, minify: true, format: 'iife', globalName: 'Cosmos', target: 'es2020',
    logLevel: 'warning', outfile: 'vendor/cosmos.min.js'
  });
  // The woff is no longer shipped (#353), so an old copy left in fonts/ by an earlier build goes too
  fs.rmSync(path.join('fonts', 'bootstrap-icons.woff'), { force: true });
  await writeIconFont(icons.glyphs);

  console.log('Building Javascript Bundles...');

  // golden-layout 2 and tidytree ship only ES modules or TypeScript, which is why
  // the libraries are bundled from their modules and not from prebuilt files (#342).
  // The libraries' licence comments are kept, gathered at the end of each bundle, as
  // the joined prebuilt files kept them before (#342)
  for (const b of bundles) {
    const result = await esbuild.build({
      entryPoints: [`scripts/entries/${b.name}.js`],
      bundle: true, minify: true, format: 'iife', target: 'es2020', legalComments: 'eof',
      logLevel: 'warning', write: false,
      outfile: path.join('dist', `bundle.${b.name}.js`)
    });
    built[b.name] = Object.assign(built[b.name] || {}, { js: Buffer.from(result.outputFiles[0].contents) });
  }

  // The files are named by a hash of their content, so a name never changes its bytes (#355)
  console.log('Writing Bundles...');
  writeBundles('dist', built);

  console.log('Recording Versions...');
  writeVersions(path.join('dist', 'versions.json'), versionedPackages, inputsHash());
}

async function main() {
  fs.mkdirSync('dist', { recursive: true });
  // Intermediate files go in a scratch directory, removed however the script exits
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-bundle-'));
  try {
    await build(tmp);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log('Done.');
}

// Required (not run) by test/unit/icons.test.js, which checks the icon list against the built CSS (#353)
module.exports = { usedIconNames, iconStylesheet, RUNTIME_ICONS, ICON_CSS, ICON_FONT };

if (require.main === module) main().catch(error => { console.error(error); process.exit(1); });
