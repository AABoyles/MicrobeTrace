// Unit tests for the WebMCP style tools (src/webmcp/style): settings, filtering, selection,
// node and link styling, color tables and the global timeline. They run against a real MT
// (createMT, as the golden tests build it) and a real network of eight nodes, so the
// tools' logic runs for real. What needs the page (the DOM, the views and the browser's
// confirm dialog) is faked here, and each fake is named where it is made. Run with: npm test
const test = require('node:test');
const assert = require('node:assert');
const { loadApp } = require('../golden/harness.js');

// d3 is the page's library; the colour code reads it as a global
const d3 = require('d3');
globalThis.d3 = d3;

// ---------------------------------------------------------------------------------------------
// The page: a stand-in document, and the confirm dialog's answer

// A DOM element as far as the tools and the confirm dialog use it: event listeners that a
// test can fire (a click with isTrusted set), and the fields the tools read or write
function fakeElement(props = {}) {
  const listeners = new Map();
  const el = Object.assign({
    style: {}, value: '', textContent: '', dataset: {}, hidden: false, isConnected: false, tabIndex: 0,
    dispatched: [],
    addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); },
    removeEventListener(type, fn) { const l = listeners.get(type) || []; const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); },
    dispatchEvent(event) { el.dispatched.push(event.type); (listeners.get(event.type) || []).slice().forEach(fn => fn(event)); return true; },
    // A click from the user (trusted) or from a script (not trusted, as the page ignores it)
    click(trusted = true) { el.dispatchEvent({ type: 'click', isTrusted: trusted }); },
    focus() {}, setAttribute() {}, getAttribute: () => null, closest: () => null, parentElement: null
  }, props);
  return el;
}

const elements = new Map(); // what document.getElementById finds
const dialogParts = {};
const part = id => dialogParts[id] || (dialogParts[id] = fakeElement());
// The #webmcp-confirm dialog that webmcp.js builds: only its parts are needed
const confirmDialog = fakeElement({ isConnected: true, querySelector: sel => part(sel.slice(1)), append() {} });
// Controls with a data-setting attribute, which the settings tools read for their labels and ranges
let controls = [];
// Canvas stand-in for toHex: a named colour becomes its hex; an invalid one is ignored, as a browser does
const NAMED = { orange: '#ffa500', navy: '#000080', red: '#ff0000', white: '#ffffff', black: '#000000' };
const colorContext = {
  _fill: '#000000',
  set fillStyle(value) {
    const s = String(value).trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(s)) this._fill = s;
    else if (NAMED[s]) this._fill = NAMED[s];
    else if (/^rgba?\(/.test(s)) this._fill = s;
  },
  get fillStyle() { return this._fill; }
};

// What the user answers when a tool asks: 'allow', 'deny', or 'none' (the dialog is left open)
let answer = 'allow';
const modal = {
  show() {
    if (answer === 'none') return;
    setImmediate(() => part(answer === 'allow' ? 'webmcp-confirm-allow' : 'webmcp-confirm-deny').click(true));
  },
  hide() {}
};
// The confirmation dialog (MT.dialog, src/dialogs.js), answered as above
const dialog = () => modal;


// The page's controls that show a setting: a range input for link-width, with its limits
function rangeControl(key, min, max) {
  const attrs = { min: String(min), max: String(max), step: '1' };
  return fakeElement({ dataset: { setting: key }, tagName: 'INPUT', type: 'range', getAttribute: a => (a in attrs ? attrs[a] : null) });
}

// ---------------------------------------------------------------------------------------------
// The app: a real MT, with the page's functions that need the DOM or a view faked

const app = loadApp();
const { ctx, MT } = app;
// loadApp puts a stand-in document on the global scope, so the page's document is set after it
globalThis.document = {
  readyState: 'complete',
  addEventListener() {},
  body: { appendChild() {} },
  getElementById: id => elements.get(id) || null,
  querySelector: () => null,
  querySelectorAll: sel => (sel === '[data-setting]' ? controls : []),
  // The dialog's markup is made with trusted.js's html tag (#486), from a <template>: here an
  // empty one, as only the dialog's parts, found by ID above, are used
  createElement: tag => (tag === 'canvas' ? { getContext: () => colorContext } : tag === 'template' ? { content: {} } : confirmDialog),
  createTreeWalker: () => ({ nextNode: () => null })
};
globalThis.NodeFilter = { SHOW_ELEMENT: 1, SHOW_TEXT: 4 };
globalThis.getComputedStyle = el => ({ display: el.computedDisplay || 'block' });
// `self` is the page's global scope: the tools read MT, session, temp and layout from it
globalThis.self = ctx;
ctx.MT = MT;
ctx.d3 = d3;
ctx.layout = { contentItems: [] };
MT.dialog = dialog;
const { MTWebMCP: W } = require('../../src/webmcp.js');
require('../../src/webmcp/index.js');

// Functions defined by the page script (src/index.js) or the views, which the tools call.
// Each records its call so a test can check what the tool asked for.
const calls = [];
const record = name => (...args) => { calls.push([name, ...args]); };
MT.showColorTable = record('showColorTable');
MT.revealAll = record('revealAll');
MT.scrubTimeline = record('scrubTimeline');
MT.setTimelinePlaying = null; // not drawn until a test says so
// The search box (#437): the page's search runs it, so here it only records its text
MT.search = (text, options) => { calls.push(['search', text, options]); elements.get('search').value = text; };
MT.clearSearch = () => { calls.push(['clearSearch']); elements.get('search').value = ''; };
MT.sessionText = format => (format === 'hivtrace' ? '{"trace_results":{}}' : JSON.stringify(ctx.session));
MT.saveSession = async opts => { calls.push(['saveSession', opts]); return (opts.name || 'microbetrace') + '.' + (opts.format || 'microbetrace'); };
MT.loadLibrary = async () => {};
MT.views = {};

// The settings a control changes take effect at once in the app: the link filter is recomputed
// (and the views told), as index.js applyFilters does. Setting one fires 'node-visibility-change' at
// the end, which the tools wait for.
const FILTER_KEYS = ['link-prune', 'filtering-epsilon', 'link-sort-variable', 'link-threshold', 'cluster-minimum-size'];
MT.settings.subscribe(FILTER_KEYS, () => {
  MT.setLinkVisibility(true);
  MT.tagClusters();
  MT.setClusterVisibility(true);
  MT.setNodeVisibility(true);
  // The views hear this (index.js does the same, silently, then emits them together)
  MT.events.emitTogether(['cluster-visibility-change', 'link-visibility-change', 'node-visibility-change']);
});

