// Unit tests for src/colors.js: the colour scales and palettes, the node, link and polygon colour
// maps (with their timeline branches), and the gridlines' colour. Each test builds a real MT with
// createMT (src/common.js, #341) and a fake env whose session is its own object, so a function
// that reads a bare `session` global instead of env.session fails here (no such global exists).
// Only the link list is stubbed (MT.getVisibleLinks), since it reads the graph store, not colors.
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import * as d3Color from 'd3-color';
import * as d3Interpolate from 'd3-interpolate';
import * as d3Scale from 'd3-scale';
import { createMT } from '../../src/common.js';
import { MTGraph } from '../../src/graph.js';

// The d3 functions src/colors.js reads from the global, as the primary bundle provides them (#354)
globalThis.d3 = { ...d3Color, ...d3Interpolate, ...d3Scale };
// createMT installs the views, which read document; a stand-in that accepts any use is enough here
// (as test/golden/harness.js does)
const stub = () => new Proxy(function () {}, {
  get: (t, k) => k === Symbol.toPrimitive ? () => '' : stub(),
  apply: () => stub(),
  construct: () => stub()
});
globalThis.document = stub();

// The Okabe-Ito palette, as the defaults give it (MT.COLOR_BLIND_SAFE)
const PALETTE = ['#0072b2', '#e69f00', '#009e73', '#cc79a7', '#56b4e9', '#d55e00', '#f0e442', '#999999'];

// An MT and a session of its own. The links are the ones getVisibleLinks returns.
function makeApp({ widgets = {}, nodes = [], links = [], timelineNodes = [] } = {}) {
  const env = { temp: null, session: null };
  const MT = createMT(env);
  env.temp = MT.tempSkeleton();
  env.session = {
    style: {
      widgets: Object.assign(JSON.parse(JSON.stringify(MT.defaultWidgets)), widgets),
      nodeColors: PALETTE.slice(),
      linkColors: PALETTE.slice(),
      polygonColors: ['#bbccee', '#cceeff', '#ccddaa', '#eeeebb', '#ffcccc', '#dddddd'],
      nodeAlphas: [1],
      nodeColorsTable: {},
      nodeColorsTableKeys: {},
      linkColorsTable: {},
      linkColorsTableKeys: {}
    },
    data: { nodes, linkFields: [] },
    network: { timelineNodes }
  };
  MT.getVisibleLinks = () => links.slice();
  // The warnings MT.toast would show, recorded (the real toast needs the page's Bootstrap)
  const warnings = [];
  MT.toast = { warning: (message, seconds) => warnings.push({ message, seconds }) };
  return { MT, env, session: env.session, warnings };
}

test('no session global exists, so the colour maps must read env.session', () => {
  assert.strictEqual(globalThis.session, undefined);
  const { MT, session } = makeApp({ widgets: { 'node-color-variable': 'group', 'link-color-variable': 'type' },
    nodes: [{ id: 'a', group: 'x', visible: true }],
    links: [{ source: 'a', target: 'a', visible: true, type: 'T', origin: ['f'] }] });
  // A new colour table copies the session's palette (the path that read the bare session)
  MT.createNodeColorMap();
  MT.createLinkColorMap();
  assert.deepStrictEqual(session.style.nodeColorsTable.group, PALETTE);
  assert.deepStrictEqual(session.style.linkColorsTable.type, PALETTE);
});

test('a colour scale looks values up as text, so 0 and "0", null and "null" get the same colour', () => {
  const { MT } = makeApp();
  const scale = MT.colorScale(['#a', '#b', '#c'], ['0', 'null', '1']);
  assert.strictEqual(scale(0), '#a');
  assert.strictEqual(scale('0'), '#a');
  assert.strictEqual(scale(null), '#b');
  assert.strictEqual(scale('null'), '#b');
  assert.strictEqual(scale(1), '#c');
  assert.deepStrictEqual(scale.domain(), ['0', 'null', '1']);
  assert.deepStrictEqual(scale.range(), ['#a', '#b', '#c']);
});

