// @ts-check
// Every control in the page and the views starts out showing its setting's default
// (MT.defaultWidgets), so what a person sees before a view binds its controls (src/binder.js) is
// what the setting holds, and a setting has a value before its view has opened. The binder takes
// a control's own starting state only for a setting with no value, so a control whose markup and
// default disagree is wrong only until the view binds it, or (with no default) is the default
// itself, unrecorded. Each data-setting control here is read from the markup as the browser would
// start it. Also: a session from before the tree's layout and branch mode were one setting each
// keeps the choice it made.
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMT } from '../../src/common.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const stub = () => new Proxy(function () {}, {
  get: (t, k) => k === Symbol.toPrimitive ? () => '' : stub(),
  apply: () => stub(),
  construct: () => stub()
});
globalThis.document = stub();
const defaults = createMT({ temp: null, session: null }).defaultWidgets;

// Settings whose control can't show the default as it is stored, and why
const SHOWN_OTHERWISE = {
  'background-color': '"auto" is the theme\'s color, which the control shows once bound (#427)',
  'bubble-size': 'null fits the bubbles to the view, and the view shows the size it fits',
  'tree-leaf-node-size': 'null fits the leaf spacing, and the view shows the size it fits',
  'tree-layout': 'null is chosen for the view\'s shape (horizontal unless it is taller than wide) as the tree is drawn',
};