// ---------------------------------------------------------------------------------------------
// A small network: eight nodes in four clusters, one of them a singleton (f). Within-cluster
// distances are under the link threshold of 0.05 (a-b, b-c, a-c, d-e and g-h); every other pair is 0.2.

const IDS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const STATES = ['Georgia', 'Texas', 'Georgia', 'Texas', 'Florida', 'Florida', 'Texas', 'Georgia'];
const AGES = [30, 4, 100, 22, 45, 12, 61, 8];
const DATES = ['2020-01-05', '2019-12-30', '2021-02-01', '2020-06-15', '2020-06-20', '2018-03-03', '2022-07-07', ''];
const WITHIN = [['a', 'b', 0.01], ['b', 'c', 0.02], ['a', 'c', 0.04], ['d', 'e', 0.02], ['g', 'h', 0.03]];

function freshNetwork() {
  ctx.session = MT.sessionSkeleton();
  ctx.temp = MT.tempSkeleton();
  ctx.session.state = { timeStart: '2018-01-01', timeEnd: '2022-12-31', timeTarget: '2020-06-15' };
  ctx.session.meta.anySequences = false;
  MT.session.addNodeField('state', 'age', 'date');
  IDS.forEach((id, i) => MT.session.addNode({ _id: id, state: STATES[i], age: AGES[i], date: DATES[i] }, true));
  MT.session.addLinkField('tn93');
  const n = IDS.length, tri = new Float32Array(n * (n - 1) / 2).fill(0.2);
  WITHIN.forEach(([a, b, d]) => {
    let i = IDS.indexOf(a), j = IDS.indexOf(b);
    if (i > j) [i, j] = [j, i];
    tri[i * n - i * (i + 1) / 2 + j - i - 1] = d;
  });
  ctx.session.data.graph.setDistances(IDS, tri, 'tn93', 'Genetic Distance');
  MT.settings.set('link-threshold', 0.05);
  MT.setLinkVisibility(true);
  MT.setNodeVisibility(true);
  MT.tagClusters();
  MT.setClusterVisibility(true);
  MT.setNodeVisibility(true);
}

// Sets a setting directly, as a test's starting point (the tools are what's under test)
const widget = key => ctx.session.style.widgets[key];
const selectedIds = () => ctx.session.data.nodes.filter(d => d.selected).map(d => d._id).sort();
const visibleIds = () => ctx.session.data.nodes.filter(d => d.visible).map(d => d._id).sort();

test.beforeEach(() => {
  calls.length = 0;
  answer = 'allow';
  controls = [];
  elements.clear();
  elements.set('search', fakeElement({ value: '' }));
  elements.set('timeline-play-button', fakeElement({ textContent: 'Play' }));
  elements.set('global-timeline-wrapper', fakeElement({ style: { display: '' } }));
  freshNetwork();
});

// ---------------------------------------------------------------------------------------------
// Calling tools as an agent does

// Results with text from the data come in { untrusted: true, data } (#405)
const unwrap = v => (v && v.untrusted === true && "data" in v ? v.data : v);
const call = (name, args = {}) => W.callAsAgent(name, args);
const errorOf = r => (r.isError ? r.content[0].text : null);
// The tool's result as an object; fails the test with the error if it failed
function ok(r) {
  assert.ok(!r.isError, errorOf(r));
  return unwrap(JSON.parse(r.content[0].text));
}
// The error text of a failed call
async function fails(name, args, pattern) {
  const r = await call(name, args);
  assert.ok(r.isError, name + ' should have failed, and gave ' + r.content[0].text);
  assert.match(errorOf(r), pattern, name);
  return errorOf(r);
}

// Runs a test with WebMCP on, as the agent sees it
function withEnabled(fn) {
  return async () => {
    W.setEnabled(true);
    try { await fn(); } finally { W.setEnabled(false); }
  };
}

// ---------------------------------------------------------------------------------------------
// Settings: list_settings, get_settings, set_settings

test('list_settings lists settings with their values and defaults, and filters them', withEnabled(async () => {
  const all = ok(await call('list_settings', { limit: 500 }));
  assert.ok(all.total > 100, 'only ' + all.total + ' settings');
  const threshold = all.items.find(s => s.key === 'link-threshold');
  assert.deepStrictEqual([threshold.value, threshold.default, threshold.modified, threshold.type], [0.05, 0.015, true, 'number']);

  const colors = ok(await call('list_settings', { prefix: 'node-color', limit: 500 }));
  assert.ok(colors.items.length > 3 && colors.items.every(s => s.key.startsWith('node-color')));

  const modified = ok(await call('list_settings', { modifiedOnly: true, limit: 500 }));
  assert.deepStrictEqual(modified.items.map(s => s.key), ['link-threshold']);

  const search = ok(await call('list_settings', { search: 'THRESHOLD', limit: 500 }));
  assert.ok(search.items.some(s => s.key === 'link-threshold'));

  // A control on the page says what the setting is called and where it is shown
  controls = [rangeControl('link-width', 0, 10)];
  const withControl = ok(await call('list_settings', { withControlOnly: true, limit: 500 }));
  assert.deepStrictEqual(withControl.items.map(s => s.key), ['link-width']);
  assert.deepStrictEqual([withControl.items[0].control, withControl.items[0].max], ['range', 10]);
}));

test('get_settings reads the given settings and names the unknown ones', withEnabled(async () => {
  controls = [rangeControl('link-width', 0, 10)];
  const r = ok(await call('get_settings', { keys: ['link-width', 'no-such-setting'] }));
  assert.strictEqual(r.settings['link-width'].value, 3);
  assert.strictEqual(r.settings['link-width'].control, 'range');
  assert.deepStrictEqual(r.unknown, ['no-such-setting']);
}));

test('set_settings changes settings, coerces text to the setting type, and reports what changed', withEnabled(async () => {
  const r = ok(await call('set_settings', { values: { 'link-width': '4', 'link-directed': 'true', 'node-color': 'orange', 'background-color': 'navy' } }));
  assert.strictEqual(widget('link-width'), 4);
  assert.strictEqual(widget('link-directed'), true);
  assert.strictEqual(widget('node-color'), '#ffa500', 'a CSS colour name is stored as #rrggbb');
  assert.strictEqual(widget('background-color'), '#000080');
  assert.deepStrictEqual(r.applied['link-width'], { old: 3, new: 4 });
  assert.deepStrictEqual(r.unchanged, []);
  assert.strictEqual(r.counts.nodes.total, 8);
}));

