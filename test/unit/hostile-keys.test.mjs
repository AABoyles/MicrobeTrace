// Names and values that are also Object properties ("__proto__", "constructor") are ordinary
// data (#403): a session file with a __proto__ key in style.widgets, MT.uniq, and the colour
// maps' counts. Each test builds a real MT with createMT and a fake env, as colors.test.mjs does.
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import * as d3Color from 'd3-color';
import * as d3Interpolate from 'd3-interpolate';
import * as d3Scale from 'd3-scale';
import { createMT } from '../../src/common.js';

globalThis.d3 = { ...d3Color, ...d3Interpolate, ...d3Scale };
const stub = () => new Proxy(function () {}, {
  get: (t, k) => k === Symbol.toPrimitive ? () => '' : stub(),
  apply: () => stub(),
  construct: () => stub()
});
globalThis.document = stub();

const PALETTE = ['#0072b2', '#e69f00', '#009e73', '#cc79a7', '#56b4e9', '#d55e00', '#f0e442', '#999999'];

function makeApp(nodes = []) {
  const env = { temp: null, session: null };
  const MT = createMT(env);
  env.temp = MT.tempSkeleton();
  env.session = {
    style: {
      widgets: JSON.parse(JSON.stringify(MT.defaultWidgets)),
      nodeColors: PALETTE.slice(),
      linkColors: PALETTE.slice(),
      polygonColors: ['#bbccee'],
      nodeAlphas: [1],
      nodeColorsTable: {},
      nodeColorsTableKeys: {},
      linkColorsTable: {},
      linkColorsTableKeys: {}
    },
    data: { nodes, linkFields: [] },
    network: { timelineNodes: [] }
  };
  MT.getVisibleLinks = () => [];
  MT.toast = { warning() {} };
  MT.settings.reload = () => {}; // the real store, which the colour maps read, without the page's controls
  return { MT, env };
}

test('a session with a __proto__ key in style.widgets does not change the widgets prototype', () => {
  const { MT, env } = makeApp();
  const style = JSON.parse('{"widgets":{"__proto__":{"polluted":"yes"},"constructor":"x","node-color":"#ff0000"},"nodeColors":[],"linkColors":[],"polygonColors":[],"nodeColorsTable":{},"nodeColorsTableKeys":{},"linkColorsTable":{},"linkColorsTableKeys":{}}');
  MT.applyStyle(style);
  const widgets = env.session.style.widgets;
  assert.strictEqual(Object.getPrototypeOf(widgets), Object.prototype);
  assert.strictEqual(widgets.polluted, undefined);
  assert.strictEqual(Object.hasOwn(widgets, '__proto__'), false);
  assert.strictEqual(Object.hasOwn(widgets, 'constructor'), false);
  assert.strictEqual(widgets['node-color'], '#ff0000', 'the ordinary settings are kept');
  assert.strictEqual(({}).polluted, undefined);
});

test('MT.uniq keeps one of each, and "__proto__" and "constructor" are ordinary values', () => {
  const { MT } = makeApp();
  assert.deepStrictEqual(MT.uniq(['a', '__proto__', 'a', 'constructor', '__proto__', 'toString']), ['a', '__proto__', 'constructor', 'toString']);
  assert.deepStrictEqual(MT.uniq([1, '1', 2]), [1, 2], 'values that print the same are one');
});

test('the colour map counts a value named "constructor" or "__proto__" like any other', () => {
  const nodes = ['constructor', '__proto__', 'toString', 'constructor', 'x'].map((g, i) => ({ id: 'n' + i, group: g, visible: true }));
  const { MT, env } = makeApp(nodes);
  env.session.style.widgets['node-color-variable'] = 'group';
  MT.createNodeColorMap();
  assert.deepStrictEqual(env.session.style.nodeColorsTableKeys.group.sort(), ['__proto__', 'constructor', 'toString', 'x']);
});

test('an old session holding the removed 3DNet-* settings still loads, and keeps them harmlessly (#436)', () => {
  const { MT, env } = makeApp();
  const style = JSON.parse('{"widgets":{"3DNet-link-width":2.5,"3DNet-node-radius":9,"3DNet-node-tooltip-variable":"_id","node-color":"#00ff00"},"nodeColors":[],"linkColors":[],"polygonColors":[],"nodeColorsTable":{},"nodeColorsTableKeys":{},"linkColorsTable":{},"linkColorsTableKeys":{}}');
  MT.applyStyle(style);
  const widgets = env.session.style.widgets;
  assert.strictEqual(widgets['node-color'], '#00ff00');
  assert.strictEqual(widgets['3DNet-link-width'], 2.5, 'unknown settings are carried along, not an error');
  assert.strictEqual(Object.hasOwn(MT.defaultWidgets, '3DNet-link-width'), false);
});