test('a missing value is labelled (Empty), anything else as text', () => {
  const { MT } = makeApp();
  for (const value of [undefined, null, '', 'null', 'undefined']) assert.strictEqual(MT.valueLabel(value), '(Empty)');
  assert.strictEqual(MT.valueLabel(0), '0');
  assert.strictEqual(MT.valueLabel(false), 'false');
  assert.strictEqual(MT.valueLabel(NaN), 'NaN');
  assert.strictEqual(MT.valueLabel('Asia'), 'Asia');
});

test('a link is colored by the first of its origins, or by its own field', () => {
  const { MT } = makeApp();
  assert.strictEqual(MT.linkColorValue({ origin: ['f1', 'f2'], type: 'T' }, 'origin'), 'f1');
  assert.strictEqual(MT.linkColorValue({ origin: 'f3', type: 'T' }, 'origin'), 'f3');
  assert.strictEqual(MT.linkColorValue({ origin: ['f1'], type: 'T' }, 'type'), 'T');
});

test('a palette that already has enough colours is returned as it is', () => {
  const { MT } = makeApp();
  const palette = ['#111111', '#222222'];
  assert.strictEqual(MT.extendPalette(palette, 2), palette);
  assert.strictEqual(MT.extendPalette(palette, 1), palette);
});

test('beyond its own colours a palette gets lighter, then darker, shades in a fixed order', () => {
  const { MT } = makeApp();
  const two = ['#0072b2', '#e69f00'];
  const extended = MT.extendPalette(two, 13);
  assert.strictEqual(extended.length, 13);
  assert.deepStrictEqual(extended.slice(0, 2), two);
  // Round 1 is lighter (white), round 2 darker (black), each step stronger than the last
  assert.deepStrictEqual(extended.slice(2), ['#529fcb', '#eebe52', '#004e79', '#9c6c00', '#70b0d4', '#f1c970',
    '#004064', '#815900', '#8fc1dd', '#f4d58f', '#00324e']);
  assert.deepStrictEqual(MT.extendPalette(two, 13), extended, 'the same palette every time');
  assert.deepStrictEqual(two, ['#0072b2', '#e69f00'], 'the palette given is not changed');
});

test('the user is warned once per kind and variable that the palette was extended', () => {
  const { MT, env, warnings } = makeApp();
  const two = ['#0072b2', '#e69f00'];
  MT.extendPalette(two, 4, 'node', 'group');
  MT.extendPalette(two, 5, 'node', 'group');
  assert.strictEqual(warnings.length, 1);
  assert.match(warnings[0].message, /"group" has 4 values but the palette has 2 colours/);
  assert.match(warnings[0].message, /node colour table/);
  assert.strictEqual(warnings[0].seconds, 12);
  MT.extendPalette(two, 4, 'link', 'group');
  MT.extendPalette(two, 4, 'node', 'type');
  assert.strictEqual(warnings.length, 3);
  // A palette extended for no kind (a timeline's own table) is not reported
  MT.extendPalette(two, 4);
  assert.strictEqual(warnings.length, 3);
  assert.deepStrictEqual(Object.keys(env.temp.extendedPalettes).sort(), ['link:group', 'node:group', 'node:type']);
});

test('a palette is extended without a toast too', () => {
  const { MT } = makeApp();
  MT.toast = undefined;
  assert.strictEqual(MT.extendPalette(['#0072b2'], 2, 'node', 'group').length, 2);
});

test('with the variable None every node has the one colour, and no table is kept', () => {
  const { MT, env, session } = makeApp({ widgets: { 'node-color-variable': 'None', 'node-color': '#123456' },
    nodes: [{ id: 'a', group: 'x', visible: true }] });
  assert.deepStrictEqual(MT.createNodeColorMap(), []);
  assert.strictEqual(env.temp.style.nodeColorMap('x'), '#123456');
  assert.deepStrictEqual(session.style.nodeColorsTable, {});
});

const nodesByGroup = () => [
  { id: 'a', group: 'x', visible: true },
  { id: 'b', group: 'x', visible: true },
  { id: 'c', group: 'y', visible: true },
  { id: 'd', group: 'z', visible: false },
  { id: 'e', group: null, visible: true }
];