test('set_settings skips unknown keys with a warning, unless allowNew creates them', withEnabled(async () => {
  const r = ok(await call('set_settings', { values: { 'made-up-key': 1, 'link-width': 3 } }));
  assert.match(r.warnings[0], /Unknown setting "made-up-key" skipped/);
  assert.ok(!('made-up-key' in ctx.session.style.widgets));
  assert.deepStrictEqual(r.unchanged, ['link-width']);

  ok(await call('set_settings', { values: { 'made-up-key': 1 }, allowNew: true }));
  assert.strictEqual(widget('made-up-key'), 1);
}));

test('set_settings refuses bad values before changing anything', withEnabled(async () => {
  await fails('set_settings', { values: { 'link-width': 5, 'link-directed': 'maybe' } }, /link-directed: expected true or false/);
  assert.strictEqual(widget('link-width'), 3, 'a bad value must leave the others alone');
  await fails('set_settings', { values: { 'node-color': 'not a colour' } }, /Not a color/);
  await fails('set_settings', { values: { 'link-width': 'wide' } }, /link-width: expected a number/);
  await fails('set_settings', { values: {} }, /values must be an object of \{key: value\}/);
}));

test('set_settings warns when a number is outside its control', withEnabled(async () => {
  controls = [rangeControl('link-width', 0, 10)];
  const r = ok(await call('set_settings', { values: { 'link-width': 50 } }));
  assert.match(r.warnings.join(' '), /link-width 50 is above the control's maximum of 10/);
  assert.strictEqual(widget('link-width'), 50, 'the value is still set: the warning is advice');
}));

test('set_settings on a filter setting recomputes the links at once', withEnabled(async () => {
  const before = ctx.session.data.graph.visibleCount;
  ok(await call('set_settings', { values: { 'link-threshold': 0.015 } }));
  assert.ok(ctx.session.data.graph.visibleCount < before, 'a stricter threshold shows fewer links');
  assert.strictEqual(ctx.session.data.graph.visibleCount, 1);
}));

test('the settings tools need no data for settings, but the network tools do', withEnabled(async () => {
  ctx.session = MT.sessionSkeleton();
  ctx.temp = MT.tempSkeleton();
  assert.ok(ok(await call('set_settings', { values: { 'link-width': 2 } })).applied);
  await fails('reveal_all', {}, /No data is loaded/);
  freshNetwork();
}));

// ---------------------------------------------------------------------------------------------
// Filtering: get_filter_state, set_link_filter, set_cluster_minimum_size, reveal_all

test('get_filter_state reports the link filter, its values and the clusters', withEnabled(async () => {
  const r = ok(await call('get_filter_state', { bins: 4 }));
  assert.strictEqual(r.linkVariable, 'tn93');
  assert.strictEqual(r.linkThreshold, 0.05);
  assert.strictEqual(r.counts.links.total, 28);
  assert.strictEqual(r.counts.links.visible, 5);
  assert.strictEqual(r.singletons, 1);
  assert.deepStrictEqual(r.largestClusters[0], { id: 0, nodes: 3, links: 3, visible: true });
  // (The distances are stored as 32-bit floats, so compare them with a tolerance)
  assert.deepStrictEqual([r.linkValueRange.count, +r.linkValueRange.min.toFixed(6), +r.linkValueRange.max.toFixed(6)], [28, 0.01, 0.2]);
  assert.strictEqual(r.linkValueRange.histogram.length, 4);
  assert.strictEqual(r.linkValueRange.histogram.reduce((s, b) => s + b.count, 0), 28);
  assert.ok(r.numericLinkFields.some(f => f.field === 'tn93' && f.defaultThreshold === 0.015));
}));

test('get_filter_state fails with no data', withEnabled(async () => {
  ctx.session = MT.sessionSkeleton();
  await fails('get_filter_state', {}, /No data is loaded/);
  freshNetwork();
}));

test('set_link_filter sets the threshold and recomputes the visible links', withEnabled(async () => {
  const r = ok(await call('set_link_filter', { variable: 'tn93', threshold: 0.015 }));
  assert.deepStrictEqual(r.changes['link-threshold'], { old: 0.05, new: 0.015 });
  assert.strictEqual(ctx.session.data.graph.visibleCount, 1, 'only a-b (0.01) is within 0.015');
  assert.strictEqual(r.state.counts.links.visible, 1);
}));

test('set_link_filter takes prune and epsilon, and refuses a variable that is not numeric', withEnabled(async () => {
  const r = ok(await call('set_link_filter', { prune: 'none', epsilon: -6 }));
  assert.deepStrictEqual(r.changes['filtering-epsilon'], { old: -8, new: -6 });
  assert.ok(!('link-prune' in r.changes), 'pruning was already none');
  await fails('set_link_filter', { variable: 'origin' }, /Link field origin is not numeric/);
  await fails('set_link_filter', { variable: 'nonsense' }, /Unknown link field "nonsense"/);
  await fails('set_link_filter', { variable: 'None' }, /variable must be a field name, not None/);
  await fails('set_link_filter', {}, /Give at least one of variable, threshold, prune, epsilon/);
}));

test('set_cluster_minimum_size hides the smaller clusters and says how many are visible', withEnabled(async () => {
  const r = ok(await call('set_cluster_minimum_size', { size: 2 }));
  assert.deepStrictEqual([r.changed, r.old, r.new], [true, 1, 2]);
  assert.strictEqual(r.counts.clusters.visible, 3, 'the singleton f is hidden');
  assert.deepStrictEqual(visibleIds(), ['a', 'b', 'c', 'd', 'e', 'g', 'h']);
  const same = ok(await call('set_cluster_minimum_size', { size: 2 }));
  assert.strictEqual(same.changed, false);
}));

test('reveal_all asks the page to show everything, once', withEnabled(async () => {
  ok(await call('reveal_all', {}));
  assert.deepStrictEqual(calls, [['revealAll']]);
  assert.strictEqual(ok(await call('reveal_all', {})).counts.nodes.total, 8);
}));

// ---------------------------------------------------------------------------------------------
// The global timeline: set_timeline, clear_timeline, get_timeline, control_timeline_playback

test('set_timeline turns the timeline on for a date field, and reports its dates', withEnabled(async () => {
  const r = ok(await call('set_timeline', { variable: 'date' }));
  assert.strictEqual(widget('node-timeline-variable'), 'date');
  assert.strictEqual(r.active, true);
  // The page reads dates in local time (MT.parseDate), so the expected values are read the same way
  assert.strictEqual(r.start, MT.parseDate('2018-01-01').toISOString());
  assert.strictEqual(r.end, MT.parseDate('2022-12-31').toISOString());
  assert.strictEqual(r.playing, false);
  assert.strictEqual(r.barVisible, true);
}));

test('set_timeline moves the handle to a date, or to a fraction of the range, once the timeline is on', withEnabled(async () => {
  await fails('set_timeline', { date: '2020-06-15' }, /The timeline is not on/);
  ok(await call('set_timeline', { variable: 'date' }));
  ok(await call('set_timeline', { date: '2020-06-15' }));
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0][0], 'scrubTimeline');
  assert.strictEqual(calls[0][1].toISOString(), MT.parseDate('2020-06-15').toISOString());

  ok(await call('set_timeline', { position: 0.5 }));
  const start = MT.parseDate('2018-01-01').getTime(), target = MT.parseDate('2020-06-15').getTime();
  const mid = new Date(start + 0.5 * (target - start));
  assert.strictEqual(calls[1][1].getTime(), mid.getTime());
}));

