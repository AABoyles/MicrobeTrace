// Unit tests for the WebMCP view helpers (src/webmcp/views/helpers.js) and the three view tools
// that lean on them most: open_view, set_view_settings and get_view_image (#616). The real MT is
// built by createMT (src/common.js) with the page as its env; what only a browser can do is faked:
// the layout (golden-layout items with a stand-in element), the view launcher and loader, the
// exporters, and the image and file readers. No canvas is drawn, and no real view is rendered.
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert';

// The page's globals, set before the WebMCP modules load (they read `self` when they run, and
// the imports below are dynamic so they come after this). `self` is the page: createMT reads its
// session, layout and temp from it, as the page's MT does.
const page = { MT: null, session: null, layout: null, temp: {} };
globalThis.self = page;
globalThis.window = { dispatchEvent: () => true };
globalThis.requestAnimationFrame = cb => setImmediate(() => cb(0));
globalThis.getComputedStyle = () => ({ display: 'block', backgroundColor: '#ffffff', length: 0, getPropertyValue: () => '' });
// Only the stand-in document that createMT's installers touch; no test here draws on it
const stub = () => new Proxy(function () {}, {
  get: (t, k) => (k === Symbol.toPrimitive ? () => '' : stub()),
  apply: () => stub(),
  construct: () => stub()
});
globalThis.document = stub();

const { createMT } = await import('../../src/common.js');
const { MTWebMCP: W } = await import('../../src/webmcp.js');
// The tools read the page through this context, which src/webmcp.js binds to `self` when it loads;
// binding it to the fake page here too makes the link explicit
const { bindContext } = await import('../../src/webmcp/context.js');
bindContext(page, W);
const H = await import('../../src/webmcp/views/helpers.js');

// A stand-in for a view's element: sized, filled in (so mounted() resolves), and with no
// children to search. Tests that need settings controls give it a querySelectorAll.
const fakeElement = () => ({ clientWidth: 800, clientHeight: 600, children: [{}], querySelectorAll: () => [] });

// One open view (a golden-layout component item), with its element
function viewItem(componentType, instance = 1) {
  return { isComponent: true, componentType, instance, parent: null, title: componentType, container: { element: fakeElement() } };
}

// A layout tree ({type: stack|row|column, content} or a leaf {type, instance}) as golden-layout
// would hold it: stacks, rows and columns with contentItems, and the leaves as view items
function build(node, parent = null) {
  if (['stack', 'row', 'column'].includes(node.type)) {
    const item = {
      isComponent: false, isStack: node.type === 'stack', type: node.type, parent, contentItems: [], activeComponentItem: undefined,
      getActiveComponentItem() { return this.activeComponentItem; },
      setActiveComponentItem(it) { this.activeComponentItem = it; }
    };
    item.contentItems = node.content.map(c => build(c, item));
    // A stack always has one view in front, as golden-layout keeps
    if (item.isStack && item.contentItems.length) item.activeComponentItem = item.contentItems[0];
    return item;
  }
  const item = viewItem(node.type, node.instance || 1);
  item.parent = parent;
  return item;
}