test('node colours follow the visible nodes: counts left out hidden ones, and a value gets the next colour', () => {
  const { MT, env, session } = makeApp({ widgets: { 'node-color-variable': 'group' }, nodes: nodesByGroup() });
  assert.deepStrictEqual(MT.createNodeColorMap(), { x: 2, y: 1, null: 1 });
  assert.deepStrictEqual(session.style.nodeColorsTableKeys.group, ['x', 'y', 'null']);
  assert.deepStrictEqual(session.style.nodeColorsTable.group, PALETTE);
  assert.notStrictEqual(session.style.nodeColorsTable.group, session.style.nodeColors, 'a table is a copy');
  assert.strictEqual(session.style.nodeColors.length, PALETTE.length, 'the session palette is not changed');
  assert.strictEqual(env.temp.style.nodeColorMap('x'), '#0072b2');
  assert.strictEqual(env.temp.style.nodeColorMap('y'), '#e69f00');
  assert.strictEqual(env.temp.style.nodeColorMap(null), '#009e73', 'a missing value takes the colour of "null"');
  assert.strictEqual(env.temp.style.nodeColorMap('null'), '#009e73');
  assert.deepStrictEqual(session.style.nodeAlphas, [1, 1, 1], 'the alphas are extended to the values');
  assert.strictEqual(env.temp.style.nodeAlphaMap('null'), 1);
});

test('a node table kept from before is reused, not rebuilt', () => {
  const { MT, env, session } = makeApp({ widgets: { 'node-color-variable': 'group' }, nodes: nodesByGroup() });
  session.style.nodeColorsTable.group = ['#111111', '#222222'];
  MT.createNodeColorMap();
  assert.strictEqual(env.temp.style.nodeColorMap('x'), '#111111');
  assert.strictEqual(env.temp.style.nodeColorMap('y'), '#222222');
  // Three values need a third colour, which extends the kept table
  assert.strictEqual(session.style.nodeColorsTable.group.length, 3);
  assert.strictEqual(session.style.nodeColorsTable.group[2], '#5d5d5d', 'a lighter shade of #111111');
});

test('more node values than colours extend the table, the alphas and the warning', () => {
  const nodes = Array.from({ length: 9 }, (_, i) => ({ id: 'n' + i, group: 'g' + i, visible: true }));
  const { MT, env, session, warnings } = makeApp({ widgets: { 'node-color-variable': 'group' }, nodes });
  MT.createNodeColorMap();
  assert.strictEqual(session.style.nodeColorsTable.group.length, 9);
  assert.deepStrictEqual(session.style.nodeColorsTable.group.slice(0, 8), PALETTE);
  assert.strictEqual(env.temp.style.nodeColorMap('g8'), '#529fcb', 'the ninth value is a shade of the first colour');
  assert.strictEqual(session.style.nodeAlphas.length, 9);
  assert.strictEqual(warnings.length, 1);
  assert.match(warnings[0].message, /"group" has 9 values/);
});

test('in timeline mode the node colours come from the timeline table, keyed by the timeline values', () => {
  const timelineNodes = [
    { id: 'p', group: 'y', visible: true },
    { id: 'q', group: 'w', visible: true },
    { id: 'r', group: 'x', visible: true },
    { id: 's', group: 'x', visible: false }
  ];
  const { MT, env, session } = makeApp({ widgets: { 'node-color-variable': 'group', 'node-timeline-variable': 'date' },
    nodes: nodesByGroup(), timelineNodes });
  assert.deepStrictEqual(MT.createNodeColorMap(), { x: 2, y: 1, null: 1 });
  assert.deepStrictEqual(session.style.nodeColorsTableKeys.group, ['y', 'w', 'x', 'null'], 'keys from the visible timeline nodes, then the value that is not among them (#384)');
  assert.deepStrictEqual(session.style.nodeColorsTable.group, PALETTE);
  assert.strictEqual(env.temp.style.nodeColorMap('x'), '#009e73');
  assert.strictEqual(env.temp.style.nodeColorMap('y'), '#0072b2');
  assert.deepStrictEqual(env.temp.style.nodeColor, ['#009e73', '#0072b2', '#cc79a7'], 'the colours of the values shown');
  assert.deepStrictEqual(env.temp.style.nodeColorKeys, ['x', 'y', 'null']);
});

