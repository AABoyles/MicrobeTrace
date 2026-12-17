// Unit tests for src/view-names.js: which names are views, and which are renamed views (#597).
// A session can name anything as a view, so only the listed names may be fetched or imported.
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VIEW_ALIASES, VIEW_NAMES, viewNameOf, isViewName } from '../../src/view-names.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('the view names are the components that have both a page and a module', () => {
  const components = fs.readdirSync(path.join(root, 'components'));
  const onDisk = components.filter(f => f.endsWith('.js') && components.includes(f.slice(0, -3) + '.html')).map(f => f.slice(0, -3)).sort();
  assert.deepStrictEqual([...VIEW_NAMES].sort(), onDisk);
});

test('every renamed view points at a view', () => {
  for (const [old, now] of Object.entries(VIEW_ALIASES)) assert.ok(VIEW_NAMES.includes(now), old + ' -> ' + now);
});

test('a renamed view opens the view it was renamed to', () => {
  assert.strictEqual(viewNameOf('globe'), 'geo_map');
  assert.strictEqual(viewNameOf('histogram'), 'graph');
  assert.strictEqual(viewNameOf('crosstab'), 'aggregation');
  assert.strictEqual(viewNameOf('table'), 'table');
});

test('the names of views are views, renamed or not', () => {
  for (const name of [...VIEW_NAMES, ...Object.keys(VIEW_ALIASES)]) assert.ok(isViewName(name), name);
});

test('a path, a property name or anything else that is not a view is refused (#597)', () => {
  for (const name of ['../src/settings', '../components/files', 'settings', 'constructor', '__proto__', 'toString',
    'hasOwnProperty', 'valueOf', '', ' table', 'Table', 'table.js', undefined, null, 5, {}, ['table']]) {
    assert.strictEqual(isViewName(name), false, JSON.stringify(name) + ' should be refused');
  }
});

test('a property name that is an alias target by inheritance is not renamed (#597)', () => {
  assert.strictEqual(viewNameOf('constructor'), 'constructor');
  assert.strictEqual(viewNameOf('__proto__'), '__proto__');
  assert.strictEqual(isViewName('constructor'), false);
});
