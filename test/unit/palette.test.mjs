// Unit tests for palettes (#451): the file format in src/palette.js (building, reading and
// refusing a file, and applying it to a table by value name), and MT.savePalette / MT.loadPalette
// in src/colors.js, which apply a palette to the session's colour and shape tables. A hostile file
// (prototype keys, bad colors, unknown shapes) is refused whole, and nothing from it is applied.
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import * as d3Color from 'd3-color';
import * as d3Interpolate from 'd3-interpolate';
import * as d3Scale from 'd3-scale';
import { buildPalette, readPalette, applyValues, PALETTE_MAX_CHARS } from '../../src/palette.js';
import { createMT } from '../../src/common.js';

const SHAPES = ['symbolCircle', 'symbolCross', 'symbolDiamond', 'symbolSquare', 'symbolStar'];

// createMT installs the views, which read document; a stand-in that accepts any use is enough here
globalThis.d3 = { ...d3Color, ...d3Interpolate, ...d3Scale };
const stub = () => new Proxy(function () {}, {
  get: (t, k) => k === Symbol.toPrimitive ? () => '' : stub(),
  apply: () => stub(),
  construct: () => stub()
});
globalThis.document = stub();

const text = obj => JSON.stringify(obj);

test('buildPalette keeps each table entry by value name, and leaves out empty sections', () => {
  const palette = buildPalette({
    nodeSymbols: SHAPES,
    nodeColorsTable: { state: ['#112233', '#abcdef'] },
    nodeColorsTableKeys: { state: ['NY', 'CA'] },
    linkColorsTable: {},
    linkColorsTableKeys: {},
    nodeSymbolsTable: { state: ['symbolCross'] },
    nodeSymbolsTableKeys: { state: ['NY'] }
  });
  assert.deepStrictEqual(palette, {
    microbetracePalette: 1,
    nodeColors: { state: { NY: '#112233', CA: '#abcdef' } },
    nodeShapes: { state: { NY: 'symbolCross' } }
  });
});

test('buildPalette drops entries it could not load back (a non-color, an unknown shape)', () => {
  const palette = buildPalette({
    nodeSymbols: SHAPES,
    nodeColorsTable: { g: ['red', '#00ff00'] },
    nodeColorsTableKeys: { g: ['a', 'b'] },
    nodeSymbolsTable: { g: ['symbolNope'] },
    nodeSymbolsTableKeys: { g: ['a'] }
  });
  assert.deepStrictEqual(palette.nodeColors, { g: { b: '#00ff00' } });
  assert.strictEqual(palette.nodeShapes, undefined);
});

test('readPalette accepts a palette and expands #rgb colors', () => {
  const read = readPalette(text({ microbetracePalette: 1, nodeColors: { state: { NY: '#F00', CA: '#00ff88' } }, nodeShapes: { state: { NY: 'symbolStar' } } }), SHAPES);
  assert.strictEqual(read.ok, true);
  assert.strictEqual(read.palette.nodeColors.state.NY, '#ff0000');
  assert.strictEqual(read.palette.nodeColors.state.CA, '#00ff88');
  assert.strictEqual(read.palette.nodeShapes.state.NY, 'symbolStar');
});

test('readPalette refuses what is not a palette, with a plain message', () => {
  const cases = [
    ['not JSON', '{nope'],
    ['an array', '[]'],
    ['no marker', text({ nodeColors: {} })],
    ['another version', text({ microbetracePalette: 2 })],
    ['a string marker', text({ microbetracePalette: '1' })],
    ['a bad color', text({ microbetracePalette: 1, nodeColors: { s: { a: 'javascript:alert(1)' } } })],
    ['a color name', text({ microbetracePalette: 1, linkColors: { s: { a: 'red' } } })],
    ['an unknown shape', text({ microbetracePalette: 1, nodeShapes: { s: { a: 'symbolSkull' } } })],
    ['a section that is not an object', text({ microbetracePalette: 1, nodeColors: [] })],
    ['a field that is not an object', text({ microbetracePalette: 1, nodeColors: { s: '#ffffff' } })]
  ];
  for (const [name, input] of cases) {
    const read = readPalette(input, SHAPES);
    assert.strictEqual(read.ok, false, name);
    assert.strictEqual(typeof read.message, 'string', name);
    assert.ok(read.message.length > 0 && read.message.length < 400, name);
  }
  assert.strictEqual(readPalette('x'.repeat(PALETTE_MAX_CHARS + 1), SHAPES).ok, false);
});