test('a timeline table kept from before is not rebuilt', () => {
  const { MT, env, session } = makeApp({ widgets: { 'node-color-variable': 'group', 'node-timeline-variable': 'date' },
    nodes: [{ id: 'a', group: 'x', visible: true }, { id: 'b', group: 'y', visible: true }],
    timelineNodes: [{ id: 'a', group: 'y', visible: true }] });
  session.style.nodeColorsTableKeys.group = ['x', 'y'];
  session.style.nodeColorsTable.group = ['#aaaaaa', '#bbbbbb'];
  MT.createNodeColorMap();
  assert.strictEqual(env.temp.style.nodeColorMap('x'), '#aaaaaa');
  assert.strictEqual(env.temp.style.nodeColorMap('y'), '#bbbbbb');
});

test('a value the timeline table lacks gets the next palette colour, and keeps it (#384)', () => {
  const { MT, env, session } = makeApp({ widgets: { 'node-color-variable': 'group', 'node-timeline-variable': 'date' },
    nodes: [{ id: 'a', group: 'x', visible: true }, { id: 'b', group: 'w', visible: true }],
    timelineNodes: [{ id: 'a', group: 'x', visible: true }] });
  session.style.nodeColorsTableKeys.group = ['x'];
  session.style.nodeColorsTable.group = PALETTE.slice();
  MT.createNodeColorMap();
  assert.strictEqual(env.temp.style.nodeColorMap('w'), '#e69f00');
  assert.deepStrictEqual(session.style.nodeColorsTableKeys.group, ['x', 'w']);
  assert.strictEqual(session.style.nodeColorsTable.group[1], '#e69f00', 'the colour table shows it at its key');
});

test('a value appended to a timeline table keeps its colour on a second call, and the others keep theirs (#384)', () => {
  const { MT, env, session } = makeApp({ widgets: { 'node-color-variable': 'group', 'node-timeline-variable': 'date' },
    nodes: [{ id: 'a', group: 'x', visible: true }, { id: 'b', group: 'w', visible: true }, { id: 'c', group: 'v', visible: true }],
    timelineNodes: [{ id: 'a', group: 'x', visible: true }] });
  session.style.nodeColorsTableKeys.group = ['x'];
  session.style.nodeColorsTable.group = PALETTE.slice();
  MT.createNodeColorMap();
  assert.deepStrictEqual(env.temp.style.nodeColor, ['#0072b2', '#e69f00', '#009e73']);
  // The second call finds w and v in the keys now, so nothing is appended again
  MT.createNodeColorMap();
  assert.deepStrictEqual(env.temp.style.nodeColor, ['#0072b2', '#e69f00', '#009e73']);
  assert.deepStrictEqual(session.style.nodeColorsTableKeys.group, ['x', 'w', 'v'], 'no key is added twice');
  assert.deepStrictEqual(session.style.nodeColorsTable.group, PALETTE, 'the table keeps its colours');
  assert.strictEqual(env.temp.style.nodeColorMap('x'), '#0072b2');
});

test('link colours count the visible links whose two ends are visible, found by _id or id', () => {
  const nodes = [
    { id: 1, visible: true },
    { id: '2', visible: true },
    { id: 3, visible: false },
    { _id: 'n4', id: 4, visible: true }
  ];
  const links = [
    { source: 1, target: '2', visible: true, type: 'T', origin: ['f1', 'f2'] },
    { source: '2', target: 3, visible: true, type: 'T', origin: ['f1'] },
    { source: 'n4', target: 1, visible: true, type: 'U', origin: ['f2'] },
    { source: 9, target: 1, visible: true, type: 'U', origin: ['f9'] },
    { source: 1, target: '2', visible: false, type: 'U', origin: ['f8'] }
  ];
  const { MT, env, session } = makeApp({ widgets: { 'link-color-variable': 'type' }, nodes, links });
  assert.deepStrictEqual(MT.createLinkColorMap(), { T: 1, U: 1 });
  assert.deepStrictEqual(session.style.linkColorsTableKeys.type, ['T', 'U']);
  assert.deepStrictEqual(session.style.linkColorsTable.type, PALETTE);
  assert.strictEqual(env.temp.style.linkColorMap('T'), '#0072b2');
  assert.strictEqual(env.temp.style.linkColorMap('U'), '#e69f00');
  assert.strictEqual(env.temp.style.linkAlphaMap('U'), 1);
});