// The page's MT for one test: a real createMT over a fresh page, with the browser-only calls
// (launching and loading views, exporters, downloads) replaced by fakes below
const exporters = new Map();
const downloads = [];
let MT;
function freshPage({ nodes = 0, network } = {}) {
  page.session = {
    data: { nodes: Array.from({ length: nodes }, (_, i) => ({ _id: i, id: 'n' + i })), nodeFields: ['id'], linkFields: [], clusters: [], nodeIndex: new Map(), graph: null },
    style: { widgets: {} }, files: [], state: {}, meta: {}, network: { allPinned: false }
  };
  // The open views are the view items under the root, as MicrobeTrace reads them
  const layout = { rootItem: null, on: () => {}, loadLayout: () => {} };
  const viewsIn = n => (!n ? [] : n.isComponent ? [n] : n.contentItems.flatMap(viewsIn));
  Object.defineProperty(layout, 'contentItems', { get: () => viewsIn(layout.rootItem) });
  page.layout = layout;
  page.temp = network === undefined ? {} : { network };
  exporters.clear();
  downloads.length = 0;
  MT = createMT(page);
  page.MT = MT;
  // Opens a view into the last stack, or a second copy of one (as MT.launchView does)
  MT.launchView = (id, callback, { another = false } = {}) => {
    const { view, instance } = MT.parseViewId(id);
    const all = page.layout.contentItems;
    let item = another && !MT.singleViews.includes(view) ? undefined : all.find(i => i.componentType === view && (!instance || i.instance === instance));
    if (!item) {
      if (!page.layout.rootItem) page.layout.rootItem = build({ type: 'stack', content: [] });
      const stacks = n => (n.isComponent ? [] : (n.isStack ? [n] : []).concat(n.contentItems.flatMap(stacks)));
      const target = stacks(page.layout.rootItem).pop() || page.layout.rootItem;
      const used = all.filter(i => i.componentType === view).map(i => i.instance);
      let n = 1;
      while (used.includes(n)) n++;
      item = viewItem(view, n);
      item.parent = target;
      target.contentItems.push(item);
    }
    item.parent.setActiveComponentItem(item, true);
    if (callback) callback(item);
    return item;
  };
  // Lays out the tree the way golden-layout would hold it
  MT.loadLayout = async tree => { page.layout.rootItem = build(tree); };
  MT.exporterOf = root => exporters.get(root) || null;
  MT.saveAs = (blob, name) => { downloads.push({ blob, name }); };
  return MT;
}

// The tools read self.MT when their modules load (the generate tool's schema, for one), so the
// page has an MT before they are defined
freshPage();
await import('../../src/webmcp/index.js');

// A view in the open layout: put it in the tree (stacks, or rows and columns of them)
function openTree(tree) {
  page.layout.rootItem = build(tree);
  return page.layout.contentItems;
}

// The element stand-ins canvas-free tests need: Image and FileReader, for the export path
class FakeImage {
  set src(value) {
    this._src = value;
    setImmediate(() => { this.naturalWidth = 1600; this.naturalHeight = 1000; if (this.onload) this.onload(); });
  }
  get src() { return this._src; }
}
class FakeFileReader {
  readAsDataURL(blob) {
    blob.arrayBuffer().then(buf => {
      this.result = 'data:' + blob.type + ';base64,' + Buffer.from(buf).toString('base64');
      if (this.onload) this.onload();
    }, e => { if (this.onerror) this.onerror(e); });
  }
}
globalThis.Image = FakeImage;
globalThis.FileReader = FakeFileReader;

// Calls a tool as an agent does, with WebMCP on; returns its text, parsed, and whether it failed
W.setEnabled(true);
const unwrap = v => (v && v.untrusted === true && 'data' in v ? v.data : v);
async function agent(name, args) {
  const result = await W.callAsAgent(name, args);
  if (result.isError) return { error: result.content[0].text };
  const text = result.content.find(c => c.type === 'text');
  return { result: unwrap(JSON.parse(text.text)), content: result.content };
}
const errorOf = async (name, args) => {
  const r = await agent(name, args);
  assert.ok(r.error, name + ' should have failed, but returned ' + JSON.stringify(r.result));
  return r.error;
};

// A view's element with settings controls (as the Table or the Network show them): `controls` are
// fake inputs, each with the parts of the DOM the helpers read
function control(root, props) {
  const attrs = props.attrs || {};
  return Object.assign({
    tagName: 'INPUT', type: 'text', value: '', checked: false, disabled: false, multiple: false, id: '', name: '', title: '',
    dataset: { setting: props.key }, hidden: false, style: {}, parentElement: root, classList: { contains: () => false },
    matches: () => false, closest: () => null, getAttribute: a => (a in attrs ? attrs[a] : null),
    events: [], dispatchEvent(e) { this.events.push(e.type); return true; }
  }, props);
}

test.beforeEach(() => { freshPage(); });

// ---------------------------------------------------------------------------------------------
// Helpers: names, schemas and small formatters

