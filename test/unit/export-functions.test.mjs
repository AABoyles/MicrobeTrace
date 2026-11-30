// Unit tests for the plain-logic functions of src/export.js: file names, the export
// dialogs' wiring (against fake elements), CSV, saving a Blob, the SVG cleaning
// (unparseSVG on a fake node) and the HIVTRACE export of a small network. The
// dialogs' image path and the canvas are stubbed where they need a browser.
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { loadApp } from '../golden/harness.js';

// Papa is a bundle global on the page (src/export.js reads it bare)
const require = createRequire(import.meta.url);
globalThis.Papa = require('papaparse');

// An element with only what the export functions touch: its value, its dataset, its
// listeners and, for a select, its options
function fakeElement(props = {}) {
  const listeners = {};
  return Object.assign({
    value: '',
    dataset: {},
    listeners,
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    fire(type, detail) { (listeners[type] || []).forEach(fn => fn(detail)); }
  }, props);
}

// A dialog's field, its modal and the root that holds them, found by the selectors the
// export code uses ([name="..."] and .export-button)
function fakeRoot(fields = {}, extra = {}) {
  const modal = fakeElement();
  const named = {};
  Object.entries(fields).forEach(([name, props]) => {
    named[`[name="${name}"]`] = fakeElement(Object.assign({ closest: () => modal }, props));
  });
  const parts = Object.assign(named, { '.export-button': fakeElement({ closest: () => modal }) }, extra);
  return { modal, parts, querySelector: sel => parts[sel] || null };
}

// Makes the app's toast report to an array, and console.error quiet
function captureToasts(MT, t) {
  const errors = [], warnings = [];
  MT.toast = { error: msg => errors.push(msg), warning: msg => warnings.push(msg) };
  t.mock.method(console, 'error', () => {});
  return { errors, warnings };
}

test('cleanFilename drops the characters no file system takes and the control characters', () => {
  const { MT } = loadApp();
  assert.strictEqual(MT.cleanFilename('a/b\\c:d*e?f"g<h>i|j'), 'abcdefghij');
  assert.strictEqual(MT.cleanFilename('a\u0000b\u0007c\u001fd'), 'abcd');
  assert.strictEqual(MT.cleanFilename(42), '42');
});

test('cleanFilename strips a typed extension that will be added anyway, in any case', () => {
  const { MT } = loadApp();
  assert.strictEqual(MT.cleanFilename('figure.PNG', ['png']), 'figure');
  assert.strictEqual(MT.cleanFilename('figure.png', ['png', 'svg']), 'figure');
  assert.strictEqual(MT.cleanFilename('a.png.png', ['png']), 'a.png', 'only the last extension goes');
  assert.strictEqual(MT.cleanFilename('report .png', ['png']), 'report', 'the space before it is trimmed');
});

test('cleanFilename keeps an extension that is not one of those given', () => {
  const { MT } = loadApp();
  assert.strictEqual(MT.cleanFilename('data.csv', ['png']), 'data.csv');
  assert.strictEqual(MT.cleanFilename('data.csv'), 'data.csv');
});

test('cleanFilename removes leading dots, so a name is never hidden or a relative path', () => {
  const { MT } = loadApp();
  assert.strictEqual(MT.cleanFilename('..hidden', []), 'hidden');
  assert.strictEqual(MT.cleanFilename('...x.y', []), 'x.y');
});

test('cleanFilename falls back when nothing is left, and to a dated name by default', () => {
  const { MT } = loadApp();
  assert.strictEqual(MT.cleanFilename('  ', [], 'fallback'), 'fallback');
  assert.strictEqual(MT.cleanFilename('.png', ['png'], 'fallback'), 'fallback', 'an extension alone is nothing');
  assert.strictEqual(MT.cleanFilename(undefined), 'microbetrace-' + MT.today());
  assert.strictEqual(MT.cleanFilename('', []), 'microbetrace-' + MT.today());
});

test('defaultFilename suggests a name each time its dialog opens', () => {
  const { MT } = loadApp();
  const field = fakeElement();
  const modal = fakeElement();
  field.closest = () => modal;
  let what = 'graph';
  MT.defaultFilename(field, () => what);
  modal.fire('show.bs.modal');
  assert.strictEqual(field.value, 'microbetrace-graph-' + MT.today());
  assert.strictEqual(field.dataset.suggested, field.value);
  what = 'tree';
  modal.fire('show.bs.modal');
  assert.strictEqual(field.value, 'microbetrace-tree-' + MT.today(), 'a suggestion still in place is replaced');
});

