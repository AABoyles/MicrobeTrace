#!/usr/bin/env node
// @ts-check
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
const { usedIconNames, RUNTIME_ICONS } = require('./icon-names');
const { packageDir, packagesIn, noticeBlock } = require('./legal-notices');
const { cosmosPatch } = require('./patch-cosmos');
const { tidyTreePatch } = require('./patch-tidytree');

process.chdir(path.join(__dirname, '..'));

// Each bundle is built from an entry module in scripts/entries/ (#342), which
// imports the libraries and assigns the globals the app uses. esbuild bundles and
// minifies it, so code the app never reaches is dropped.
//
// primary is loaded with the page and holds what the shell and the Files view need
// at once: change it with index.html, components/files.html or src/index.js. Every
// other bundle is lazy (#324): MT.loadLibrary (src/export.js) fetches it the first
// time a feature needs it, and src/views.js lists the ones each view needs before it
// opens. To add a library, put it in the bundle that loads when it is first used, or
// add a bundle (an entry module, a line here and one in LIBRARY_GLOBALS in
// src/export.js). Only primary has a stylesheet.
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
      'tmp:bootstrap-icons.css'
    ]
  },
  // spreadsheets and zip files
  { name: 'xlsx', lazy: true, styles: [] },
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
  '@cosmos.gl/graph', 'alignment-viewer', 'bioseq', 'bootstrap', 'bootstrap-icons', 'bx-distance-models',
  // All of d3 is in the tree bundle (TidyTree imports it); the other bundles import d3's
  // packages one by one (#354)
  'd3', 'd3-array', 'd3-axis', 'd3-color', 'd3-drag', 'd3-force', 'd3-format', 'd3-geo', 'd3-interpolate',
  'd3-polygon', 'd3-quadtree', 'd3-scale', 'd3-scale-chromatic', 'd3-selection', 'd3-shape', 'd3-time',
  'd3-time-format', 'd3-timer', 'd3-transition', 'd3-zoom',
  'd3-sankey', 'd3-symbol-extra', 'golden-layout',
  'papaparse', 'patristic', 'tidytree', '@e965/xlsx'
];

// Joins stylesheets with a newline after each, like `cat` plus `printf`. Joined as
// bytes, as cat did, so an input that isn't valid UTF-8 is copied unchanged.
function concat(files, tmp, separator) {
  return Buffer.concat(files.flatMap(f => {
    const file = f.startsWith('tmp:') ? path.join(tmp, f.slice(4)) : f;
    return [fs.readFileSync(file), Buffer.from(separator)];
  }));
}

// What bundle.js writes into vendor/ and fonts/. Those directories are not committed and nothing
// else writes there, but a file an earlier build made and this one doesn't (a library dropped or
// renamed, the old woff, #353) would stay and be served and precached, as build-sw.js and
// build-site.js take every file in them (#610). So the build removes them: only files of the kinds
// it writes (GENERATED_KINDS), never a directory or a file of another kind someone put there.
const GENERATED_FILES = {
  vendor: ['bioseq.mjs', 'patristic.mjs', 'papaparse.mjs', 'bx_distance_models.mjs', 'bx_distance_models_bg.wasm', 'cosmos.min.js'],
  fonts: ['bootstrap-icons.woff2']
};
const GENERATED_KINDS = {
  vendor: /\.(?:mjs|js|wasm)$/,
  fonts: /\.(?:woff2?|ttf|otf|eot)$/
};

// Removes the files of `dir` that match `kind` and are not in `keep`; returns their names
function removeStale(dir, keep, kind) {
  if (!fs.existsSync(dir)) return [];
  const stale = fs.readdirSync(dir, { withFileTypes: true })
    .filter(entry => entry.isFile() && kind.test(entry.name) && !keep.includes(entry.name))
    .map(entry => entry.name);
  for (const name of stale) fs.rmSync(path.join(dir, name));
  return stale;
}