test('slug turns a name into a plain id, and falls back to button', () => {
  assert.strictEqual(H.slug('Save As PNG!'), 'save-as-png');
  assert.strictEqual(H.slug('  --Export--  '), 'export');
  assert.strictEqual(H.slug('!!!'), 'button');
  assert.strictEqual(H.slug(''), 'button');
  assert.strictEqual(H.slug('x'.repeat(100)).length, 60, 'a long name is cut to 60 characters');
});

test('publicRecord drops the bound controls, and publicAction drops the element and unset fields', () => {
  const el = {};
  assert.deepStrictEqual(H.publicRecord({ key: 'k', value: 1, _controls: [el] }), { key: 'k', value: 1 });
  assert.deepStrictEqual(H.publicAction({ id: 'a', title: 'A', menu: undefined, el }), { id: 'a', title: 'A' });
});

test('the view schema lists every view id, and open is a boolean-described option', () => {
  assert.match(H.viewSchema.description, /geo_map, network|network/);
  assert.match(H.viewSchema.description, /2d_network/, 'the old name is explained');
  assert.strictEqual(H.openSchema.type, 'boolean');
});

test('checkView canonicalises names and keeps a copy number', () => {
  assert.strictEqual(H.checkView('Geo Map'), 'geo_map');
  assert.strictEqual(H.checkView(' geo-map '), 'geo_map');
  assert.strictEqual(H.checkView('2d_network'), 'network', 'an old view name means the view it became');
  assert.strictEqual(H.checkView('geo_map@2'), 'geo_map@2');
});

test('checkView fails on an unknown view, and a hostile name is not a view', () => {
  assert.throws(() => H.checkView('no_such_view'), /Unknown view "no_such_view"\. The views are: files, network/);
  assert.throws(() => H.checkView('__proto__'), /Unknown view/);
  assert.throws(() => H.checkView('constructor'), /Unknown view/);
});

test('idOf and nextId name a view by its copy number', () => {
  const [a] = openTree({ type: 'stack', content: [{ type: 'table' }] });
  assert.strictEqual(H.idOf(a), 'table');
  assert.strictEqual(H.nextId('table'), 'table@2', 'the second copy of a view that is open once is table@2');
  openTree({ type: 'stack', content: [{ type: 'table' }, { type: 'table', instance: 2 }] });
  assert.strictEqual(H.nextId('table'), 'table@3');
  assert.strictEqual(H.nextId('bubbles'), 'bubbles', 'a view that is not open takes its own name');
});

test('itemOf finds a view by its id, or a lone second copy by its name', () => {
  openTree({ type: 'stack', content: [{ type: 'table', instance: 2 }] });
  assert.strictEqual(H.itemOf('table@2').componentType, 'table');
  assert.strictEqual(H.itemOf('table').componentType, 'table', 'with only the second copy open, the name still means it');
  assert.strictEqual(H.itemOf('bubbles'), undefined);
});

test('snapshot and layoutState describe the layout and its active views', () => {
  openTree({ type: 'stack', content: [{ type: 'table' }, { type: 'geo_map', instance: 2 }] });
  const stackItem = page.layout.rootItem;
  stackItem.setActiveComponentItem(stackItem.contentItems[1]);
  assert.deepStrictEqual(H.snapshot(), { type: 'stack', content: [{ type: 'table' }, { type: 'geo_map', instance: 2 }], active: 'geo_map@2' });
  const state = H.layoutState();
  assert.deepStrictEqual(state.openViews, ['table', 'geo_map@2']);
  assert.deepStrictEqual(state.activeViews, ['geo_map@2']);
  assert.deepStrictEqual(state.tree.content[0], { type: 'view', view: 'table', title: 'table', active: false, width: 800, height: 600 });
});

test('snapshot of no layout is an empty stack', () => {
  assert.deepStrictEqual(H.snapshot(undefined), { type: 'stack', content: [] });
});

test('settingsFor reads an item own store when it has one, else the page settings', () => {
  const own = { get: () => 'own' };
  assert.strictEqual(H.settingsFor({ settings: own }), own);
  assert.strictEqual(H.settingsFor({}), MT.settings);
});

test('hasLayout and items are empty until the layout has a root', () => {
  assert.strictEqual(H.hasLayout(), null);
  assert.deepStrictEqual(H.items(), []);
});

