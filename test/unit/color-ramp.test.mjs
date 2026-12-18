// Unit tests for src/color-ramp.js, the continuous color ramps (#571), and for the node color map
// in src/colors.js when the field it colors by is numeric. Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import * as d3Color from 'd3-color';
import * as d3Interpolate from 'd3-interpolate';
import * as d3Scale from 'd3-scale';
import * as d3Chromatic from 'd3-scale-chromatic';
import { colorRamp, rampInterpolator, rampNumber, RAMP_DEFAULTS } from '../../src/color-ramp.js';
import { createMT } from '../../src/common.js';

// The d3 functions the ramps read from the global, as the primary bundle provides them
globalThis.d3 = { ...d3Color, ...d3Interpolate, ...d3Scale, ...d3Chromatic };
const stub = () => new Proxy(function () {}, {
  get: (t, k) => k === Symbol.toPrimitive ? () => '' : stub(),
  apply: () => stub(),
  construct: () => stub()
});
globalThis.document = globalThis.document || stub();

const viridis = t => d3Color.color(d3Chromatic.interpolateViridis(t)).formatHex();

test('a value is read as a number from a number or from text, and anything else is missing', () => {
  assert.strictEqual(rampNumber(3), 3);
  assert.strictEqual(rampNumber('3.5'), 3.5);
  assert.ok(Number.isNaN(rampNumber('')));
  assert.ok(Number.isNaN(rampNumber(null)));
  assert.ok(Number.isNaN(rampNumber(undefined)));
  assert.ok(Number.isNaN(rampNumber('abc')));
  assert.ok(Number.isNaN(rampNumber(NaN)));
  assert.ok(Number.isNaN(rampNumber(Infinity)));
});

test('a linear ramp lays the values\' range over the scheme, and a missing value gets its own color', () => {
  const ramp = colorRamp({ values: [0, 5, 10, null, ''] });
  assert.deepStrictEqual(ramp.domain, [0, 10]);
  assert.strictEqual(ramp(0), viridis(0));
  assert.strictEqual(ramp(10), viridis(1));
  assert.strictEqual(ramp(5), viridis(0.5));
  assert.strictEqual(ramp('5'), viridis(0.5), 'text, as the legends list values, reads as its number');
  assert.strictEqual(ramp(null), RAMP_DEFAULTS.missing);
  assert.strictEqual(ramp(''), RAMP_DEFAULTS.missing);
  assert.strictEqual(ramp(undefined), RAMP_DEFAULTS.missing);
  assert.strictEqual(ramp(-5), viridis(0), 'outside the range is clamped');
  assert.strictEqual(ramp(20), viridis(1));
});

test('a ramp from just a domain is what a view can use without the color settings', () => {
  const ramp = colorRamp({ domain: [4, 0], scheme: 'plasma', missing: '#123456' });
  assert.deepStrictEqual(ramp.domain, [0, 4]);
  assert.strictEqual(ramp(2), d3Color.color(d3Chromatic.interpolatePlasma(0.5)).formatHex());
  assert.strictEqual(ramp(NaN), '#123456');
  assert.strictEqual(colorRamp({ domain: [0, 4], scale: 'quantile' }).scale, 'linear', 'a quantile ramp needs values');
});

test('a quantile ramp places each value by its rank, so a skewed field spreads out', () => {
  const ramp = colorRamp({ values: [1, 2, 3, 1000], scale: 'quantile' });
  assert.strictEqual(ramp.position(1), 0);
  assert.strictEqual(ramp.position(2), 1 / 3);
  assert.strictEqual(ramp.position(3), 2 / 3);
  assert.strictEqual(ramp.position(1000), 1);
  // Ties share the middle of their ranks
  const tied = colorRamp({ values: [1, 1, 2], scale: 'quantile' });
  assert.strictEqual(tied.position(1), 0.25);
  assert.strictEqual(tied.position(2), 1);
});

test('a log ramp suits values over orders of magnitude, and keeps zeros on it', () => {
  const ramp = colorRamp({ values: [1, 10, 100], scale: 'log' });
  assert.strictEqual(ramp.position(10), 0.5);
  assert.deepStrictEqual(ramp.ticks().map(t => t.value), [1, 10, 100]);
  const withZero = colorRamp({ values: [0, 9, 99], scale: 'log' });
  assert.strictEqual(withZero.position(0), 0);
  assert.strictEqual(withZero.position(9), 0.5);
  assert.strictEqual(withZero.position(99), 1);
});

test('the stops scheme runs through the low, medium and high colors', () => {
  const interpolate = rampInterpolator('stops', ['#000000', '#808080', '#ffffff']);
  assert.strictEqual(interpolate(0), '#000000');
  assert.strictEqual(interpolate(0.5), '#808080');
  assert.strictEqual(interpolate(1), '#ffffff');
  assert.strictEqual(rampInterpolator('unknown', ['#000000', '#808080', '#ffffff'])(1), '#ffffff', 'an unknown scheme is the stops');
});