test('link origins are counted once per file, and only for links that are shown', () => {
  const nodes = [{ id: 1, visible: true }, { id: 2, visible: true }, { id: 3, visible: false }];
  const links = [
    { source: 1, target: 2, visible: true, type: 'T', origin: ['f1', 'f2'] },
    { source: 2, target: 3, visible: true, type: 'T', origin: ['f1'] }
  ];
  const { MT } = makeApp({ widgets: { 'link-color-variable': 'origin' }, nodes, links });
  assert.deepStrictEqual(MT.createLinkColorMap(), { f1: 1, f2: 1 });
});

test('links count their distinct origins, which decides whether they start out colored by origin (#545)', () => {
  const { MT } = makeApp();
  // It takes the session's graph (#642): links in, then the count
  const count = links => {
    const graph = new MTGraph();
    links.forEach((l, i) => graph.addLink({ source: 'a' + i, target: 'b' + i, ...l }));
    return MT.countLinkOrigins(graph);
  };
  assert.strictEqual(count([]), 0);
  assert.strictEqual(count([{ origin: ['f1'] }, { origin: ['f1'] }]), 1);
  assert.strictEqual(count([{ origin: ['f1', 'f2'] }]), 2);
  assert.strictEqual(count([{ origin: ['f1'] }, { origin: 'f2' }]), 2);
  assert.strictEqual(count([{ origin: ['f1'] }, { origin: [] }, {}]), 1);
});

test('with the link variable None every link has the one colour, at the opacity set', () => {
  const { MT, env } = makeApp({ widgets: { 'link-color-variable': 'None', 'link-color': '#654321', 'link-opacity': 0.25 } });
  assert.deepStrictEqual(MT.createLinkColorMap(), []);
  assert.strictEqual(env.temp.style.linkColorMap('anything'), '#654321');
  assert.strictEqual(env.temp.style.linkAlphaMap('anything'), 0.75);
});

test('in timeline mode the link colours come from the timeline table', () => {
  const nodes = [{ id: 1, visible: true }, { id: 2, visible: true }, { id: 4, visible: true }];
  const links = [
    { source: 1, target: 2, visible: true, type: 'T', origin: ['f1'] },
    { source: 4, target: 1, visible: true, type: 'U', origin: ['f2'] }
  ];
  const timelineNodes = [{ id: 1, visible: true }, { id: 2, visible: true }, { id: 4, visible: true }];
  const { MT, env, session } = makeApp({ widgets: { 'link-color-variable': 'type', 'node-timeline-variable': 'date' },
    nodes, links, timelineNodes });
  assert.deepStrictEqual(MT.createLinkColorMap(), { T: 1, U: 1 });
  assert.deepStrictEqual(session.style.linkColorsTableKeys.type, ['T', 'U']);
  assert.deepStrictEqual(env.temp.style.linkColor, [PALETTE[0], PALETTE[1]]);
  assert.deepStrictEqual(env.temp.style.linkColorsKeys, ['T', 'U']);
  assert.strictEqual(env.temp.style.linkColorMap('U'), '#e69f00');
});

test('a link value the timeline table lacks gets the next palette colour, and keeps it (#384)', () => {
  const nodes = [{ id: 1, visible: true }, { id: 2, visible: true }, { id: 4, visible: true }];
  const links = [
    { source: 1, target: 2, visible: true, type: 'T', origin: ['f1'] },
    { source: 4, target: 1, visible: true, type: 'U', origin: ['f2'] }
  ];
  const { MT, env, session } = makeApp({ widgets: { 'link-color-variable': 'type', 'node-timeline-variable': 'date' },
    nodes, links, timelineNodes: [{ id: 1, visible: true }, { id: 2, visible: true }] });
  // The timeline table is built from the links between the timeline's nodes, so U (to node 4) is not in it
  assert.deepStrictEqual(MT.createLinkColorMap(), { T: 1, U: 1 });
  assert.deepStrictEqual(session.style.linkColorsTableKeys.type, ['T', 'U']);
  assert.strictEqual(env.temp.style.linkColorMap('T'), '#0072b2');
  assert.strictEqual(env.temp.style.linkColorMap('U'), '#e69f00');
  assert.deepStrictEqual(env.temp.style.linkColor, [PALETTE[0], PALETTE[1]]);
});