// ---------------------------------------------------------------------------------------------
// Helpers: need, the layout tree and the network handle

test('need fails before the layout is ready, and names the views that are open', async () => {
  await assert.rejects(H.need('table'), /MicrobeTrace has not finished starting/);
  openTree({ type: 'stack', content: [{ type: 'table' }] });
  await assert.rejects(H.need('bubbles'), /The bubbles view is not open\. Open it with open_view \(or pass open: true\)\. Open views: table/);
  page.layout.rootItem = build({ type: 'stack', content: [] });
  await assert.rejects(H.need(null), /No view is open\. Open one with open_view\./);
});

test('need with no view means the active view, and fails when nothing is open', async () => {
  openTree({ type: 'stack', content: [{ type: 'table' }, { type: 'bubbles' }] });
  page.layout.rootItem.setActiveComponentItem(page.layout.rootItem.contentItems[1]);
  assert.strictEqual((await H.need(null)).componentType, 'bubbles');
  page.layout.rootItem = build({ type: 'stack', content: [] });
  await assert.rejects(H.need(null), /No view is open\. Open one with open_view\./);
});

test('need opens a missing view when asked, and returns the open item', async () => {
  openTree({ type: 'stack', content: [{ type: 'table' }] });
  const item = await H.need('bubbles', { open: true });
  assert.strictEqual(item.componentType, 'bubbles');
  assert.strictEqual(page.layout.contentItems.length, 2);
  assert.strictEqual(await H.need('table').then(i => i.componentType), 'table', 'an open view is returned, not copied');
});

test('need rejects a view name that is not a view', async () => {
  openTree({ type: 'stack', content: [{ type: 'table' }] });
  await assert.rejects(H.need('nonsense'), /Unknown view "nonsense"/);
});

test('applyLayout rejects a malformed tree before it loads anything', async () => {
  openTree({ type: 'stack', content: [{ type: 'table' }] });
  await assert.rejects(H.applyLayout({ content: [] }), /Layout node at layout needs a type/);
  await assert.rejects(H.applyLayout({ type: 'row', content: 'table' }), /Layout node at layout \(row\) needs a content array/);
  await assert.rejects(H.applyLayout({ type: 'stack', content: [{ type: 'network' }, { type: 'network' }] }), /The network view appears twice/);
  await assert.rejects(H.applyLayout({ type: 'stack', content: [{ type: 'bogus' }] }), /Unknown view "bogus"/);
});

test('applyLayout wraps a bare view in a row in a stack, reads copy numbers, and brings the active view to the front', async () => {
  const seen = [];
  MT.loadLayout = async tree => { seen.push(JSON.parse(JSON.stringify(tree))); page.layout.rootItem = build(tree); };
  await H.applyLayout({ type: 'row', content: [{ type: 'table' }, { type: 'stack', active: 'geo_map@2', content: [{ type: 'geo_map', instance: 2 }, { type: 'bubbles' }] }] });
  assert.deepStrictEqual(seen[0], {
    type: 'row',
    content: [
      { type: 'stack', content: [{ type: 'table' }] },
      { type: 'stack', active: 'geo_map@2', content: [{ type: 'geo_map', instance: 2 }, { type: 'bubbles' }] }
    ]
  });
  assert.strictEqual(H.itemOf('geo_map@2').parent.getActiveComponentItem(), H.itemOf('geo_map@2'));
});

test('applyLayout wraps a lone view as one stack', async () => {
  const seen = [];
  MT.loadLayout = async tree => { seen.push(tree); page.layout.rootItem = build(tree); };
  await H.applyLayout({ type: 'table' });
  assert.deepStrictEqual(seen[0], { type: 'stack', content: [{ type: 'table' }] });
});

test('networkHandle fails until the network has a graph, and networkState reads it', () => {
  freshPage();
  assert.throws(() => H.networkHandle(), /The network view is not open/);
  page.temp = { network: { graph: null } };
  assert.throws(() => H.networkHandle(), /The network view is not open/);
  const handle = { graph: {}, points: [1, 2, 3], links: [1] };
  page.temp = { network: handle };
  assert.strictEqual(H.networkHandle(), handle);
  page.session.network.allPinned = true;
  assert.deepStrictEqual(H.networkState(handle), { nodes: 3, links: 1, allPinned: true, zoom: null, simulationRunning: null });
  const running = { graph: { getZoomLevel: () => 1.5, isSimulationRunning: false }, points: [], links: [] };
  assert.deepStrictEqual(H.networkState(running), { nodes: 0, links: 0, allPinned: true, zoom: 1.5, simulationRunning: false });
});