// Copies an ES module library into vendor/ without its source map comment, as the map
// is not copied with it (a browser would look for it and report a 404)
// The package's copyright notice goes at the end (#439)
function copyModule(from, to) {
  const dir = packageDir(from);
  fs.writeFileSync(to, fs.readFileSync(from, 'utf8').replace(/^\/\/# sourceMappingURL=.*$/m, '').trimEnd() + '\n' + noticeBlock([dir]));
}

// Builds with esbuild and returns the file's bytes with the copyright notices of the packages inside it
// (#439). esbuild's legalComments keep only `/*!` comments, which D3 and others don't have.
async function buildWithNotices(options, outfile) {
  const result = await esbuild.build(Object.assign({ metafile: true, write: false, outfile }, options));
  return Buffer.concat([Buffer.from(result.outputFiles[0].contents), Buffer.from(noticeBlock(packagesIn(result.metafile)))]);
}

// bx-distance-models, the WebAssembly distance engine (#335). Its npm package is
// wasm-pack's `--target web` build, an ES module the compute-links worker imports as it is.
// Its default export, init, takes `{ module_or_path }`: the .wasm's URL in a browser (by
// default the .wasm next to the module) and its bytes in Node.
function copyBx() {
  const pkg = 'node_modules/bx-distance-models/pkg/';
  copyModule(pkg + 'bx_distance_models.js', 'vendor/bx_distance_models.mjs');
  fs.copyFileSync(pkg + 'bx_distance_models_bg.wasm', 'vendor/bx_distance_models_bg.wasm');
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
// (the scan itself is in scripts/icon-names.js, so the inputs hash can use it, #420)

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
  // and bx-distance-models is copied by copyBx() below.
  copyModule('node_modules/bioseq/dist/index.js', 'vendor/bioseq.mjs');
  copyModule('node_modules/patristic/dist/patristic.mjs', 'vendor/patristic.mjs');
  fs.writeFileSync('vendor/papaparse.mjs', await buildWithNotices({
    stdin: { contents: "import Papa from 'papaparse'; export default Papa;", resolveDir: process.cwd() },
    bundle: true, minify: true, format: 'esm', target: 'es2020', legalComments: 'eof',
    logLevel: 'warning'
  }, 'vendor/papaparse.mjs'));
  copyBx();
  // cosmos.gl (3.6 shifts its many-body grid every tick itself). It is patched to
  // start watching its canvas's size outside a ResizeObserver callback (#431)
  fs.writeFileSync('vendor/cosmos.min.js', await buildWithNotices({
    entryPoints: ['node_modules/@cosmos.gl/graph/dist/index.js'],
    plugins: [cosmosPatch.plugin],
    bundle: true, minify: true, format: 'iife', globalName: 'Cosmos', target: 'es2020', legalComments: 'eof',
    logLevel: 'warning'
  }, 'vendor/cosmos.min.js'));
  await writeIconFont(icons.glyphs);
  // An earlier build's files that this one no longer makes (#610), such as the woff (#353)
  for (const dir of Object.keys(GENERATED_FILES)) {
    for (const name of removeStale(dir, GENERATED_FILES[dir], GENERATED_KINDS[dir])) console.log(`Removed ${dir}/${name}, which the build no longer makes`);
  }

  console.log('Building Javascript Bundles...');

  // golden-layout 2 and tidytree ship only ES modules or TypeScript, which is why
  // the libraries are bundled from their modules and not from prebuilt files (#342).
  // The libraries' licence comments are kept, gathered at the end of each bundle, as
  // the joined prebuilt files kept them before (#342)
  for (const b of bundles) {
    const js = await buildWithNotices({
      entryPoints: [`scripts/entries/${b.name}.js`],
      // TidyTree's ruler is given CSS lengths where WebKit refuses its attributes (#177)
      plugins: [tidyTreePatch.plugin],
      bundle: true, minify: true, format: 'iife', target: 'es2020', legalComments: 'eof',
      logLevel: 'warning'
    }, path.join('dist', `bundle.${b.name}.js`));
    built[b.name] = Object.assign(built[b.name] || {}, { js });
  }

  // A patch whose file a dependency has moved would otherwise go unapplied without a word (#610)
  cosmosPatch.assertApplied();
  tidyTreePatch.assertApplied();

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

// Required (not run) by test/unit/icons.test.js, which checks the icon list against the built CSS (#353),
// and by test/unit/bundle-clean.test.js (#610)
module.exports = { usedIconNames, iconStylesheet, RUNTIME_ICONS, ICON_CSS, ICON_FONT, GENERATED_FILES, GENERATED_KINDS, removeStale };

if (require.main === module) main().catch(error => { console.error(error); process.exit(1); });