test('polygon colours follow the groups, sorted by name and by count, and the table is kept', () => {
  const groups = [{ key: '2', values: [1, 2, 3] }, { key: '10', values: [4] }, { key: '9', values: [5, 6] }];
  const { MT, env, session } = makeApp({ widgets: { 'polygons-color-show': true, 'polygon-color-table-name-sort': 'ASC' } });
  env.temp.polygonGroups = groups;
  assert.deepStrictEqual(MT.createPolygonColorMap(), { 2: 3, 9: 2, 10: 1 });
  // Names sort as numbers, so 2 then 9 then 10
  assert.strictEqual(env.temp.style.polygonColorMap('2'), '#bbccee');
  assert.strictEqual(env.temp.style.polygonColorMap('9'), '#cceeff');
  assert.strictEqual(env.temp.style.polygonColorMap('10'), '#ccddaa');
  assert.deepStrictEqual(session.style.polygonAlphas, [1, 1, 1]);
  assert.strictEqual(env.temp.style.polygonAlphaMap('10'), 1);

  // Counts ascending, with names not sorted: 10 (1), 9 (2), 2 (3)
  session.style.polygonAlphas = undefined;
  const again = makeApp({ widgets: { 'polygons-color-show': true, 'polygon-color-table-name-sort': 'NONE', 'polygon-color-table-counts-sort': 'ASC' } });
  again.env.temp.polygonGroups = groups;
  again.MT.createPolygonColorMap();
  assert.strictEqual(again.env.temp.style.polygonColorMap('10'), '#bbccee');
  assert.strictEqual(again.env.temp.style.polygonColorMap('2'), '#ccddaa');
});

test('polygon colours with the groups off use the one polygon colour', () => {
  const { MT, env } = makeApp({ widgets: { 'polygons-color-show': false, 'polygon-color': '#abcdef' } });
  env.temp.polygonGroups = [{ key: 'a', values: [1, 2, 3] }];
  assert.deepStrictEqual(MT.createPolygonColorMap(), []);
  assert.strictEqual(env.temp.style.polygonColorMap('a'), '#abcdef');
  delete env.temp.polygonGroups;
  assert.deepStrictEqual(MT.createPolygonColorMap(), []);
});

test('more polygon groups than colours repeat the palette, and alphas beyond the kept ones are half', () => {
  const groups = Array.from({ length: 7 }, (_, i) => ({ key: 'k' + i, values: new Array(7 - i).fill(0) }));
  const { MT, env, session } = makeApp({ widgets: { 'polygons-color-show': true } });
  env.temp.polygonGroups = groups;
  MT.createPolygonColorMap();
  assert.strictEqual(session.style.polygonColors.length, 12);
  assert.strictEqual(env.temp.style.polygonColorMap('k6'), '#bbccee', 'the palette starts again');
  assert.strictEqual(session.style.polygonAlphas.length, 7);

  const kept = makeApp({ widgets: { 'polygons-color-show': true } });
  kept.env.temp.polygonGroups = groups.slice(0, 3);
  kept.session.style.polygonAlphas = [1];
  kept.MT.createPolygonColorMap();
  assert.deepStrictEqual(kept.session.style.polygonAlphas, [1, 0.5, 0.5]);
});

test('gridlines are the contrast colour at a faint opacity', () => {
  const { MT } = makeApp();
  const settings = contrast => ({ get: key => { assert.strictEqual(key, 'background-color-contrast'); return contrast; } });
  assert.strictEqual(MT.gridColor(settings('#000000')), 'rgba(0, 0, 0, 0.15)');
  assert.strictEqual(MT.gridColor(settings('#ffffff')), 'rgba(255, 255, 255, 0.15)');
  assert.strictEqual(MT.gridColor(settings('#000000'), 0.5), 'rgba(0, 0, 0, 0.5)');
});

test('contrastColor picks black on light colours and white on dark ones', () => {
  const { MT } = makeApp();
  assert.strictEqual(MT.contrastColor('#ffffff'), '#000000');
  assert.strictEqual(MT.contrastColor('#f0e442'), '#000000');
  assert.strictEqual(MT.contrastColor('#0072b2'), '#ffffff');
  assert.strictEqual(MT.contrastColor('#000000'), '#ffffff');
});