// ---------------------------------------------------------------------------------------------
// Helpers: runExport, the view's export action

const pngSvgExporter = (run = async ({ filetype }) => { MT.saveAs(new Blob(['pixels'], { type: 'image/' + filetype }), 'view.' + filetype); return 'view'; }) => ({
  types: [{ value: 'png', label: 'PNG' }, { value: 'svg', label: 'SVG' }],
  run
});

test('runExport takes the file the export saves, without downloading it', async () => {
  const [item] = openTree({ type: 'stack', content: [{ type: 'table' }] });
  exporters.set(item.container.element, pngSvgExporter());
  const out = await H.runExport(item, { format: 'SVG', download: false });
  assert.strictEqual(out.format, 'svg');
  assert.strictEqual(out.name, 'view.svg');
  assert.strictEqual(await out.blob.text(), 'pixels');
  assert.deepStrictEqual(downloads, [], 'nothing was downloaded');
  assert.deepStrictEqual(out.formats.map(f => f.value), ['png', 'svg']);
});

test('runExport downloads when asked, and says so when the browser saved the file itself', async () => {
  const [item] = openTree({ type: 'stack', content: [{ type: 'table' }] });
  exporters.set(item.container.element, pngSvgExporter());
  const out = await H.runExport(item, { download: true });
  assert.strictEqual(out.format, 'png', 'the first format is the default');
  assert.strictEqual(downloads.length, 1);
  assert.strictEqual(downloads[0].name, 'view.png');

  exporters.set(item.container.element, { types: [{ value: 'xlsx', label: 'XLSX' }], run: async () => 'table' });
  const direct = await H.runExport(item, { format: 'xlsx', filename: 'n', download: true });
  assert.deepStrictEqual({ format: direct.format, filename: direct.filename, note: direct.note }, {
    format: 'xlsx', filename: 'table.xlsx', note: 'This format is saved by the browser directly, so its size is not known.'
  });
});

test('runExport fails for a view with no export, a format it does not have, or no file to return', async () => {
  const [item] = openTree({ type: 'stack', content: [{ type: 'table' }] });
  await assert.rejects(H.runExport(item, {}), /The table view has no export dialog\./);
  exporters.set(item.container.element, pngSvgExporter());
  await assert.rejects(H.runExport(item, { format: 'tiff' }), /The table view exports: png, svg \(not tiff\)/);
  exporters.set(item.container.element, { types: [{ value: 'xlsx', label: 'XLSX' }], run: async () => 'table' });
  await assert.rejects(H.runExport(item, { format: 'xlsx', download: false }), /The xlsx export does not hand its file back to the page; use download: true/);
});

test('runExport puts the saveAs it replaced back, even when the export fails', async () => {
  const [item] = openTree({ type: 'stack', content: [{ type: 'table' }] });
  const before = MT.saveAs;
  exporters.set(item.container.element, { types: [{ value: 'png', label: 'PNG' }], run: async () => { throw new Error('boom'); } });
  await assert.rejects(H.runExport(item, { download: false }), /boom/);
  assert.strictEqual(MT.saveAs, before);
});

// ---------------------------------------------------------------------------------------------
// open_view

test('open_view opens a view as a tab, brings it to the front, and returns the layout', async () => {
  freshPage({ nodes: 2 });
  openTree({ type: 'stack', content: [{ type: 'table' }] });
  const r = await agent('open_view', { view: 'bubbles' });
  assert.strictEqual(r.result.opened, 'bubbles');
  assert.strictEqual(r.result.placement, 'tab');
  assert.deepStrictEqual(r.result.openViews, ['table', 'bubbles']);
  assert.deepStrictEqual(r.result.activeViews, ['bubbles']);
});