test('a hostile palette skips prototype keys, pollutes nothing, and is refused for a bad entry', () => {
  // JSON.parse makes "__proto__" an own key, which a naive copy would turn into the prototype
  const hostile = '{"microbetracePalette":1,"__proto__":{"polluted":"#ffffff"},' +
    '"nodeColors":{"__proto__":{"x":"#000000"},"constructor":{"prototype":"#111111"},"state":{"__proto__":"#222222","NY":"#333333"}}}';
  const read = readPalette(hostile, SHAPES);
  assert.strictEqual(read.ok, true);
  assert.strictEqual(({}).polluted, undefined);
  assert.strictEqual(Object.prototype.polluted, undefined);
  assert.deepStrictEqual(Object.keys(read.palette.nodeColors), ['state']);
  assert.deepStrictEqual(Object.keys(read.palette.nodeColors.state), ['NY']);
  assert.strictEqual(read.palette.nodeColors.state.NY, '#333333');

  // A bad entry anywhere refuses the whole file, so no part of it is applied
  const mixed = '{"microbetracePalette":1,"nodeColors":{"state":{"NY":"#333333","CA":"url(evil)"}}}';
  const refused = readPalette(mixed, SHAPES);
  assert.strictEqual(refused.ok, false);
  assert.match(refused.message, /nothing was loaded/);
});

test('applyValues gives the named values their entries and leaves the others', () => {
  const row = Object.create(null);
  row.NY = '#111111';
  row['1'] = '#222222';
  const keys = ['NY', 'CA', 1, 'constructor'];
  const table = ['#aaaaaa', '#bbbbbb', '#cccccc', '#dddddd'];
  const applied = applyValues(row, keys, table);
  assert.strictEqual(applied, 2);
  assert.deepStrictEqual(table, ['#111111', '#bbbbbb', '#222222', '#dddddd']);
});

// An MT with a session of its own, as colors.test.mjs makes one
function makeApp({ nodes = [], widgets = {}, style = {} } = {}) {
  const env = { temp: null, session: null };
  const MT = createMT(env);
  env.temp = MT.tempSkeleton();
  env.session = {
    style: Object.assign({
      widgets: Object.assign(JSON.parse(JSON.stringify(MT.defaultWidgets)), widgets),
      nodeColors: ['#0072b2', '#e69f00', '#009e73'],
      linkColors: ['#0072b2', '#e69f00'],
      nodeSymbols: SHAPES.slice(),
      nodeAlphas: [1],
      linkAlphas: [1],
      nodeColorsTable: {},
      nodeColorsTableKeys: {},
      linkColorsTable: {},
      linkColorsTableKeys: {},
      nodeSymbolsTable: {},
      nodeSymbolsTableKeys: {}
    }, style),
    data: { nodes, links: [], linkFields: [] },
    network: { timelineNodes: nodes }
  };
  MT.getVisibleLinks = () => [];
  const toasts = [];
  MT.toast = Object.assign((message) => toasts.push(['plain', message]), {
    success: message => toasts.push(['success', message]),
    warning: message => toasts.push(['warning', message]),
    error: message => toasts.push(['error', message])
  });
  // Saving calls exportBlob, which downloads: record the text instead
  MT.exportBlob = (body, type, name) => { MT.saved = { body, type, name }; };
  return { MT, session: env.session, toasts };
}