test('the ticks label the ends and round numbers between, not crowded, and the gradient runs end to end', () => {
  const ramp = colorRamp({ values: [0, 37] });
  const ticks = ramp.ticks();
  assert.deepStrictEqual(ticks[0], { value: 0, position: 0 });
  assert.deepStrictEqual(ticks[ticks.length - 1], { value: 37, position: 1 });
  for (let i = 1; i < ticks.length; i++) assert.ok(ticks[i].position - ticks[i - 1].position >= 0.12);
  assert.deepStrictEqual(colorRamp({ values: [5, 5] }).ticks(), [{ value: 5, position: 0.5 }]);
  assert.deepStrictEqual(colorRamp({ values: [] }).ticks(), []);
  const gradient = ramp.gradient(2);
  assert.strictEqual(gradient, `linear-gradient(to right, ${viridis(0)} 0%, ${viridis(0.5)} 50%, ${viridis(1)} 100%)`);
});

// An MT whose nodes are colored by a field
function makeApp(widgets, nodes) {
  const env = { temp: null, session: null };
  const MT = createMT(env);
  env.temp = MT.tempSkeleton();
  env.session = {
    style: { widgets: Object.assign(JSON.parse(JSON.stringify(MT.defaultWidgets)), widgets), nodeColors: ['#0072b2', '#e69f00', '#009e73'],
      nodeAlphas: [1], nodeColorsTable: {}, nodeColorsTableKeys: {} },
    data: { nodes },
    network: { timelineNodes: [] }
  };
  MT.toast = { warning: () => {} };
  return { MT, env };
}

const ages = [{ age: 10, visible: true }, { age: 20, visible: true }, { age: 30, visible: true }, { age: '', visible: true }, { age: 40, visible: false }];

test('nodes colored by a numeric field get the ramp through nodeColorMap, over all the nodes\' range', () => {
  const { MT, env } = makeApp({ 'node-color-variable': 'age' }, ages);
  const counts = MT.createNodeColorMap();
  assert.deepStrictEqual(counts, { 10: 1, 20: 1, 30: 1, '': 1 }, 'the visible nodes are counted');
  assert.ok(env.temp.style.nodeColorRamp, 'the ramp is kept for the legend');
  assert.deepStrictEqual(env.temp.style.nodeColorRamp.domain, [10, 40], 'hidden nodes keep their place in the range');
  assert.strictEqual(env.temp.style.nodeColorMap(10), viridis(0));
  assert.strictEqual(env.temp.style.nodeColorMap(40), viridis(1));
  assert.strictEqual(env.temp.style.nodeColorMap(''), '#bdbdbd');
  assert.strictEqual(env.temp.style.nodeAlphaMap(10), 1);
  assert.strictEqual(MT.colorRamp, colorRamp, 'the ramp is on MT for code that reads it there');
});

test('the ramp follows the scheme, scale and missing color settings', () => {
  const { MT, env } = makeApp({ 'node-color-variable': 'age', 'node-color-scheme': 'stops', 'node-color-low': '#000000', 'node-color-medium': '#808080',
    'node-color-high': '#ffffff', 'node-color-ramp-scale': 'quantile', 'node-color-missing': '#ff0000' }, ages);
  MT.createNodeColorMap();
  assert.strictEqual(env.temp.style.nodeColorMap(10), '#000000');
  assert.strictEqual(env.temp.style.nodeColorMap(40), '#ffffff');
  assert.strictEqual(env.temp.style.nodeColorRamp.scale, 'quantile');
  assert.strictEqual(env.temp.style.nodeColorMap(null), '#ff0000');
});

test('numbers kept as categories, and fields that are not measurements, get the palette', () => {
  const codes = makeApp({ 'node-color-variable': 'age', 'node-color-numeric': 'categories' }, ages);
  codes.MT.createNodeColorMap();
  assert.strictEqual(codes.env.temp.style.nodeColorRamp, null);
  assert.strictEqual(codes.env.temp.style.nodeColorMap(10), '#0072b2');

  // Text, fewer than three distinct numbers, and cluster IDs are categories
  for (const [variable, nodes] of [['group', [{ group: 'a', visible: true }, { group: 'b', visible: true }, { group: 'c', visible: true }]],
    ['n', [{ n: 1, visible: true }, { n: 2, visible: true }]],
    ['cluster', [{ cluster: 1, visible: true }, { cluster: 2, visible: true }, { cluster: 3, visible: true }]]]) {
    const { MT, env } = makeApp({ 'node-color-variable': variable }, nodes);
    MT.createNodeColorMap();
    assert.strictEqual(env.temp.style.nodeColorRamp, null, variable);
  }
});

test('a single color clears the ramp', () => {
  const { MT, env } = makeApp({ 'node-color-variable': 'age' }, ages);
  MT.createNodeColorMap();
  MT.settings.set('node-color-variable', 'None');
  MT.createNodeColorMap();
  assert.strictEqual(env.temp.style.nodeColorRamp, null);
});