test('defaultFilename keeps a name the user typed, and leaves out what() when it is empty', () => {
  const { MT } = loadApp();
  const field = fakeElement();
  const modal = fakeElement();
  field.closest = () => modal;
  MT.defaultFilename(field);
  modal.fire('show.bs.modal');
  assert.strictEqual(field.value, 'microbetrace-' + MT.today());
  field.value = 'my-network';
  modal.fire('show.bs.modal');
  assert.strictEqual(field.value, 'my-network');
});

test('exporterOf is null for a root that has no export dialog', () => {
  const { MT } = loadApp();
  assert.strictEqual(MT.exporterOf({}), null);
});

test('tableExport lists the file types, and its button saves the typed name with the chosen type', async t => {
  const { MT, ctx } = loadApp();
  ctx.layout = { contentItems: [] };
  const { errors } = captureToasts(MT, t);
  const saved = [];
  const root = fakeRoot({
    'export-filename': { value: 'people' },
    'export-filetype': { value: 'csv', options: [{ value: 'csv', textContent: ' CSV ' }, { value: 'xlsx', textContent: 'Spreadsheet' }] }
  });
  MT.tableExport(root, { csv: name => saved.push(['csv', name]), xlsx: name => saved.push(['xlsx', name]) });
  const exporter = MT.exporterOf(root);
  assert.deepStrictEqual(exporter.types, [{ value: 'csv', label: 'CSV' }, { value: 'xlsx', label: 'Spreadsheet' }]);
  root.parts['.export-button'].fire('click');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepStrictEqual(saved, [['csv', 'people']]);
  assert.deepStrictEqual(errors, []);
});

test('tableExport run uses the name given, else the dialog\'s field, else a name from the view', async () => {
  const { MT, ctx } = loadApp();
  const view = { componentType: 'graph', instance: 1, container: { element: { contains: () => true } } };
  ctx.layout = { contentItems: [view] };
  const root = fakeRoot({
    'export-filename': { value: '' },
    'export-filetype': { value: 'csv', options: [] }
  });
  const saved = [];
  MT.tableExport(root, { csv: name => saved.push(name) });
  const run = MT.exporterOf(root).run;
  assert.strictEqual(await run({ filetype: 'csv', filename: 'given' }), 'given');
  assert.strictEqual(await run({ filetype: 'csv', filename: undefined }), 'microbetrace-graph');
  root.parts['[name="export-filename"]'].value = 'typed';
  assert.strictEqual(await run({ filetype: 'csv', filename: undefined }), 'typed');
  assert.deepStrictEqual(saved, ['given', 'microbetrace-graph', 'typed']);
});