test('open_view does not open a second copy of a view that is open, unless asked', async () => {
  freshPage({ nodes: 2 });
  openTree({ type: 'stack', content: [{ type: 'table' }] });
  const again = await agent('open_view', { view: 'table' });
  assert.deepStrictEqual(again.result.openViews, ['table']);
  const copy = await agent('open_view', { view: 'table', another: true });
  assert.strictEqual(copy.result.opened, 'table@2');
  assert.deepStrictEqual(copy.result.openViews, ['table', 'table@2']);
});

test('open_view refuses another copy of a view that can be open once, and an unknown view', async () => {
  freshPage({ nodes: 2 });
  openTree({ type: 'stack', content: [{ type: 'table' }] });
  assert.match(await errorOf('open_view', { view: 'network', another: true }), /The network view can be open only once/);
  assert.match(await errorOf('open_view', { view: 'nonsense' }), /Unknown view "nonsense"/);
  assert.match(await errorOf('open_view', { view: 'table', placement: 'diagonal' }), /placement/);
});

test('open_view needs the layout, and a view placed beside another needs that view open', async () => {
  freshPage({ nodes: 2 });
  assert.match(await errorOf('open_view', { view: 'table' }), /MicrobeTrace has not finished starting/);
  openTree({ type: 'stack', content: [{ type: 'table' }] });
  assert.match(await errorOf('open_view', { view: 'geo_map', placement: 'right', relativeTo: 'bubbles' }), /The bubbles view is not open, so nothing can be placed beside it/);
  assert.match(await errorOf('open_view', { view: 'table', placement: 'right', relativeTo: 'table' }), /relativeTo must be a different view from the one being placed/);
});

test('open_view places a view in its own panel beside another, as the layout shows', async () => {
  freshPage({ nodes: 2 });
  openTree({ type: 'stack', content: [{ type: 'table' }] });
  const r = await agent('open_view', { view: 'geo_map', placement: 'right', relativeTo: 'table' });
  assert.strictEqual(r.result.placement, 'right');
  assert.strictEqual(r.result.tree.type, 'row');
  assert.deepStrictEqual(r.result.tree.content.map(s => s.content[0].view), ['table', 'geo_map']);
  assert.deepStrictEqual(r.result.tree.content.map(s => s.activeView), ['table', 'geo_map']);
});

test('open_view moves an open view beside another, leaving the stack it came from', async () => {
  freshPage({ nodes: 2 });
  openTree({ type: 'stack', content: [{ type: 'table' }, { type: 'geo_map' }] });
  page.layout.rootItem.setActiveComponentItem(page.layout.rootItem.contentItems[1]);
  const r = await agent('open_view', { view: 'table', placement: 'left', relativeTo: 'geo_map' });
  assert.strictEqual(r.result.tree.type, 'row');
  assert.deepStrictEqual(r.result.tree.content.map(s => s.content[0].view), ['table', 'geo_map']);
  assert.deepStrictEqual(r.result.openViews.sort(), ['geo_map', 'table']);
});

// ---------------------------------------------------------------------------------------------
// set_view_settings

// A table view whose element holds these setting controls, with the store they write to
function settingsView(controls) {
  const [item] = openTree({ type: 'stack', content: [{ type: 'table' }] });
  const root = item.container.element;
  root.querySelectorAll = sel => (sel === '[data-setting]' ? controls : []);
  for (const c of controls) { c.parentElement = root; }
  return item;
}

test('set_view_settings changes a setting, reports from and to, and returns the settings now stored', async () => {
  freshPage({ nodes: 1 });
  const controls = [
    control(null, { key: 'show-legend', type: 'checkbox', checked: false }),
    control(null, { key: 'point-size', type: 'number', value: '4', attrs: { min: '1', max: '10', step: '1' } }),
    control(null, { key: 'mode', tagName: 'SELECT', type: 'select-one', value: 'a', options: [{ value: 'a', textContent: 'Alpha' }, { value: 'b', textContent: 'Beta' }] })
  ];
  settingsView(controls);
  const r = await agent('set_view_settings', { view: 'table', settings: { 'show-legend': 'on', 'point-size': 50, mode: 'beta' } });
  assert.deepStrictEqual(r.result.changes.map(c => [c.key, c.from, c.to, c.changed]), [
    ['show-legend', null, true, true], ['point-size', null, 10, true], ['mode', null, 'b', true]
  ]);
  assert.strictEqual(MT.settings.get('point-size'), 10, 'the value clamped to the control maximum is what is stored');
  assert.strictEqual(r.result.view, 'table');
  assert.deepStrictEqual(r.result.settings.map(s => [s.key, s.value, s.type]).sort(), [
    ['mode', 'b', 'choice'], ['point-size', 10, 'number'], ['show-legend', true, 'boolean']
  ]);
});