/** @returns {Record<string, string>} a tag's attributes, lower-cased; one with no value is "" */
function attributes(text) {
  const out = {};
  for (const m of text.matchAll(/([\w:@.-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  return out;
}

// The data-setting controls of a file, each with its starting value as the binder would read it
// (src/binder.js: checkboxes and radios booleans, numbers and ranges numbers)
function controls(file) {
  const html = fs.readFileSync(path.join(root, file), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const found = [], radios = new Map();
  for (const m of html.matchAll(/<(input|select|textarea)\b([^>]*)>/gi)) {
    const tag = m[1].toLowerCase(), a = attributes(m[2]);
    if (!('data-setting' in a)) continue;
    const key = a['data-setting'], type = tag === 'input' ? (a.type || 'text').toLowerCase() : tag;
    const control = { file, key, type, attributes: a, value: undefined, filled: false };
    if (tag === 'select') {
      const body = html.slice(m.index, html.indexOf('</select>', m.index));
      const options = [...body.matchAll(/<option\b([^>]*)>([^<]*)/gi)].map(o => ({ a: attributes(o[1]), text: o[2].trim() }));
      // Filled with the data's variables (MT.fillSelect) or the view's own choices as it opens
      control.filled = /\b(node|link)-variables\b/.test(a.class || '') || !options.length;
      const chosen = options.find(o => 'selected' in o.a) || options[0];
      control.value = chosen ? (chosen.a.value ?? chosen.text) : '';
    } else if (tag === 'textarea') {
      control.value = html.slice(m.index + m[0].length, html.indexOf('</textarea>', m.index));
    } else if (type === 'radio') {
      if (!radios.has(key)) radios.set(key, { ...control, checked: [] });
      if ('checked' in a) radios.get(key).checked.push(a.value);
      continue;
    } else if (type === 'checkbox') control.value = 'checked' in a;
    else if (type === 'number') control.value = a.value === undefined || a.value === '' ? null : Number(a.value);
    // (A range with no value starts halfway)
    else if (type === 'range') control.value = a.value !== undefined ? Number(a.value) : (Number(a.min ?? 0) + Number(a.max ?? 100)) / 2;
    else if (type === 'color') control.value = a.value ?? '#000000';
    else control.value = a.value ?? '';
    found.push(control);
  }
  radios.forEach(r => {
    const [value] = r.checked;
    found.push({ ...r, value: value === 'true' ? true : value === 'false' ? false : value });
  });
  return found;
}

const files = ['index.html', ...fs.readdirSync(path.join(root, 'components')).filter(f => f.endsWith('.html')).map(f => 'components/' + f)];
const all = files.flatMap(controls);

test('the controls are found in the page and every view', () => {
  assert.ok(all.length > 100, all.length + ' controls');
  for (const file of ['index.html', 'components/geo_map.html', 'components/network.html', 'components/phylogenetic_tree.html']) {
    assert.ok(all.some(c => c.file === file), file);
  }
});

test('every setting a control shows has a default', () => {
  const missing = all.filter(c => !Object.hasOwn(defaults, c.key)).map(c => `${c.file}: ${c.key}`);
  assert.deepStrictEqual(missing, [], 'add these to the defaults in src/default-widgets.js');
});

test('each group of radios starts with one checked', () => {
  const wrong = all.filter(c => c.type === 'radio' && c.checked.length !== 1).map(c => `${c.file}: ${c.key} (${c.checked.length} checked)`);
  assert.deepStrictEqual(wrong, []);
});

test('every control starts out showing its setting\'s default', () => {
  const wrong = all.filter(c => Object.hasOwn(defaults, c.key) && !c.filled && !SHOWN_OTHERWISE[c.key] && c.value !== defaults[c.key])
    .map(c => `${c.file}: ${c.key} starts as ${JSON.stringify(c.value)}, but its default is ${JSON.stringify(defaults[c.key])}`);
  assert.deepStrictEqual(wrong, []);
});

test('every number and range default is one its control can show (within min and max, on a step)', () => {
  const wrong = [];
  for (const c of all) {
    const value = defaults[c.key];
    if ((c.type !== 'number' && c.type !== 'range') || typeof value !== 'number') continue;
    const a = c.attributes, range = c.type === 'range';
    const min = a.min !== undefined ? Number(a.min) : range ? 0 : -Infinity, max = a.max !== undefined ? Number(a.max) : range ? 100 : Infinity;
    const step = a.step === 'any' ? 0 : Number(a.step ?? 1), steps = (value - (isFinite(min) ? min : 0)) / (step || 1);
    if (value < min || value > max || (step && Math.abs(steps - Math.round(steps)) > 1e-9)) {
      wrong.push(`${c.file}: ${c.key} defaults to ${value}, but its ${c.type} runs from ${a.min} to ${a.max} in steps of ${a.step ?? 1}`);
    }
  }
  assert.deepStrictEqual(wrong, []);
});

test('the exceptions are still settings with controls, so the list doesn\'t outlive them', () => {
  for (const key of Object.keys(SHOWN_OTHERWISE)) assert.ok(all.some(c => c.key === key), key);
});

// A real MT with a fake env, as hostile-keys.test.mjs makes one
function makeApp() {
  const env = { temp: null, session: null };
  const MT = createMT(env);
  env.temp = MT.tempSkeleton();
  env.session = { style: { widgets: { ...MT.defaultWidgets } }, data: { nodes: [], linkFields: [] }, network: { timelineNodes: [] } };
  MT.getVisibleLinks = () => [];
  MT.settings.reload = () => {};
  return { MT, env };
}
const style = widgets => ({ widgets, nodeColors: [], linkColors: [], polygonColors: [], nodeColorsTable: {}, nodeColorsTableKeys: {}, linkColorsTable: {}, linkColorsTableKeys: {} });

test('a session from before the tree\'s layout was one setting keeps the layout it chose, not the default', () => {
  const { MT, env } = makeApp();
  MT.applyStyle(style({ 'tree-layout-vertical': true, 'tree-layout-horizontal': false, 'tree-mode-smooth': 'true' }));
  assert.strictEqual(env.session.style.widgets['tree-layout'], 'vertical');
  assert.strictEqual(env.session.style.widgets['tree-mode'], 'smooth');
  // A setting of its own wins over the old ones
  MT.applyStyle(style({ 'tree-layout': 'circular', 'tree-layout-vertical': true }));
  assert.strictEqual(env.session.style.widgets['tree-layout'], 'circular');
  // With neither, the defaults (the layout chosen by the view's shape, as it draws)
  MT.applyStyle(style({}));
  assert.strictEqual(env.session.style.widgets['tree-layout'], null);
  assert.strictEqual(env.session.style.widgets['tree-mode'], 'square');
});

test('a style file from when the map\'s jitter was in degrees gets about the same distance (#530)', () => {
  const { MT, env } = makeApp();
  MT.applyStyle(style({ 'map-node-jitter': 1, 'map-projection': 'albers-usa' }));
  assert.strictEqual(env.session.style.widgets['map-node-jitter-km'], 2.35);
  assert.strictEqual(env.session.style.widgets['map-node-jitter'], undefined);
  assert.strictEqual(env.session.style.widgets['map-projection'], 'mercator');
});

// The default link color is a gray that stands apart from the default node color and reads on
// both the light and the dark background (#541): at least 3:1 against white, the bar for graphics
// (WCAG 1.4.11), and well clear of black
test('the default link color is a gray that reads on light and dark backgrounds (#541)', () => {
  const luminance = hex => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);
  const link = defaults['link-color'];
  assert.match(link, /^#[0-9a-f]{6}$/i);
  assert.ok(ratio(link, '#ffffff') >= 3, `${link} against white is ${ratio(link, '#ffffff').toFixed(2)}:1`);
  assert.ok(ratio(link, '#000000') >= 4.5, `${link} against black is ${ratio(link, '#000000').toFixed(2)}:1`);
  // Gray, so its channels are equal, and not the node color's blue
  assert.ok(new Set(link.slice(1).match(/../g)).size === 1, `${link} is not a neutral gray`);
  assert.notStrictEqual(link.toLowerCase(), defaults['node-color'].toLowerCase());
});