test('loading a palette colors the current field, keeps the other values, and does not touch other fields', () => {
  const nodes = [
    { id: 'a', state: 'NY', group: 'x', visible: true },
    { id: 'b', state: 'NY', group: 'y', visible: true },
    { id: 'c', state: 'CA', group: 'x', visible: true },
    { id: 'd', state: 'TX', group: 'x', visible: true }
  ];
  const { MT, session, toasts } = makeApp({ nodes, widgets: { 'node-color-variable': 'state' } });
  MT.createNodeColorMap();
  const before = session.style.nodeColorsTable.state.slice();
  const keysBefore = session.style.nodeColorsTableKeys.state.slice();
  assert.deepStrictEqual(keysBefore, ['NY', 'CA', 'TX']);
  // "group" is a field the palette also names, but only the current field is loaded
  MT.loadPalette(text({
    microbetracePalette: 1,
    nodeColors: { state: { NY: '#FF0000', WY: '#00ff00' }, group: { x: '#123456' } },
    nodeShapes: { state: { CA: 'symbolStar' } }
  }));
  assert.strictEqual(session.style.nodeColorsTable.state[0], '#ff0000');
  assert.strictEqual(session.style.nodeColorsTable.state[1], before[1]);
  assert.strictEqual(session.style.nodeColorsTable.state[2], before[2]);
  assert.strictEqual(session.style.nodeColorsTable.group, undefined);
  assert.strictEqual(session.style.nodeSymbolsTable.state, undefined);
  assert.strictEqual(toasts.length, 1);
  assert.strictEqual(toasts[0][0], 'success');
  assert.match(toasts[0][1], /Loaded 1 node color for "state"/);
});

test('a palette with no colors for the current field says which fields it has, and applies nothing', () => {
  const nodes = [{ id: 'a', state: 'NY', group: 'x', visible: true }];
  const { MT, session, toasts } = makeApp({ nodes, widgets: { 'node-color-variable': 'state' } });
  MT.createNodeColorMap();
  MT.loadPalette(text({ microbetracePalette: 1, nodeColors: { group: { x: '#123456' } } }));
  assert.strictEqual(session.style.nodeColorsTable.state[0], '#0072b2');
  assert.strictEqual(toasts[0][0], 'warning');
  assert.match(toasts[0][1], /no node colors for "state", only for group/);
});

test('a refused palette shows its message and changes nothing', () => {
  const nodes = [{ id: 'a', state: 'NY', visible: true }];
  const { MT, session, toasts } = makeApp({ nodes, widgets: { 'node-color-variable': 'state' } });
  MT.createNodeColorMap();
  MT.loadPalette(text({ microbetracePalette: 1, nodeColors: { state: { NY: 'url(javascript:x)' } } }));
  assert.strictEqual(session.style.nodeColorsTable.state[0], '#0072b2');
  assert.strictEqual(toasts[0][0], 'error');
  assert.match(toasts[0][1], /nothing was loaded/);
});

test('loading a palette sets the node shapes of the shape field, making its table when it has none', () => {
  const nodes = [
    { id: 'a', state: 'NY', visible: true },
    { id: 'b', state: 'NY', visible: true },
    { id: 'c', state: 'CA', visible: true }
  ];
  const { MT, session } = makeApp({ nodes, widgets: { 'node-symbol-variable': 'state' } });
  MT.loadPalette(text({ microbetracePalette: 1, nodeShapes: { state: { CA: 'symbolStar' } } }));
  assert.deepStrictEqual(session.style.nodeSymbolsTableKeys.state, ['NY', 'CA']);
  // The table starts as the full shape list, as the network view makes it; CA's row is the palette's
  assert.strictEqual(session.style.nodeSymbolsTable.state[1], 'symbolStar');
  assert.strictEqual(session.style.nodeSymbolsTable.state[0], 'symbolCircle');
});

test('savePalette writes the session tables as a palette file with no data in it', () => {
  const nodes = [{ id: 'a', state: 'NY', secret: 'patient 7', visible: true }];
  const { MT, toasts } = makeApp({ nodes, widgets: { 'node-color-variable': 'state' } });
  MT.createNodeColorMap();
  MT.savePalette();
  assert.strictEqual(MT.saved.name, 'microbetrace-palette.json');
  assert.strictEqual(MT.saved.type, 'application/json');
  const saved = JSON.parse(MT.saved.body);
  assert.deepStrictEqual(saved, { microbetracePalette: 1, nodeColors: { state: { NY: '#0072b2' } } });
  assert.ok(!MT.saved.body.includes('patient 7'));
  assert.strictEqual(toasts[0][0], 'success');
});