// Until the timeline view draws the timeline, session.state.timeTarget is null, and set_timeline's
// position needs the drawn range. The call is refused before it changes anything (#385).
test('set_timeline with a position before the timeline is drawn says so, instead of failing inside', withEnabled(async () => {
  ctx.session.state.timeTarget = null;
  await fails('set_timeline', { variable: 'date', position: 0.5 }, /not drawn yet/);
  assert.strictEqual(widget('node-timeline-variable'), 'None');
  assert.deepStrictEqual(calls, []);
}));

test('a set_timeline call refused for the timeline changes nothing', withEnabled(async () => {
  // The timeline is on, but its range is not drawn: a position is refused and the handle does not move
  ok(await call('set_timeline', { variable: 'date' }));
  ctx.session.state.timeTarget = null;
  calls.length = 0;
  await fails('set_timeline', { position: 0.5 }, /not drawn yet/);
  assert.strictEqual(widget('node-timeline-variable'), 'date');
  assert.deepStrictEqual(calls, []);

  // A bad date is refused before the field is switched on (the timeline is drawn here)
  ctx.session.state.timeTarget = MT.parseDate('2020-06-15');
  ctx.session.state.timeStart = MT.parseDate('2018-01-01');
  ctx.session.style.widgets['node-timeline-variable'] = 'None';
  await fails('set_timeline', { variable: 'date', date: 'last tuesday' }, /Not a date: "last tuesday"/);
  assert.strictEqual(widget('node-timeline-variable'), 'None');
  assert.deepStrictEqual(calls, []);
}));

test('get_timeline reports no dates before the timeline is drawn, not 1970', withEnabled(async () => {
  ok(await call('set_timeline', { variable: 'date' }));
  // What the page holds until the timeline view draws the timeline: timeStart 0, timeTarget null
  ctx.session.state.timeStart = 0;
  ctx.session.state.timeTarget = null;
  const tl = ok(await call('get_timeline', {}));
  assert.strictEqual(tl.active, true);
  assert.deepStrictEqual([tl.start, tl.end, tl.target], [null, null, null]);
  assert.deepStrictEqual(tl.dateFields, ['date']);
}));

test('set_timeline refuses a field without two dates, a bad date, and no arguments', withEnabled(async () => {
  await fails('set_timeline', { variable: 'state' }, /Node field state has fewer than two dates\. Date-like fields: date/);
  ok(await call('set_timeline', { variable: 'date' }));
  await fails('set_timeline', { date: 'last tuesday' }, /Not a date: "last tuesday"/);
  await fails('set_timeline', {}, /Give variable, date or position/);
  assert.strictEqual(widget('node-timeline-variable'), 'date');
}));

test('clear_timeline turns the timeline off, and get_timeline describes it', withEnabled(async () => {
  ok(await call('set_timeline', { variable: 'date' }));
  const tl = ok(await call('get_timeline', {}));
  assert.deepStrictEqual(tl.dateFields, ['date']);
  assert.strictEqual(tl.variable, 'date');
  const off = ok(await call('clear_timeline', {}));
  assert.strictEqual(widget('node-timeline-variable'), 'None');
  assert.strictEqual(off.active, false);
}));

test('get_timeline needs data', withEnabled(async () => {
  ctx.session = MT.sessionSkeleton();
  await fails('get_timeline', {}, /No data is loaded/);
  freshNetwork();
}));

test('control_timeline_playback plays and pauses the drawn timeline', withEnabled(async () => {
  ok(await call('set_timeline', { variable: 'date' }));
  const played = [];
  MT.setTimelinePlaying = play => played.push(play);
  try {
    ok(await call('control_timeline_playback', { action: 'play' }));
    ok(await call('control_timeline_playback', { action: 'pause' }));
    assert.deepStrictEqual(played, [true, false]);
  } finally {
    MT.setTimelinePlaying = null;
  }
}));

// ---------------------------------------------------------------------------------------------
// Selection: select_nodes, clear_selection, get_selection, search_nodes, select_neighbors,
// select_cluster

test('select_nodes selects by ID, reports unknown IDs, and combines with the selection by mode', withEnabled(async () => {
  let r = ok(await call('select_nodes', { ids: ['a', 'b', 'zz'] }));
  assert.deepStrictEqual(selectedIds(), ['a', 'b']);
  assert.deepStrictEqual([r.matched, r.changed, r.unknownIds], [2, 2, ['zz']]);

  r = ok(await call('select_nodes', { ids: ['c'], mode: 'add' }));
  assert.deepStrictEqual(selectedIds(), ['a', 'b', 'c']);
  r = ok(await call('select_nodes', { ids: ['a'], mode: 'remove' }));
  assert.deepStrictEqual(selectedIds(), ['b', 'c']);
  r = ok(await call('select_nodes', { ids: ['b', 'd'], mode: 'toggle' }));
  assert.deepStrictEqual(selectedIds(), ['c', 'd']);
  assert.strictEqual(r.selectedCount, 2);
}));

test('select_nodes selects by filter, all, and only visible nodes', withEnabled(async () => {
  ok(await call('select_nodes', { filter: [{ field: 'state', op: 'eq', value: 'georgia' }] }));
  assert.deepStrictEqual(selectedIds(), ['a', 'c', 'h']);
  ok(await call('select_nodes', { all: true, filter: [{ field: 'age', op: 'gt', value: 20 }], match: 'all' }));
  assert.deepStrictEqual(selectedIds(), ['a', 'c', 'd', 'e', 'g']);
  ok(await call('set_cluster_minimum_size', { size: 2 }));
  ok(await call('select_nodes', { all: true, visibleOnly: true }));
  assert.strictEqual(selectedIds().includes('f'), false, 'the hidden singleton is not selected');
  assert.strictEqual(selectedIds().length, 7);
  await fails('select_nodes', {}, /Say which nodes: ids, filter \(with optional match\), or all: true/);
  await fails('select_nodes', { ids: ['x1', 'x2'] }, /None of those IDs match a node: x1, x2/);
}));