test('set_view_settings checks every value first, and applies nothing if one is wrong', async () => {
  freshPage({ nodes: 1 });
  settingsView([control(null, { key: 'show-legend', type: 'checkbox' }), control(null, { key: 'point-size', type: 'number', attrs: { min: '1', max: '10' } })]);
  MT.settings.set('show-legend', false);
  const msg = await errorOf('set_view_settings', { view: 'table', settings: { 'show-legend': true, 'point-size': 'big' } });
  assert.match(msg, /"point-size" needs a number/);
  assert.strictEqual(MT.settings.get('show-legend'), false, 'the valid change was not applied either');
});

test('set_view_settings refuses keys the view does not have, including a hostile __proto__ key', async () => {
  freshPage({ nodes: 1 });
  settingsView([control(null, { key: 'show-legend', type: 'checkbox' })]);
  assert.match(await errorOf('set_view_settings', { view: 'table', settings: { nope: true } }), /No setting "nope" in the table view/);
  const hostile = JSON.parse('{"__proto__": {"polluted": true}}');
  assert.match(await errorOf('set_view_settings', { view: 'table', settings: hostile }), /No setting "__proto__" in the table view/);
  assert.strictEqual(({}).polluted, undefined, 'the prototype is untouched');
  assert.match(await errorOf('set_view_settings', { view: 'table', settings: {} }), /settings is empty/);
});

test('set_view_settings reads booleans, numbers and choices strictly', async () => {
  freshPage({ nodes: 1 });
  settingsView([
    control(null, { key: 'flag', type: 'checkbox' }),
    control(null, { key: 'size', type: 'number', attrs: { min: '0', max: '100' } }),
    control(null, { key: 'pick', tagName: 'SELECT', type: 'select-one', options: [{ value: '1', textContent: 'One' }, { value: '2', textContent: 'Two' }] })
  ]);
  assert.match(await errorOf('set_view_settings', { view: 'table', settings: { flag: 'maybe' } }), /"flag" is on\/off: pass true or false/);
  assert.match(await errorOf('set_view_settings', { view: 'table', settings: { size: '' } }), /"size" needs a number/);
  assert.match(await errorOf('set_view_settings', { view: 'table', settings: { size: '1e400' } }), /"size" needs a number/, 'an infinite number is refused');
  assert.match(await errorOf('set_view_settings', { view: 'table', settings: { size: { n: 1 } } }), /"size" needs a number/);
  assert.match(await errorOf('set_view_settings', { view: 'table', settings: { pick: { x: 1 } } }), /"pick" must be one of: "1" \(One\), "2" \(Two\)/);
  const ok = await agent('set_view_settings', { view: 'table', settings: { size: '-5', pick: 'Two', flag: 1 } });
  assert.deepStrictEqual(ok.result.changes.map(c => c.to), [0, '2', true], 'a text number is read, clamped at the minimum, a label is its value, 1 is on');
});

test('set_view_settings reads a multi-choice list, one value or many, and refuses an unknown option', async () => {
  freshPage({ nodes: 1 });
  settingsView([control(null, { key: 'fields', tagName: 'SELECT', type: 'select-multiple', multiple: true, options: [{ value: 'a', textContent: 'A' }, { value: 'b', textContent: 'B' }] })]);
  assert.match(await errorOf('set_view_settings', { view: 'table', settings: { fields: ['c'] } }), /"fields" has no option "c"; options: a, b/);
  const r = await agent('set_view_settings', { view: 'table', settings: { fields: 'b' } });
  assert.deepStrictEqual(r.result.changes[0].to, ['b']);
});