test('tableExport reports a format that fails with a toast, not an unhandled rejection', async t => {
  const { MT, ctx } = loadApp();
  ctx.layout = { contentItems: [] };
  const { errors } = captureToasts(MT, t);
  const root = fakeRoot({
    'export-filename': { value: 'x' },
    'export-filetype': { value: 'csv', options: [] }
  });
  MT.tableExport(root, { csv: async () => { throw new Error('boom'); } });
  root.parts['.export-button'].fire('click');
  await new Promise(resolve => setImmediate(resolve));
  assert.strictEqual(errors.length, 1);
  assert.match(errors[0], /The file couldn't be made: boom\./);
});

test('svgExport saves an SVG through unparseSVG, a named file, and calls done with the element', async () => {
  const { MT, ctx, session } = loadApp();
  ctx.layout = { contentItems: [] };
  const svg = { id: 'plot' };
  const root = fakeRoot({
    'export-filename': { value: 'plot' },
    'export-filetype': { value: 'svg', options: [{ value: 'svg', textContent: 'SVG' }] },
    'export-scale': { value: '2' },
    'export-quality': { value: '0.9' }
  }, { '.export-advanced-button': fakeElement({ dataset: { bsTarget: '#adv' } }), '#adv': fakeElement(), '.export-dimensions': fakeElement() });
  const savedBlobs = [], done = [];
  MT.unparseSVG = el => 'markup of ' + el.id;
  MT.exportBlob = (text, type, filename) => savedBlobs.push([text, type, filename]);
  session.style.widgets['background-color'] = '#fff';
  MT.svgExport(root, () => svg, { get: key => session.style.widgets[key] }, {}, el => done.push(el));
  root.parts['.export-button'].fire('click');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepStrictEqual(savedBlobs, [['markup of plot', 'image/svg+xml', 'plot.svg']]);
  assert.deepStrictEqual(done, [svg]);
});

test('svgExport makes an image at the dialog\'s scale and quality, and toasts a failure with a smaller scale hint', async t => {
  const { MT, ctx, session } = loadApp();
  ctx.layout = { contentItems: [] };
  const { errors } = captureToasts(MT, t);
  const root = fakeRoot({
    'export-filename': { value: 'pic.png' },
    'export-filetype': { value: 'png', options: [] },
    'export-scale': { value: '3' },
    'export-quality': { value: '0.5' }
  }, { '.export-advanced-button': fakeElement({ dataset: { bsTarget: '#adv' } }), '#adv': fakeElement(), '.export-dimensions': fakeElement() });
  const calls = [], saved = [];
  MT.svgImage = async (svg, options) => { calls.push(options); if (svg === 'bad') throw new Error('too big'); return 'PNG-BLOB'; };
  MT.saveImage = (blob, filename) => { saved.push([blob, filename]); return true; };
  const settings = { get: key => session.style.widgets[key] };
  session.style.widgets['background-color'] = '#123456';
  MT.svgExport(root, () => 'svg', settings);
  const exporter = MT.exporterOf(root);
  await exporter.run({ filetype: 'png', filename: undefined });
  assert.deepStrictEqual(calls, [{ scale: 3, backgroundColor: '#123456', type: 'image/png', quality: 0.5 }]);
  assert.deepStrictEqual(saved, [['PNG-BLOB', 'pic.png']]);
  await exporter.run({ filetype: 'jpeg', filename: 'x', scale: 1, quality: 1 });
  assert.deepStrictEqual(calls[1], { scale: 1, backgroundColor: '#123456', type: 'image/jpeg', quality: 1 });
  // A failure is reported in the page's words, and done still runs
  MT.svgImage = async () => { throw new Error('canvas'); };
  await exporter.run({ filetype: 'png', filename: 'y' });
  assert.deepStrictEqual(errors, ['The image could not be made (canvas). Try a smaller scale.']);
});

test('saveImage saves an image, and reports a null Blob (too large to encode) instead of throwing', t => {
  const { MT } = loadApp();
  const { errors } = captureToasts(MT, t);
  const saved = [];
  MT.saveAs = (blob, filename) => saved.push([blob, filename]);
  assert.strictEqual(MT.saveImage(null, 'big.png'), false);
  assert.match(errors[0], /too large: try a smaller scale/);
  assert.deepStrictEqual(saved, []);
  assert.strictEqual(MT.saveImage('blob', 'small.png'), true);
  assert.deepStrictEqual(saved, [['blob', 'small.png']]);
});

test('saveAs downloads a Blob through a temporary link, and revokes its URL a minute later', t => {
  const { MT } = loadApp();
  const clicks = [], revoked = [], timers = [];
  const link = { click: () => clicks.push(link.href), remove: () => clicks.push('removed') };
  const realDocument = globalThis.document, realCreate = URL.createObjectURL, realRevoke = URL.revokeObjectURL, realTimeout = globalThis.setTimeout;
  t.after(() => {
    globalThis.document = realDocument;
    URL.createObjectURL = realCreate;
    URL.revokeObjectURL = realRevoke;
    globalThis.setTimeout = realTimeout;
  });
  globalThis.document = { createElement: tag => { assert.strictEqual(tag, 'a'); return link; }, body: { appendChild: el => clicks.push(el === link ? 'appended' : 'other') } };
  URL.createObjectURL = () => 'blob:one';
  URL.revokeObjectURL = url => revoked.push(url);
  globalThis.setTimeout = (fn, ms) => timers.push([fn, ms]);
  const blob = new Blob(['x']);
  MT.saveAs(blob, 'name.csv');
  assert.strictEqual(link.download, 'name.csv');
  assert.strictEqual(link.href, 'blob:one');
  assert.deepStrictEqual(clicks, ['appended', 'blob:one', 'removed']);
  assert.deepStrictEqual(revoked, [], 'not yet: some browsers read the URL after the click');
  assert.strictEqual(timers[0][1], 60000);
  timers[0][0]();
  assert.deepStrictEqual(revoked, ['blob:one']);
});

test('exportBlob saves text as UTF-8 of the given type', async () => {
  const { MT } = loadApp();
  const saved = [];
  MT.saveAs = (blob, filename) => saved.push([blob, filename]);
  MT.exportBlob('a,b\r\n1,2', 'text/csv', 'table.csv');
  const [[blob, filename]] = saved;
  assert.strictEqual(filename, 'table.csv');
  assert.strictEqual(blob.type, 'text/csv;charset=utf-8');
  assert.strictEqual(await blob.text(), 'a,b\r\n1,2');
});

test('toCSV quotes cells with commas, quotes and newlines, and leaves plain ones alone', () => {
  const { MT } = loadApp();
  assert.strictEqual(
    MT.toCSV([{ a: 'x,y', b: 'say "hi"', c: 'l1\nl2', d: 'plain' }]),
    'a,b,c,d\r\n"x,y","say ""hi""","l1\nl2",plain'
  );
});

test('toCSV writes null and undefined as empty cells', () => {
  const { MT } = loadApp();
  assert.strictEqual(MT.toCSV([{ a: null, b: undefined, c: 0 }]), 'a,b,c\r\n,,0');
});

test('toCSV escapes formulae unless the options turn that off, and honours columns', () => {
  const { MT } = loadApp();
  assert.strictEqual(MT.toCSV([{ a: '=1+1' }]), 'a\r\n"\'=1+1"', 'a leading apostrophe, quoted');
  assert.strictEqual(MT.toCSV([{ a: '=1+1' }], { escapeFormulae: false }), 'a\r\n=1+1');
  assert.strictEqual(MT.toCSV([{ a: 1, b: 2, c: 3 }], { columns: ['c', 'a'] }), 'c,a\r\n3,1');
});

test('toCSV of no rows is an empty table', () => {
  const { MT } = loadApp();
  assert.strictEqual(MT.toCSV([]), '');
});

// A fake SVG element with the parts unparseSVG reads: its id and classes, its
// descendants (with the _id the code reads), and what it inserts into it
function fakeSVG({ id = 'plot', classes = [], children = [] } = {}) {
  const inserted = [];
  return {
    id,
    classList: classes,
    children: children.map(c => c.node),
    hasChildNodes: () => children.length > 0,
    setAttribute() {},
    getElementsByTagName: () => children.map(c => c.node),
    insertBefore(el, ref) { inserted.push({ el, ref }); },
    inserted
  };
}

// The fake SVG, with the document's style sheets given
function withSheets(t, svg, sheets) {
  const realDocument = globalThis.document, realSerializer = globalThis.XMLSerializer;
  t.after(() => {
    globalThis.document = realDocument;
    globalThis.XMLSerializer = realSerializer;
  });
  globalThis.document = {
    styleSheets: sheets,
    createElement: () => ({ setAttribute() {}, innerHTML: '' })
  };
  globalThis.XMLSerializer = class { serializeToString() { return '<svg/>'; } };
  return svg;
}

test('unparseSVG copies the rules that name the SVG, and the two rules it always adds', t => {
  const { MT } = loadApp();
  const svg = withSheets(t, fakeSVG({ id: 'plot' }), [{
    cssRules: [
      { selectorText: '#plot', cssText: '#plot { fill: red; }' },
      { selectorText: '#other', cssText: '#other { fill: blue; }' },
      { selectorText: 'body', cssText: 'body { font-family: sans; }' },
      { cssText: '@media print {}' }
    ]
  }]);
  assert.strictEqual(MT.unparseSVG(svg), '<svg/>');
  const css = svg.inserted[0].el.innerHTML;
  assert.match(css, /#plot \{ fill: red; \}/);
  assert.doesNotMatch(css, /#other/);
  assert.match(css, /text \{ font-family: sans; \}/, 'the body rule is applied to text (#110)');
  assert.match(css, /\.nodes path\.selected \{ stroke: rgb\(255, 131, 0\); stroke-width: 4px; \}/, 'the selection rule is always there (#201)');
  assert.strictEqual(svg.inserted[0].ref, null, 'the style goes first, and an element with no children has no reference node');
});

test('unparseSVG skips a style sheet another origin keeps from it', t => {
  const { MT } = loadApp();
  const svg = withSheets(t, fakeSVG({ id: 'plot' }), [
    { get cssRules() { throw Object.assign(new Error('blocked'), { name: 'SecurityError' }); } },
    { cssRules: [{ selectorText: '#plot', cssText: '#plot { fill: green; }' }] }
  ]);
  MT.unparseSVG(svg);
  assert.match(svg.inserted[0].el.innerHTML, /#plot \{ fill: green; \}/);
});

test('unparseSVG copies the rules of an element\'s class and of its descendants', { todo: 'selectorTextArr is passed to String.prototype.includes, which joins it with commas, so only a rule that contains the whole joined list is copied (src/export.js, the "Extract CSS Rules" loop); a rule for one class or id is dropped (#383)' }, t => {
  const { MT } = loadApp();
  const child = { node: { _id: 'n1', classList: ['node'] } };
  const svg = withSheets(t, fakeSVG({ id: 'plot', classes: ['view'], children: [child] }), [{
    cssRules: [
      { selectorText: '.node', cssText: '.node { stroke: red; }' },
      { selectorText: '.view', cssText: '.view { fill: blue; }' }
    ]
  }]);
  MT.unparseSVG(svg);
  const css = svg.inserted[0].el.innerHTML;
  assert.match(css, /\.node \{ stroke: red; \}/);
  assert.match(css, /\.view \{ fill: blue; \}/);
});

// HIVTRACE: the network as the HIV-TRACE file format reads it
function hivNetwork() {
  const app = loadApp({ 'link-threshold': 0.05, 'link-sort-variable': 'tn93' });
  const { MT, session } = app;
  const g = session.data.graph;
  session.data.nodes = [
    { _id: 'a', index: 0, date: '2020-01-01', cluster: 0, degree: 1 },
    { _id: 'b', index: 1, date: '2020-02-01', cluster: 0, degree: 2 },
    { _id: 'c', index: 2, date: '2020-03-01', cluster: 0, degree: 1 },
    { _id: 'd', index: 3, date: '2020-04-01', cluster: 1, degree: 0 }
  ];
  session.data.linkFields = ['tn93'];
  session.data.clusters = [
    { id: 0, nodes: 3, visible: true },
    { id: 1, nodes: 1, visible: true }
  ];
  g.addLink({ source: 'a', target: 'b', tn93: 0.01, origin: ['Genetic Distance'] });
  g.addLink({ source: 'b', target: 'c', tn93: 0.04, origin: ['Genetic Distance'] });
  // A saturated distance (Infinity) and a missing one (NaN) are not within the threshold, so no edge
  g.addLink({ source: 'a', target: 'd', tn93: Infinity, origin: ['Genetic Distance'] });
  g.addLink({ source: 'c', target: 'd', tn93: NaN, origin: ['Genetic Distance'] });
  MT.setLinkVisibility(true);
  return app;
}

test('exportHIVTRACE writes the visible links and nodes with their indices and lengths', () => {
  const { MT } = hivNetwork();
  const out = JSON.parse(MT.exportHIVTRACE()).trace_results;
  assert.strictEqual(out.Edges.length, 2);
  const ab = out.Edges.find(e => e.sequences.join('-') === 'a-b');
  assert.deepStrictEqual(ab, { attributes: ['BULK'], directed: false, length: 0.01, removed: false, sequences: ['a', 'b'], source: 0, support: 0, target: 1 });
  const bc = out.Edges.find(e => e.sequences.join('-') === 'b-c');
  assert.deepStrictEqual([bc.source, bc.target, bc.length], [1, 2, 0.04]);
  assert.deepStrictEqual(out.Nodes.map(n => [n.id, n.cluster]), [['a', 0], ['b', 0], ['c', 0], ['d', 1]]);
  assert.strictEqual(out.Nodes[0].patient_attributes._id, 'a');
});

test('exportHIVTRACE summarises the network and its settings', () => {
  const { MT } = hivNetwork();
  const out = JSON.parse(MT.exportHIVTRACE()).trace_results;
  assert.deepStrictEqual(out['Network Summary'], {
    Clusters: 2, Edges: 2, Nodes: 4, 'Sequences used to make links': 3
  });
  assert.deepStrictEqual(out['HIV Stages'], { 'A-1': 0, 'A-2': 0, 'A-3': 0, Chronic: 4, 'E-1': 0, 'E-2': 0, 'E-3': 0 });
  assert.strictEqual(out.Settings.threshold, 0.05);
  assert.deepStrictEqual(out['Directed Edges'], { Count: 0, 'Reasons for unresolved directions': { 'Missing dates': 2 } });
});

test('exportHIVTRACE describes each node field by the type of its first value', () => {
  const { MT } = hivNetwork();
  const out = JSON.parse(MT.exportHIVTRACE()).trace_results;
  assert.deepStrictEqual(out.patient_attribute_schema._id, { label: '_id', type: MT.titleize('string') });
  assert.deepStrictEqual(out.patient_attribute_schema.index, { label: 'index', type: MT.titleize('number') });
  assert.ok(!('tn93' in out.patient_attribute_schema), 'link fields are not node attributes');
});

test('exportHIVTRACE gives the cluster sizes', { todo: 'clusters are numbered and counted with `nodes` (MT.tagClusters), but exportHIVTRACE reads `size`, so every cluster size is null (src/export.js, "Cluster sizes", #382)' }, () => {
  const { MT } = hivNetwork();
  const out = JSON.parse(MT.exportHIVTRACE()).trace_results;
  assert.deepStrictEqual(out['Cluster sizes'], [3, 1]);
});