test('clear_selection deselects every node and empties the search box', withEnabled(async () => {
  ok(await call('select_nodes', { all: true }));
  elements.get('search').value = 'Georgia';
  const r = ok(await call('clear_selection', {}));
  assert.deepStrictEqual(selectedIds(), []);
  assert.strictEqual(elements.get('search').value, '');
  assert.deepStrictEqual(calls, [['clearSearch']], 'through the page\'s search, not by writing the box (#437)');
  assert.strictEqual(r.selectedCount, 0);
}));

test('get_selection lists the selected nodes, with chosen fields and paging', withEnabled(async () => {
  ok(await call('select_nodes', { ids: ['b', 'e', 'h'] }));
  assert.deepStrictEqual(ok(await call('get_selection', {})).items, ['b', 'e', 'h']);
  const paged = ok(await call('get_selection', { fields: ['_id', 'state'], offset: 1, limit: 1 }));
  assert.deepStrictEqual([paged.total, paged.returned], [3, 1]);
  assert.deepStrictEqual(paged.items, [{ _id: 'e', state: 'Florida' }]);
}));

test('search_nodes selects the nodes whose field matches, case-insensitively by default', withEnabled(async () => {
  const r = ok(await call('search_nodes', { query: 'georgia', field: 'state' }));
  assert.deepStrictEqual(selectedIds(), ['a', 'c', 'h']);
  assert.deepStrictEqual([r.field, r.matched, r.changed], ['state', 3, 3]);
  ok(await call('search_nodes', { query: 'GEORGIA', caseSensitive: true }));
  assert.deepStrictEqual(selectedIds(), [], 'no node has that exact case');
}));

test('search_nodes treats the query as a regular expression, or as plain text with literal', withEnabled(async () => {
  ok(await call('search_nodes', { query: '^t.xas$', field: 'state' }));
  assert.deepStrictEqual(selectedIds(), ['b', 'd', 'g']);
  ok(await call('search_nodes', { query: 'a.', literal: true, field: 'state' }));
  assert.deepStrictEqual(selectedIds(), [], 'the dot is a dot, so "a." matches no state');
  ok(await call('search_nodes', { query: 'ia', wholeWord: true, field: 'state', mode: 'replace' }));
  assert.deepStrictEqual(selectedIds(), [], 'whole words only: "ia" is not a word');
  await fails('search_nodes', { query: '(' }, /use literal: true for plain text/);
  await fails('search_nodes', { query: 'x', field: 'nope' }, /Unknown node field "nope"/);
}));

test('search_nodes matches numbers exactly, and can mirror the search box', withEnabled(async () => {
  ok(await call('search_nodes', { query: '30', field: 'age' }));
  assert.deepStrictEqual(selectedIds(), ['a']);
  const r = ok(await call('search_nodes', { query: 'Texas', field: 'state', mirrorSearchBox: true }));
  assert.strictEqual(r.via, 'search box');
  assert.strictEqual(elements.get('search').value, 'Texas');
  assert.deepStrictEqual(calls, [['search', 'Texas', { regex: true }]], 'through the page\'s search (#437)');
  assert.strictEqual(widget('search-field'), 'state');
  calls.length = 0;
  ok(await call('search_nodes', { query: 'a.b', literal: true, mirrorSearchBox: true }));
  assert.deepStrictEqual(calls, [['search', 'a.b', { regex: false }]], 'literal turns the regex button off');
  await fails('search_nodes', { query: 'x', mirrorSearchBox: true, mode: 'add' }, /mirrorSearchBox works in replace mode only/);
}));

test('select_neighbors expands the seeds along visible links, by depth', withEnabled(async () => {
  let r = ok(await call('select_neighbors', { ids: ['a'] }));
  assert.deepStrictEqual(selectedIds(), ['a', 'b', 'c']);
  assert.deepStrictEqual(r.nodesAtDistance, { 0: 1, 1: 2 });
  r = ok(await call('select_neighbors', { ids: ['a'], includeSeeds: false }));
  assert.deepStrictEqual(selectedIds(), ['b', 'c']);
  assert.strictEqual(r.reached, 2);
  ok(await call('select_neighbors', { ids: ['f'], depth: 3, mode: 'replace' }));
  assert.deepStrictEqual(selectedIds(), ['f'], 'a singleton has no neighbours');
}));

test('select_neighbors starts from the selection when no IDs are given', withEnabled(async () => {
  ok(await call('select_nodes', { ids: ['d'] }));
  ok(await call('select_neighbors', { mode: 'add' }));
  assert.deepStrictEqual(selectedIds(), ['d', 'e']);
  ok(await call('clear_selection', {}));
  await fails('select_neighbors', {}, /No seed nodes: pass ids or select some nodes first/);
  await fails('select_neighbors', { ids: ['q1'] }, /None of those IDs match a node: q1/);
}));

test('select_cluster selects whole clusters, by number or by a node in them', withEnabled(async () => {
  let r = ok(await call('select_cluster', { clusters: [1] }));
  assert.deepStrictEqual(selectedIds(), ['d', 'e']);
  assert.deepStrictEqual([r.matched, r.changed], [2, 2]);
  r = ok(await call('select_cluster', { nodeIds: ['h'], mode: 'add' }));
  assert.deepStrictEqual(selectedIds(), ['d', 'e', 'g', 'h']);
  // Toggle flips each node of the cluster: a, b and c were not selected, so now they are
  ok(await call('select_cluster', { clusters: [0], mode: 'toggle' }));
  assert.deepStrictEqual(selectedIds(), ['a', 'b', 'c', 'd', 'e', 'g', 'h']);
  await fails('select_cluster', {}, /Give clusters or nodeIds/);
  await fails('select_cluster', { nodeIds: ['nope'] }, /No node has the ID "nope"/);
}));

// ---------------------------------------------------------------------------------------------
// Colours: color_nodes, color_links, get_color_legend, set_palette, list_palettes, the value colours