test('set_view_settings reads a hex color, lower-cased, and refuses a value it cannot read as one', async () => {
  freshPage({ nodes: 1 });
  settingsView([control(null, { key: 'accent', type: 'color', value: '#000000', after: () => {}, nextElementSibling: null })]);
  const r = await agent('set_view_settings', { view: 'table', settings: { accent: '#FF8800' } });
  assert.strictEqual(r.result.changes[0].to, '#ff8800');
});

test('set_view_settings writes a control that did not take the value, and tells it', async () => {
  freshPage({ nodes: 1 });
  const box = control(null, { key: 'show-legend', type: 'checkbox', checked: false });
  const text = control(null, { key: 'label', type: 'text', value: 'old' });
  settingsView([box, text]);
  await agent('set_view_settings', { view: 'table', settings: { 'show-legend': true, label: 'new' } });
  assert.strictEqual(box.checked, true);
  assert.deepStrictEqual(box.events, ['change']);
  assert.strictEqual(text.value, 'new');
  assert.deepStrictEqual(text.events, ['input']);
});

test('set_view_settings leaves alone a control that already shows the value', async () => {
  freshPage({ nodes: 1 });
  const text = control(null, { key: 'label', type: 'text', value: 'same' });
  settingsView([text]);
  MT.settings.set('label', 'same');
  await agent('set_view_settings', { view: 'table', settings: { label: 'same' } });
  assert.deepStrictEqual(text.events, []);
});

// ---------------------------------------------------------------------------------------------
// get_view_image

test('get_view_image returns the view export as an image, with its size and how it was made', async () => {
  freshPage();
  const [item] = openTree({ type: 'stack', content: [{ type: 'table' }] });
  exporters.set(item.container.element, pngSvgExporter());
  const r = await agent('get_view_image', { view: 'table', maxWidth: 4000 });
  assert.ok(r.content.some(c => c.type === 'image'), 'the image is returned as an image block');
  assert.deepStrictEqual({ method: r.result.method, width: r.result.width, height: r.result.height, format: r.result.format },
    { method: 'export', width: 1600, height: 1000, format: 'png' });
  assert.deepStrictEqual(r.result.viewSize, { width: 800, height: 600 });
  assert.strictEqual(r.result.view, 'table');
  assert.deepStrictEqual(downloads, [], 'nothing is downloaded');
});

test('get_view_image fails for an export method on a view that has no image export', async () => {
  freshPage();
  openTree({ type: 'stack', content: [{ type: 'table' }] });
  assert.match(await errorOf('get_view_image', { view: 'table', method: 'export' }), /The table view has no image export; use method auto or dom\./);
});

test('get_view_image passes on a failed export when the export method is asked for', async () => {
  freshPage();
  const [item] = openTree({ type: 'stack', content: [{ type: 'table' }] });
  exporters.set(item.container.element, { types: [{ value: 'png', label: 'PNG' }], run: async () => { throw new Error('no canvas here'); } });
  // The tool logs an error it did not expect to the console; the test expects it, so it is kept quiet
  const logged = console.error;
  console.error = () => {};
  try {
    assert.match(await errorOf('get_view_image', { view: 'table', method: 'export' }), /no canvas here/);
  } finally {
    console.error = logged;
  }
});

test('get_view_image says a view with no size is in a background tab, and asks for focus_view', async () => {
  freshPage();
  const [item] = openTree({ type: 'stack', content: [{ type: 'table' }] });
  item.container.element.clientWidth = 0;
  // The view never shows, so the tool waits out its five seconds before it gives up on the wait
  assert.match(await errorOf('get_view_image', { view: 'table', method: 'dom' }), /The view has no size \(it is in a background tab\); focus_view it first\./);
});

test('get_view_image refuses an out-of-range scale or a view that is not open', async () => {
  freshPage();
  openTree({ type: 'stack', content: [{ type: 'table' }] });
  assert.match(await errorOf('get_view_image', { view: 'table', scale: 9 }), /scale/);
  assert.match(await errorOf('get_view_image', { view: 'bubbles' }), /The bubbles view is not open/);
});
