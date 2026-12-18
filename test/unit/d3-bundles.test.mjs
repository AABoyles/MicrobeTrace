// Unit tests for the d3 bundles (#354): the primary bundle imports d3 one package at a time,
// and the map's d3-geo and the bubbles' d3-force are lazy bundles. Every d3.NAME the app calls
// must be on d3 by the time it runs, and a lazy function may be called only by the view (or the
// module) that loads its bundle, or it would be undefined on a page that has not loaded it.
// Reads the entry modules as text, since the primary one imports the page's own libraries.
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as chromatic from 'd3-scale-chromatic';
import * as symbolExtra from 'd3-symbol-extra';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const IDENTIFIER = /[A-Za-z_]\w*/g;

// The names a bundle's entry puts on d3: the identifiers in its object literal (the one given to
// Object.assign with d3's own names, or the marker's), less the spread of the color schemes
const literalNames = (text, start, end) => {
  const from = text.indexOf(start) + start.length;
  const body = text.slice(from, text.indexOf(end, from));
  return new Set(body.replace(/\.\.\.\w+/g, '').match(IDENTIFIER));
};
const primary = read('scripts/entries/primary.js');
const geo = read('scripts/entries/geo.js');
const force = read('scripts/entries/force.js');
const primaryNames = new Set([
  ...literalNames(primary, 'globalThis.d3 = Object.assign({', '}, symbolExtra)'),
  ...Object.keys(chromatic), ...Object.keys(symbolExtra)
]);
const geoNames = literalNames(geo, 'globalThis.d3Geo = {', '};');
const forceNames = literalNames(force, 'globalThis.d3Force = {', '};');

// Every module the app runs, with the d3.NAME each calls. Bracket lookups (d3[name]) are by name at
// run time, and are checked by hand (src/webmcp/style/, components/network.js).
const appFiles = ['src', 'components', 'workers'].flatMap(function walk(dir) {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true })
    .flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : /\.m?js$/.test(e.name) ? [path.join(dir, e.name)] : []);
});
const calls = new Map(appFiles.map(file => [file, new Set(Array.from(read(file).matchAll(/\bd3\.([A-Za-z_]\w*)/g), m => m[1]))]));

test('every d3 function the app calls is on d3 in the primary bundle or a lazy one', () => {
  const missing = [];
  for (const [file, names] of calls) {
    for (const name of names) if (!primaryNames.has(name) && !geoNames.has(name) && !forceNames.has(name)) missing.push(file + ': d3.' + name);
  }
  assert.deepStrictEqual(missing, []);
});

test('d3-geo is used only by the map view, its helpers, its layers and the module that rewinds its data', () => {
  for (const [file, names] of calls) {
    const uses = [...names].filter(name => geoNames.has(name) && !primaryNames.has(name));
    // (The map view's own modules are in components/geo_map/, #614, #667)
    if (uses.length) assert.ok(file.startsWith('components/geo_map/') || ['components/geo_map.js', 'src/map-layers.js', 'src/geo.js'].includes(file), file + ' calls ' + uses.join(', '));
  }
});

test('d3-force is used only by the bubbles view', () => {
  for (const [file, names] of calls) {
    const uses = [...names].filter(name => forceNames.has(name));
    if (uses.length) assert.strictEqual(file, 'components/bubbles.js', file + ' calls ' + uses.join(', '));
  }
});

test('the views that use a lazy d3 bundle declare it, so MT.loadLibrary fetches it before mount', () => {
  assert.match(read('components/geo_map.js'), /^export const libraries = \['geo'\];$/m);
  assert.match(read('components/bubbles.js'), /^export const libraries = \['force'\];$/m);
});

test('the lazy d3 bundles are registered with their global markers', () => {
  const exportSource = read('src/export.js');
  assert.match(exportSource, /geo: 'd3Geo'/);
  assert.match(exportSource, /force: 'd3Force'/);
  const bundleSource = read('scripts/bundle.js');
  assert.match(bundleSource, /name: 'geo', lazy: true/);
  assert.match(bundleSource, /name: 'force', lazy: true/);
});

test('the packages nothing calls (d3-delaunay, d3-hierarchy, ...) are not imported', () => {
  for (const file of [primary, geo, force]) {
    assert.doesNotMatch(file, /from 'd3-(delaunay|hierarchy|contour|chord|brush|random|dsv|fetch)'/);
  }
  assert.doesNotMatch(primary, /from 'd3'/);
});
