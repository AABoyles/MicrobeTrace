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
  modal.fire('dialog-show');
  assert.strictEqual(field.value, 'microbetrace-graph-' + MT.today());
  assert.strictEqual(field.dataset.suggested, field.value);
  what = 'tree';
  modal.fire('dialog-show');
  assert.strictEqual(field.value, 'microbetrace-tree-' + MT.today(), 'a suggestion still in place is replaced');
});

test('defaultFilename keeps a name the user typed, and leaves out what() when it is empty', () => {
  const { MT } = loadApp();
  const field = fakeElement();
  const modal = fakeElement();
  field.closest = () => modal;
  MT.defaultFilename(field);
  modal.fire('dialog-show');
  assert.strictEqual(field.value, 'microbetrace-' + MT.today());
  field.value = 'my-network';
  modal.fire('dialog-show');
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

// Papa's own `true` pattern is not anchored with multiline, so a formula after a line break
// inside a cell would have gone through (#399)
test('toCSV escapes a formula in a cell that holds a line break', () => {
  const { MT } = loadApp();
  assert.strictEqual(MT.toCSV([{ a: '=1+1\nnext' }]), 'a\r\n"\'=1+1\nnext"');
  assert.strictEqual(MT.toCSV([{ a: '\t=1' }]), 'a\r\n"\'\t=1"');
  assert.strictEqual(MT.toCSV([{ a: '-5' }]).includes("'-5"), true);
  assert.strictEqual(MT.toCSV([{ a: 'x\n=1+1' }]), 'a\r\n"x\n=1+1"', 'only the start of the cell counts');
});

test('toCSV of no rows is an empty table', () => {
  const { MT } = loadApp();
  assert.strictEqual(MT.toCSV([]), '');
});

// A fake SVG element with the parts unparseSVG reads: its id, classes and tag, its
// descendants (each a fake element too, with the id the code reads), what it inserts, and
// matches(selector), which says whether the element matches a selector with :not (default: no),
// and closest(selector), the ancestor an @scope rule's root is looked up with (default: none)
function fakeSVG({ id = 'plot', classes = [], children = [], localName = 'svg', matches = () => false, closest = () => null } = {}) {
  const inserted = [];
  // Every descendant, at any depth, as getElementsByTagName("*") gives them
  const descendants = nodes => nodes.flatMap(n => [n, ...descendants(n.children)]);
  return {
    id,
    localName,
    classList: classes,
    matches,
    closest,
    children,
    hasChildNodes: () => children.length > 0,
    setAttribute() {},
    getElementsByTagName: () => descendants(children),
    insertBefore(el, ref) { inserted.push({ el, ref }); },
    inserted,
    // The copy unparseSVG puts its <style> in, so the one on screen is left alone (#488)
    copies: [],
    cloneNode() {
      const copy = fakeSVG({ id, classes, children, localName, matches, closest });
      this.copies.push(copy);
      return copy;
    }
  };
}

// A fake descendant of the SVG (or of its foreignObject), with its id, classes and tag
const fakeChild = (props = {}) => fakeSVG({ localName: 'g', ...props });

// The fake SVG, with the document's style sheets given. `computed` gives what
// getComputedStyle returns for the SVG ('svg'), the page's root ('root') and body ('body').
function withSheets(t, svg, sheets, computed = {}) {
  const realDocument = globalThis.document, realSerializer = globalThis.XMLSerializer;
  const realComputed = globalThis.getComputedStyle;
  t.after(() => {
    globalThis.document = realDocument;
    globalThis.XMLSerializer = realSerializer;
    globalThis.getComputedStyle = realComputed;
  });
  const root = {}, body = {};
  globalThis.document = {
    styleSheets: sheets,
    documentElement: root,
    body,
    // A <style> element that records whether it was taken out again (#389)
    createElement: () => {
      const el = { setAttribute() {}, textContent: '', removed: false, remove() { el.removed = true; } };
      return el;
    }
  };
  // The markup says whether the <style> was in the SVG when it was serialised
  globalThis.XMLSerializer = class {
    serializeToString(node) { return node.inserted.length ? '<svg><style/></svg>' : '<svg/>'; }
  };
  globalThis.getComputedStyle = el => {
    const values = el === svg ? computed.svg : el === root ? computed.root : computed.body;
    return { getPropertyValue: name => (values && values[name]) || '', ...(values || {}) };
  };
  return svg;
}

// The page's body font, as the text rule takes it (#110)
const BODY = { fontFamily: '"Open Sans", sans-serif', fontSize: '16px', fontWeight: '400', fontStyle: 'normal' };

// The CSS unparseSVG inserted into the SVG
const cssOf = svg => svg.copies[0].inserted[0].el.textContent;

test('unparseSVG copies the rules that name the SVG, and the two rules it always adds', t => {
  const { MT } = loadApp();
  const svg = withSheets(t, fakeSVG({ id: 'plot' }), [{
    cssRules: [
      { selectorText: '#plot', style: { cssText: 'fill: red;' } },
      { selectorText: '#other', style: { cssText: 'fill: blue;' } },
      { selectorText: 'body', style: { cssText: 'display: flex; padding-top: 4px;' } },
      { cssText: '@font-face {}' }
    ]
  }], { body: BODY });
  assert.strictEqual(MT.unparseSVG(svg), '<svg><style/></svg>');
  const css = cssOf(svg);
  assert.match(css, /#plot \{ fill: red; \}/);
  assert.doesNotMatch(css, /#other/);
  assert.doesNotMatch(css, /display|padding/, 'the page body\'s layout is not copied');
  assert.match(css, /text \{ font-family: "Open Sans", sans-serif; font-size: 16px; font-weight: 400; font-style: normal; \}/, 'text takes the page\'s font (#110)');
  assert.match(css, /\.nodes path\.selected \{ stroke: rgb\(255, 131, 0\); stroke-width: 4px; \}/, 'the selection rule is always there (#201)');
  assert.strictEqual(svg.copies[0].inserted[0].ref, null, 'the style goes first, and an element with no children has no reference node');
});

test('unparseSVG text rule sets only font properties', t => {
  const { MT } = loadApp();
  const svg = withSheets(t, fakeSVG(), [{ cssRules: [] }], { body: { ...BODY, display: 'flex', paddingTop: '9px', userSelect: 'none' } });
  MT.unparseSVG(svg);
  const text = cssOf(svg).split('\n')[0];
  assert.match(text, /^text \{ font-family: [^;]+; font-size: 16px; font-weight: 400; font-style: normal; \}$/);
  assert.doesNotMatch(cssOf(svg), /display|padding|user-select/);
});

test('unparseSVG skips a style sheet another origin keeps from it', t => {
  const { MT } = loadApp();
  const svg = withSheets(t, fakeSVG({ id: 'plot' }), [
    { get cssRules() { throw Object.assign(new Error('blocked'), { name: 'SecurityError' }); } },
    { cssRules: [{ selectorText: '#plot', style: { cssText: 'fill: green;' } }] }
  ], { body: BODY });
  MT.unparseSVG(svg);
  assert.match(cssOf(svg), /#plot \{ fill: green; \}/);
});

test('unparseSVG copies the rules of an element\'s class and of its descendants', t => {
  const { MT } = loadApp();
  const child = fakeChild({ id: 'n1', classes: ['node'] });
  const svg = withSheets(t, fakeSVG({ id: 'plot', classes: ['view'], children: [child] }), [{
    cssRules: [
      { selectorText: '.node', style: { cssText: 'stroke: red;' } },
      { selectorText: '.view', style: { cssText: 'fill: blue;' } },
      { selectorText: '#n1', style: { cssText: 'opacity: 0.5;' } },
      { selectorText: '#undefined', style: { cssText: 'opacity: 0.1;' } }
    ]
  }], { body: BODY });
  MT.unparseSVG(svg);
  const css = cssOf(svg);
  assert.match(css, /\.node \{ stroke: red; \}/);
  assert.match(css, /\.view \{ fill: blue; \}/);
  assert.match(css, /#n1 \{ opacity: 0.5; \}/, 'a descendant is read by its id');
  assert.doesNotMatch(css, /#undefined/, 'an element without an id matches no #undefined rule');
});

test('unparseSVG matches whole names, not substrings', t => {
  const { MT } = loadApp();
  const svg = withSheets(t, fakeSVG({ id: 'a', classes: ['node'] }), [{
    cssRules: [
      { selectorText: '.nodes', style: { cssText: 'fill: red;' } },
      { selectorText: '#ab', style: { cssText: 'fill: green;' } },
      { selectorText: '.no', style: { cssText: 'fill: blue;' } },
      { selectorText: '#a', style: { cssText: 'fill: black;' } }
    ]
  }], { body: BODY });
  MT.unparseSVG(svg);
  const css = cssOf(svg);
  // (The hard-coded .nodes path.selected rule (#201) is always there, so only .nodes { rules are checked)
  assert.doesNotMatch(css, /\.nodes \{|#ab|\.no \{/);
  assert.match(css, /#a \{ fill: black; \}/);
});

test('unparseSVG keeps only the selectors of a list that apply, and the tags it needs', t => {
  const { MT } = loadApp();
  const svg = withSheets(t, fakeSVG({ id: 'plot', children: [fakeChild({ localName: 'path', classes: ['sel'] })] }), [{
    cssRules: [
      { selectorText: '.sel, .gone', style: { cssText: 'stroke: red;' } },
      { selectorText: 'path.sel', style: { cssText: 'stroke: green;' } },
      { selectorText: 'circle', style: { cssText: 'stroke: blue;' } },
      { selectorText: '*', style: { cssText: 'stroke: pink;' } }
    ]
  }], { body: BODY });
  MT.unparseSVG(svg);
  const css = cssOf(svg);
  assert.match(css, /^\.sel \{ stroke: red; \}$/m, 'only the selector that applies is copied');
  assert.doesNotMatch(css, /gone/);
  assert.match(css, /path\.sel \{ stroke: green; \}/);
  assert.doesNotMatch(css, /circle|pink/, 'a tag that is not there, and a bare * rule, are not copied');
});

test('unparseSVG keeps grouping rules around the rules that match, and drops those with none', t => {
  const { MT } = loadApp();
  const svg = withSheets(t, fakeSVG({ id: 'plot' }), [{
    cssRules: [
      {
        cssText: '@media print { #plot { fill: red; } }', cssRules: [
          { selectorText: '#plot', style: { cssText: 'fill: red;' } },
          { selectorText: '#gone', style: { cssText: 'fill: blue;' } }
        ]
      },
      {
        cssText: '@supports (display: grid) { .gone { display: grid; } }', cssRules: [
          { selectorText: '.gone', style: { cssText: 'display: grid;' } }
        ]
      },
      {
        cssText: '@layer base { #plot { stroke: green; } }', cssRules: [
          { selectorText: '#plot', style: { cssText: 'stroke: green;' } }
        ]
      }
    ]
  }], { body: BODY });
  MT.unparseSVG(svg);
  const css = cssOf(svg);
  assert.match(css, /@media print \{\n#plot \{ fill: red; \}\n\}/);
  assert.match(css, /@layer base \{\n#plot \{ stroke: green; \}\n\}/);
  assert.doesNotMatch(css, /@supports|gone/, 'a wrapper with no matching rule is dropped');
});

test('unparseSVG resolves the custom properties the copied rules use, from the SVG or the page', t => {
  const { MT } = loadApp();
  const svg = withSheets(t, fakeSVG({ id: 'plot', classes: ['node'] }), [{
    cssRules: [
      { selectorText: '.node', style: { cssText: 'font-family: var(--bs-body-font-family);' } },
      { selectorText: '#plot', style: { cssText: 'fill: var(--mt-accent, var(--bs-link-color, red));' } },
      { selectorText: '.node', style: { cssText: 'stroke: var(--unset-here, blue);' } },
      { selectorText: '#plot', style: { cssText: 'color: var(--unused);' } }
    ]
  }], {
    body: BODY,
    root: { '--bs-body-font-family': 'Inter, sans-serif', '--bs-link-color': '#0a58ca', '--mt-accent': 'rebeccapurple' },
    svg: { '--mt-accent': 'teal' }
  });
  MT.unparseSVG(svg);
  const css = cssOf(svg);
  // The names come out in the order the copied CSS first uses them; the SVG's own value wins over the page's
  assert.match(css, /^svg \{ (?=[^}]*--bs-body-font-family: Inter, sans-serif;)(?=[^}]*--mt-accent: teal;)(?=[^}]*--bs-link-color: #0a58ca;)[^}]* \}\n/, 'the SVG\'s value wins, the page\'s fills in, and only the names used are set');
  assert.doesNotMatch(css.split('\n')[0], /--unused|--unset-here/, 'a name with no value, or none used, is not set on the svg');
  assert.match(css, /font-family: var\(--bs-body-font-family\);/, 'the rule still refers to the property the svg now defines');
});

test('unparseSVG leaves out a selector it cannot read: attributes, pseudo-elements and escapes it does not know', t => {
  const { MT } = loadApp();
  const svg = withSheets(t, fakeSVG({ id: 'plot', classes: ['table-bordered'], children: [fakeChild({ localName: 'td' })] }), [{
    cssRules: [
      { selectorText: '#plot::before', style: { cssText: 'content: "x";' } },
      { selectorText: '#plot[fill]', style: { cssText: 'fill: blue;' } },
      { selectorText: '#plot:hover', style: { cssText: 'fill: green;' } }
    ]
  }], { body: BODY });
  MT.unparseSVG(svg);
  const css = cssOf(svg);
  assert.doesNotMatch(css, /content|fill: blue/);
  assert.match(css, /#plot:hover \{ fill: green; \}/, 'a state pseudo-class is copied as it is');
});

// Bootstrap's rule for the rows of a bordered table, which leaves out the caption (#383)
const ROWS = '.table-bordered > :not(caption) > * > *';

test('unparseSVG checks a :not element by element, so a caption does not keep the rows out', t => {
  const { MT } = loadApp();
  const rule = { selectorText: ROWS, style: { cssText: 'border-width: 0 1px;' } };
  // A bordered table with a caption and a row: the row matches the rule, the caption doesn't
  const row = fakeChild({ localName: 'td', matches: sel => sel === ROWS });
  const withRow = withSheets(t, fakeSVG({ id: 'plot', children: [fakeChild({ localName: 'table', classes: ['table-bordered'], children: [fakeChild({ localName: 'caption' }), row] })] }), [{ cssRules: [rule] }], { body: BODY });
  MT.unparseSVG(withRow);
  assert.match(cssOf(withRow), /\.table-bordered > :not\(caption\) > \* > \* \{ border-width: 0 1px; \}/);

  // With only a caption in the table, no element matches, so the rule is not copied
  const captionOnly = withSheets(t, fakeSVG({ id: 'plot', children: [fakeChild({ localName: 'table', classes: ['table-bordered'], children: [fakeChild({ localName: 'caption' })] })] }), [{ cssRules: [rule] }], { body: BODY });
  MT.unparseSVG(captionOnly);
  assert.doesNotMatch(cssOf(captionOnly), /border-width/);
});

test('unparseSVG does not copy the page body\'s rules onto the body of a foreignObject', t => {
  const { MT } = loadApp();
  const svg = withSheets(t, fakeSVG({ id: 'plot', children: [fakeChild({ localName: 'body' })] }), [{
    cssRules: [{ selectorText: 'body', style: { cssText: 'display: flex; user-select: none;' } }]
  }], { body: BODY });
  MT.unparseSVG(svg);
  assert.doesNotMatch(cssOf(svg), /display: flex/, 'the page body\'s layout would lay out the wrapper (#383)');
});

test('unparseSVG follows an @import into its sheet, in its media, supports and layer (#693)', t => {
  const { MT } = loadApp();
  const svg = withSheets(t, fakeSVG({ id: 'plot' }), [{
    cssRules: [
      { styleSheet: { cssRules: [{ selectorText: '#plot', style: { cssText: 'fill: red;' } }] }, media: { mediaText: '' } },
      {
        styleSheet: { cssRules: [{ selectorText: '#plot', style: { cssText: 'fill: blue;' } }] },
        media: { mediaText: 'print' }, supportsText: '(display: grid)', layerName: 'base'
      },
      { styleSheet: { cssRules: [{ selectorText: '#plot', style: { cssText: 'fill: green;' } }] }, media: { mediaText: '' }, layerName: '' },
      { styleSheet: { cssRules: [{ selectorText: '#gone', style: { cssText: 'fill: pink;' } }] }, media: { mediaText: 'print' } },
      { styleSheet: { get cssRules() { throw new Error('another origin'); } }, media: { mediaText: '' } }
    ]
  }], { body: BODY });
  MT.unparseSVG(svg);
  const css = cssOf(svg);
  assert.match(css, /^#plot \{ fill: red; \}$/m, 'a plain @import adds its rules as they are');
  assert.match(css, /@layer base \{\n@supports \(display: grid\) \{\n@media print \{\n#plot \{ fill: blue; \}\n\}\n\}\n\}/);
  assert.match(css, /@layer \{\n#plot \{ fill: green; \}\n\}/, 'an anonymous layer stays a layer');
  assert.doesNotMatch(css, /pink|@media print \{\n\}/, 'an import with nothing that applies adds nothing');
});

test('unparseSVG unwraps an @scope the SVG is inside, and drops one it is not (#693)', t => {
  const { MT } = loadApp();
  const host = { contains: () => true };
  const svg = withSheets(t, fakeSVG({ id: 'plot', closest: s => s === '.host' ? host : null }), [{
    cssRules: [
      { cssText: '@scope (.host) { #plot { fill: red; } }', start: '.host', end: null, cssRules: [{ selectorText: '#plot', style: { cssText: 'fill: red;' } }] },
      { cssText: '@scope (.elsewhere) { #plot { fill: blue; } }', start: '.elsewhere', end: null, cssRules: [{ selectorText: '#plot', style: { cssText: 'fill: blue;' } }] },
      { cssText: '@scope (.host) to (.legend) { #plot { fill: green; } }', start: '.host', end: '.legend', cssRules: [{ selectorText: '#plot', style: { cssText: 'fill: green;' } }] }
    ]
  }], { body: BODY });
  MT.unparseSVG(svg);
  const css = cssOf(svg);
  assert.match(css, /^#plot \{ fill: red; \}$/m, 'the rule is copied without its wrapper, which would match nothing in the file');
  assert.doesNotMatch(css, /blue|\.host|\.elsewhere/, 'a scope the SVG is outside is dropped');
  assert.match(css, /@scope \(:root\) to \(\.legend\) \{\n#plot \{ fill: green; \}\n\}/, 'a lower limit is kept, from the file\'s root');
});

test('unparseSVG drops an @scope when the SVG is past its lower limit (#693)', t => {
  const { MT } = loadApp();
  const limit = {}, host = { contains: el => el === limit };
  const svg = withSheets(t, fakeSVG({ id: 'plot', closest: s => s === '.host' ? host : s === '.legend' ? limit : null }), [{
    cssRules: [
      { cssText: '@scope (.host) to (.legend) { #plot { fill: green; } }', start: '.host', end: '.legend', cssRules: [{ selectorText: '#plot', style: { cssText: 'fill: green;' } }] }
    ]
  }], { body: BODY });
  MT.unparseSVG(svg);
  assert.doesNotMatch(cssOf(svg), /green/);
});

// HIVTRACE: the network as the HIV-TRACE file format reads it
function hivNetwork() {
  const app = loadApp({ 'link-threshold': 0.05, 'link-sort-variable': 'tn93' });
  const { MT, session } = app;
  const g = session.data.graph;
  session.data.nodes = [
    { _id: 'a', index: 0, date: '2020-01-01', cluster: 0, degree: 1, visible: true },
    { _id: 'b', index: 1, date: '2020-02-01', cluster: 0, degree: 2, visible: true },
    { _id: 'c', index: 2, date: '2020-03-01', cluster: 0, degree: 1, visible: true },
    { _id: 'd', index: 3, date: '2020-04-01', cluster: 1, degree: 0, visible: true }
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
    Clusters: 1, Edges: 2, Nodes: 4, 'Sequences used to make links': 3
  });
  assert.deepStrictEqual(out['HIV Stages'], { 'A-1': 0, 'A-2': 0, 'A-3': 0, Chronic: 4, 'E-1': 0, 'E-2': 0, 'E-3': 0 });
  assert.strictEqual(out.Settings.threshold, 0.05);
  assert.deepStrictEqual(out['Directed Edges'], { Count: 0, 'Reasons for unresolved directions': {} }, 'no date field, so no reason is claimed (#413)');
});

test('exportHIVTRACE describes each node field by the type of its first value', () => {
  const { MT } = hivNetwork();
  const out = JSON.parse(MT.exportHIVTRACE()).trace_results;
  assert.deepStrictEqual(out.patient_attribute_schema._id, { label: '_id', type: MT.titleize('string') });
  assert.deepStrictEqual(out.patient_attribute_schema.index, { label: 'index', type: MT.titleize('number') });
  assert.ok(!('tn93' in out.patient_attribute_schema), 'link fields are not node attributes');
});

test('exportHIVTRACE gives the cluster sizes', () => {
  const { MT } = hivNetwork();
  const out = JSON.parse(MT.exportHIVTRACE()).trace_results;
  assert.deepStrictEqual(out['Cluster sizes'], [3], 'a singleton is no cluster (#413)');
});

test('exportHIVTRACE counts only clusters of two or more visible nodes (#413)', () => {
  const { MT, session } = hivNetwork();
  session.data.nodes[2].visible = false; // c hidden: b-c is no link, and a-b-c is two nodes
  session.data.nodes[1].visible = false; // b hidden too: a is alone
  const out = JSON.parse(MT.exportHIVTRACE()).trace_results;
  assert.strictEqual(out['Network Summary'].Clusters, 0);
  assert.deepStrictEqual(out['Cluster sizes'], []);
});

test('exportHIVTRACE derives "Missing dates" from the nodes\' dates (#413)', () => {
  const { MT, session } = hivNetwork();
  session.style.widgets['timeline-date-field'] = 'date';
  assert.deepStrictEqual(JSON.parse(MT.exportHIVTRACE()).trace_results['Directed Edges']['Reasons for unresolved directions'], {});
  delete session.data.nodes[0].date; // a has no date: a-b is missing one
  assert.deepStrictEqual(JSON.parse(MT.exportHIVTRACE()).trace_results['Directed Edges']['Reasons for unresolved directions'], { 'Missing dates': 1 });
});

test('unparseSVG serialises the SVG with its styles, and leaves the SVG as it was (#389)', t => {
  // Several views export the SVG on screen: a <style> left in it would repeat in every later export
  const { MT } = loadApp();
  const svg = withSheets(t, fakeSVG({ id: 'plot' }), [], { body: BODY });
  assert.strictEqual(MT.unparseSVG(svg), '<svg><style/></svg>', 'the styles are in the file');
  assert.strictEqual(svg.inserted.length, 0, 'nothing is put into the SVG on screen, where the CSP would block the <style> (#488)');
  assert.strictEqual(svg.copies[0].inserted.length, 1);
});

// A spreadsheet can evaluate a formula that follows leading white space, so that is escaped too (#599)
test('toCSV escapes a formula after leading white space, and reads back the same', () => {
  const { MT } = loadApp();
  assert.strictEqual(MT.toCSV([{ a: ' =cmd' }]), 'a\r\n"\' =cmd"');
  assert.strictEqual(MT.toCSV([{ a: '  +1' }]), 'a\r\n"\'  +1"');
  assert.strictEqual(MT.toCSV([{ a: '\n=1' }]), "a\r\n\"'\n=1\"");
  assert.strictEqual(MT.toCSV([{ a: 'a =1' }]), 'a\r\na =1', 'a formula in the middle is not one');
});