test('color_nodes colours nodes by a field, and reports the legend', withEnabled(async () => {
  const r = ok(await call('color_nodes', { variable: 'state', color: '#ff0000' }));
  assert.strictEqual(widget('node-color-variable'), 'state');
  assert.strictEqual(widget('node-color'), '#ff0000');
  assert.deepStrictEqual(r.changes['node-color-variable'], { old: 'None', new: 'state' });
  assert.strictEqual(r.legend.variable, 'state');
  assert.strictEqual(r.legend.valueCount, 3);
  assert.deepStrictEqual(r.legend.values.map(v => [v.value, v.count]).sort(), [['Florida', 2], ['Georgia', 3], ['Texas', 3]].sort());
  // Each value gets its own palette colour (not the single colour)
  const colors = r.legend.values.map(v => v.color);
  assert.strictEqual(new Set(colors).size, 3);
  assert.ok(colors.every(c => /^#[0-9a-f]{6}$/i.test(c)));
}));

test('color_nodes colours a numeric field with a ramp, which the legend reports, and keeps codes as categories (#571)', withEnabled(async () => {
  let r = ok(await call('color_nodes', { variable: 'age', scheme: 'cividis', scale: 'log', missing: 'red' }));
  assert.strictEqual(widget('node-color-scheme'), 'cividis');
  assert.strictEqual(widget('node-color-ramp-scale'), 'log');
  assert.strictEqual(widget('node-color-missing'), '#ff0000');
  assert.deepStrictEqual(r.legend.ramp, { scheme: 'cividis', scale: 'log', domain: [4, 100], missing: '#ff0000' });
  const color = value => r.legend.values.find(v => v.value === value).color;
  assert.strictEqual(color('4'), d3.color(d3.interpolateCividis(0)).formatHex());
  assert.strictEqual(color('100'), d3.color(d3.interpolateCividis(1)).formatHex());
  // A ramp has no per-value colors to set
  await fails('set_node_value_colors', { values: [{ value: '4', color: 'red' }] }, /color ramp/);
  r = ok(await call('color_nodes', { numbers: 'categories' }));
  assert.strictEqual(r.legend.ramp, undefined);
  assert.strictEqual(new Set(r.legend.values.map(v => v.color)).size, 8);
  await fails('color_nodes', { scheme: 'rainbow' }, /"scheme" must be one of/);
  await fails('color_nodes', { scale: 'sqrt' }, /"scale" must be one of/);
}));

test('color_nodes with variable None gives every node one colour, and needs a variable or a colour', withEnabled(async () => {
  ok(await call('color_nodes', { variable: 'state' }));
  const r = ok(await call('color_nodes', { variable: 'None', color: 'orange' }));
  assert.strictEqual(widget('node-color'), '#ffa500');
  assert.strictEqual(r.legend.variable, 'None');
  assert.deepStrictEqual(r.legend.values, []);
  await fails('color_nodes', {}, /Give variable and\/or color/);
  await fails('color_nodes', { color: 'not-a-colour' }, /Not a color: "not-a-colour"/);
  await fails('color_nodes', { color: 'rgba(0, 0, 0, 0.5)' }, /Use an opaque color/);
  await fails('color_nodes', { variable: 'nope' }, /Unknown node field "nope"/);
}));

test('color_links colours links by a link field, sets transparency, and reports the link legend', withEnabled(async () => {
  const r = ok(await call('color_links', { variable: 'origin', transparency: 0.25, color: 'navy' }));
  assert.strictEqual(widget('link-color-variable'), 'origin');
  assert.strictEqual(widget('link-opacity'), 0.25);
  assert.strictEqual(widget('link-color'), '#000080');
  assert.strictEqual(r.legend.kind, 'link');
  assert.deepStrictEqual(r.legend.values.map(v => v.value), ['Genetic Distance']);
  assert.strictEqual(r.legend.values[0].count, 5, 'the link legend counts the visible links (5 of 28)');
  await fails('color_links', {}, /Give variable, color or transparency/);
  await fails('color_links', { transparency: 2 }, /must be at most 1/);
}));

test('get_color_legend lists the values with counts, sorted and paged', withEnabled(async () => {
  ok(await call('color_nodes', { variable: 'state' }));
  const byCount = ok(await call('get_color_legend', { kind: 'node' }));
  assert.strictEqual(byCount.values.length, 3);
  assert.strictEqual(byCount.values[0].count, 3, 'most first');
  const byValue = ok(await call('get_color_legend', { kind: 'node', sortBy: 'value' }));
  assert.deepStrictEqual(byValue.values.map(v => v.value), ['Florida', 'Georgia', 'Texas']);
  const paged = ok(await call('get_color_legend', { kind: 'node', sortBy: 'value', limit: 1, offset: 1 }));
  assert.deepStrictEqual([paged.returned, paged.values[0].value], [1, 'Georgia']);
  // A value's display name and the table's header title show in the legend
  ok(await call('rename_legend_value', { kind: 'node', value: 'Texas', name: 'Lone Star', title: 'Where' }));
  const named = ok(await call('get_color_legend', { kind: 'node' }));
  assert.strictEqual(named.title, 'Where');
  assert.strictEqual(named.values.find(v => v.value === 'Texas').name, 'Lone Star');
}));

test('get_color_legend reports node shapes when the shapes are set by a field', withEnabled(async () => {
  ok(await call('set_node_shape', { variable: 'state', shape: 'square' }));
  ctx.session.style.nodeSymbolsTable.state = ['symbolSquare', 'symbolCircle', 'symbolStar'];
  ctx.session.style.nodeSymbolsTableKeys.state = ['Georgia', 'Texas', 'Florida'];
  const r = ok(await call('get_color_legend', { kind: 'node' }));
  assert.strictEqual(r.shapeVariable, 'state');
  assert.deepStrictEqual(r.shapes.map(s => s.shape), ['symbolSquare', 'symbolCircle', 'symbolStar']);
}));

test('set_palette applies a scheme or colours to the colour table, and lists the schemes', withEnabled(async () => {
  const schemes = ok(await call('list_palettes', {}));
  const tableau = schemes.schemes.find(s => s.name === 'schemeTableau10');
  assert.strictEqual(tableau.colors, 10);
  assert.strictEqual(tableau.sample.length, 6);
  assert.ok(schemes.schemes.some(s => s.name === 'schemeBlues' && s.sizes.length > 0), 'a sized scheme lists its sizes');

  const r = ok(await call('set_palette', { kind: 'node', scheme: 'schemeTableau10' }));
  assert.strictEqual(r.palette.length, 10);
  assert.deepStrictEqual(ctx.session.style.nodeColors, d3.schemeTableau10.slice());
  assert.strictEqual(calls.filter(c => c[0] === 'showColorTable' && c[1] === 'node').length, 1, 'the colour table is redrawn');

  const sized = ok(await call('set_palette', { kind: 'link', scheme: 'schemeBlues', size: 4 }));
  assert.strictEqual(sized.palette.length, 4);

  const explicit = ok(await call('set_palette', { kind: 'node', colors: ['red', '#00ff00'], apply: false }));
  assert.deepStrictEqual(explicit.palette, ['#ff0000', '#00ff00']);
  assert.deepStrictEqual(ctx.session.style.nodeColors, ['#ff0000', '#00ff00']);

  await fails('set_palette', { kind: 'node', scheme: 'schemeNope' }, /Unknown scheme schemeNope/);
  await fails('set_palette', { kind: 'node' }, /Give scheme or colors/);
}));

test('set_node_value_colors gives particular values their own colour and opacity', withEnabled(async () => {
  ok(await call('color_nodes', { variable: 'state' }));
  const r = ok(await call('set_node_value_colors', { values: [{ value: 'Georgia', color: 'orange', opacity: 0.5 }] }));
  assert.strictEqual(r.applied, 1);
  const georgia = r.legend.values.find(v => v.value === 'Georgia');
  assert.strictEqual(georgia.color, '#ffa500');
  assert.strictEqual(georgia.opacity, 0.5);
  const texas = r.legend.values.find(v => v.value === 'Texas');
  assert.notStrictEqual(texas.color, '#ffa500', 'the other values keep their colours');
  assert.strictEqual(texas.opacity, 1);
}));

test('set_node_value_colors refuses unknown values, and bad colours or opacities, applying nothing', withEnabled(async () => {
  ok(await call('color_nodes', { variable: 'state' }));
  const before = ctx.session.style.nodeColorsTable.state.slice();
  await fails('set_node_value_colors', { values: [{ value: 'Georgia', color: 'red' }, { value: 'Mars', color: 'red' }] }, /No row for value "Mars"\. Values available: /);
  await fails('set_node_value_colors', { values: [{ value: 'Georgia', color: 'bogus' }] }, /Not a color/);
  await fails('set_node_value_colors', { values: [{ value: 'Georgia', opacity: 3 }] }, /must be at most 1/);
  assert.deepStrictEqual(ctx.session.style.nodeColorsTable.state, before, 'a refused edit must change nothing');
}));

test('set_node_value_colors needs the nodes to be coloured by a field, and reset restores the palette', withEnabled(async () => {
  await fails('set_node_value_colors', { values: [{ value: 'Georgia', color: 'red' }] }, /The nodes are not colored by a field/);
  ok(await call('color_nodes', { variable: 'state' }));
  ok(await call('set_node_value_colors', { values: [{ value: 'Texas', color: 'red' }] }));
  const r = ok(await call('set_node_value_colors', { values: [{ value: 'Texas', opacity: 0.2 }], reset: true }));
  const texas = r.legend.values.find(v => v.value === 'Texas');
  assert.notStrictEqual(texas.color, '#ff0000', 'reset gave Texas back its palette colour');
  assert.strictEqual(texas.opacity, 0.2);
}));

test('set_link_value_colors edits the link colour table in the same way', withEnabled(async () => {
  ok(await call('color_links', { variable: 'origin' }));
  const r = ok(await call('set_link_value_colors', { values: [{ value: 'Genetic Distance', color: '#123456' }] }));
  assert.strictEqual(r.legend.kind, 'link');
  assert.strictEqual(r.legend.values[0].color, '#123456');
  await fails('set_link_value_colors', { variable: 'origin', values: [{ value: 'nope' }] }, /No row for value "nope"/);
}));

test('rename_legend_value names a value and the table header, and clearing removes the name', withEnabled(async () => {
  ok(await call('color_nodes', { variable: 'state' }));
  let r = ok(await call('rename_legend_value', { kind: 'node', value: 'Georgia', name: 'GA' }));
  assert.strictEqual(r.values.find(v => v.value === 'Georgia').name, 'GA');
  assert.deepStrictEqual(calls.at(-1), ['showColorTable', 'node']);
  r = ok(await call('rename_legend_value', { kind: 'node', value: 'Georgia' }));
  assert.strictEqual(r.values.find(v => v.value === 'Georgia').name, null, 'omitting the name clears it');
  ok(await call('rename_legend_value', { kind: 'node', title: 'Home state' }));
  assert.strictEqual(ctx.session.style.overwrite.nodeColorHeaderTitle, 'Home state');
  await fails('rename_legend_value', { kind: 'node' }, /Give value \(with name\) and\/or title/);
  await fails('rename_legend_value', { kind: 'link', title: 'x' }, /There is no color table: color by a field first/);
}));

// ---------------------------------------------------------------------------------------------
// Node and link appearance: size_nodes, set_node_shape, label_nodes, set_node_tooltip,
// set_selected_color, set_background_color, set_link_width, label_links,
// set_link_tooltip, set_link_directed, show_panels

test('size_nodes sizes nodes by a numeric field, or with a fixed radius', withEnabled(async () => {
  const r = ok(await call('size_nodes', { variable: 'age', min: 50, max: 900 }));
  assert.strictEqual(widget('node-radius-variable'), 'age');
  assert.deepStrictEqual([widget('node-radius-min'), widget('node-radius-max')], [50, 900]);
  assert.deepStrictEqual(r.sizing.variable, 'age');
  assert.deepStrictEqual(r.warnings, []);
  const fixed = ok(await call('size_nodes', { variable: 'None', radius: 400 }));
  assert.strictEqual(widget('node-radius'), 400);
  assert.strictEqual(fixed.sizing.variable, 'None');
  await fails('size_nodes', {}, /Give variable, radius, min or max/);
  await fails('size_nodes', { min: 800, max: 100 }, /min \(800\) cannot exceed max \(100\)/);
}));

test('size_nodes warns when the field does not look numeric', withEnabled(async () => {
  const r = ok(await call('size_nodes', { variable: 'state' }));
  assert.match(r.warnings.join(' '), /Field state does not look numeric/);
}));

test('set_node_shape sets the shape for all nodes, or one per value of a field', withEnabled(async () => {
  let r = ok(await call('set_node_shape', { shape: 'square' }));
  assert.strictEqual(widget('node-symbol'), 'symbolSquare', 'a short name gets the symbol prefix');
  assert.strictEqual(r.shape, 'symbolSquare');
  r = ok(await call('set_node_shape', { shape: 'symbolStar', variable: 'state' }));
  assert.strictEqual(widget('node-symbol-variable'), 'state');
  assert.strictEqual(r.variable, 'state');
  await fails('set_node_shape', { shape: 'blob' }, /Unknown shape "blob"/);
  await fails('set_node_shape', {}, /Give shape and\/or variable/);
}));

test('label_nodes shows a field as labels with size and orientation, and hides them with None', withEnabled(async () => {
  const r = ok(await call('label_nodes', { variable: 'state', size: 14, orientation: 'Top' }));
  assert.deepStrictEqual(r.labels, { variable: 'state', size: 14, orientation: 'Top' });
  assert.strictEqual(widget('node-label-variable'), 'state');
  ok(await call('label_nodes', { variable: 'None' }));
  assert.strictEqual(widget('node-label-variable'), 'None');
  await fails('label_nodes', {}, /Give variable, size or orientation/);
}));

test('set_node_tooltip chooses up to three fields, defaults to the ID, and refuses None', withEnabled(async () => {
  let r = ok(await call('set_node_tooltip', { variables: ['state', 'age'] }));
  assert.deepStrictEqual(r.new, ['state', 'age']);
  assert.deepStrictEqual(widget('node-tooltip-variable'), ['state', 'age']);
  r = ok(await call('set_node_tooltip', { variables: [] }));
  assert.deepStrictEqual(r.new, ['_id']);
  await fails('set_node_tooltip', { variables: ['None'] }, /variable must be a field name, not None/);
  await fails('set_node_tooltip', { variables: ['state', 'age', 'date', 'id'] }, /At most 3 tooltip fields/);
}));

test('set_selected_color and set_background_color set colours and report their contrast', withEnabled(async () => {
  let r = ok(await call('set_selected_color', { color: '#abc' }));
  assert.strictEqual(widget('selected-color'), '#aabbcc');
  assert.strictEqual(r.contrast, widget('selected-color-contrast'));

  r = ok(await call('set_background_color', { color: 'black' }));
  assert.strictEqual(widget('background-color'), '#000000');
  assert.strictEqual(r.color, '#000000');
  await fails('set_background_color', { color: 'nope' }, /Not a color/);
  // "auto" goes back to following the theme (#427)
  ok(await call('set_background_color', { color: 'auto' }));
  assert.strictEqual(widget('background-color'), 'auto');
}));

test('set_link_width sets fixed or scaled widths, warns about fields that are not numeric, and checks min and max', withEnabled(async () => {
  let r = ok(await call('set_link_width', { variable: 'tn93', min: 1, max: 9 }));
  assert.strictEqual(widget('link-width-variable'), 'tn93');
  assert.deepStrictEqual([widget('link-width-min'), widget('link-width-max')], [1, 9]);
  assert.deepStrictEqual(r.warnings, []);
  r = ok(await call('set_link_width', { variable: 'origin', width: 2 }));
  assert.match(r.warnings.join(' '), /Link field origin does not look numeric/);
  assert.strictEqual(r.width.width, 2);
  // The maximum is the one set above (9), as the tool reads it from the settings
  await fails('set_link_width', { min: 30 }, /min \(30\) cannot exceed max \(9\)/);
  await fails('set_link_width', {}, /Give variable, width, min or max/);
}));

test('label_links and set_link_tooltip choose the link field shown as text and on hover', withEnabled(async () => {
  ok(await call('label_links', { variable: 'tn93' }));
  assert.strictEqual(widget('link-label-variable'), 'tn93');
  ok(await call('set_link_tooltip', { variable: 'origin' }));
  assert.strictEqual(widget('link-tooltip-variable'), 'origin');
  ok(await call('label_links', { variable: 'None' }));
  assert.strictEqual(widget('link-label-variable'), 'None');
  await fails('set_link_tooltip', { variable: 'nope' }, /Unknown link field "nope"/);
}));

test('set_link_directed shows or hides arrowheads', withEnabled(async () => {
  const r = ok(await call('set_link_directed', { directed: true }));
  assert.strictEqual(widget('link-directed'), true);
  assert.deepStrictEqual(r.changes['link-directed'], { old: false, new: true });
  ok(await call('set_link_directed', { directed: false }));
  assert.strictEqual(widget('link-directed'), false);
}));

test('show_panels shows and hides the floating panels, and reports what is displayed', withEnabled(async () => {
  // The colour table's wrapper is hidden on the page; the network summary is shown
  elements.set('node-color-table-wrapper', fakeElement({ style: { display: 'none' } }));
  elements.set('network-statistics', fakeElement({ style: {}, computedDisplay: 'block' }));
  const r = ok(await call('show_panels', { nodeColorTable: true, statistics: false }));
  assert.strictEqual(widget('node-color-table-show'), true);
  assert.strictEqual(widget('network-statistics-show'), false);
  assert.strictEqual(r.settings['network-statistics-show'], false);
  assert.strictEqual(r.displayed.nodeColorTable, false, 'a wrapper hidden with display none is not shown');
  assert.strictEqual(r.displayed.statistics, true);
  await fails('show_panels', {}, /Give at least one panel/);
}));

// ---------------------------------------------------------------------------------------------
// Whole-style reads and resets: get_style, reset_style

test('get_style summarises the styling and the two legends, and leaves out the legends when asked', withEnabled(async () => {
  ok(await call('color_nodes', { variable: 'state' }));
  const r = ok(await call('get_style', {}));
  assert.strictEqual(r.settings['node-color-variable'], 'state');
  assert.strictEqual(r.panels.nodeColorTable, true);
  assert.strictEqual(r.nodeLegend.kind, 'node');
  assert.strictEqual(r.nodeLegend.values.length, 3);
  assert.strictEqual(r.linkLegend.kind, 'link');
  assert.ok(Array.isArray(r.shapes));
  const bare = ok(await call('get_style', { legends: false }));
  assert.strictEqual(bare.nodeLegend, undefined);
  assert.ok(bare.palettes.nodeColors.length > 0);
}));

test('reset_style needs the user to allow it, and then restores the defaults', withEnabled(async () => {
  ok(await call('color_nodes', { variable: 'state', color: 'red' }));
  ok(await call('label_nodes', { variable: 'state' }));
  ok(await call('set_background_color', { color: 'black' }));
  assert.strictEqual(widget('background-color'), '#000000');

  // The user refuses: nothing is reset
  answer = 'deny';
  await fails('reset_style', { scope: 'page' }, /The user did not allow reset_style\./);
  assert.strictEqual(widget('background-color'), '#000000');

  // The user allows a page reset: only the page's settings go back
  answer = 'allow';
  const r = ok(await call('reset_style', { scope: 'page' }));
  assert.strictEqual(widget('background-color'), 'auto');
  assert.strictEqual(widget('node-color-variable'), 'state', 'node styling is kept');
  assert.deepStrictEqual(r.changes['background-color'], { old: '#000000', new: 'auto' });

  // Node styling, value colours included, go back to the defaults
  ok(await call('reset_style', { scope: 'nodes' }));
  assert.strictEqual(widget('node-color-variable'), 'None');
  assert.strictEqual(widget('node-label-variable'), 'None');
  assert.deepStrictEqual(ctx.session.style.nodeColorsTable, {});
  assert.deepStrictEqual(ctx.session.style.nodeValueNames, {});
}));

test('reset_style with no user to ask fails closed, and says why', withEnabled(async () => {
  const saved = MT.dialog;
  MT.dialog = undefined;
  try {
    await fails('reset_style', {}, /needs the user's permission, and this page cannot ask for it/);
  } finally {
    MT.dialog = saved;
  }
  assert.strictEqual(widget('node-color-variable'), 'None');
}));
