// Unit tests for the WebMCP session tools (src/webmcp/session): adding and changing the pending
// files, launching a network, the demo, opening and saving sessions, stashes, autostash and the
// loading options. They run against a real MT (createMT, as the golden tests build it), with the
// session code, the parsers and the session format real. What needs the page is faked here and
// named where it is made: the Files view (a DOM view), the views and layout, the session loader
// the page runs after a file opens, fetch for the demo files, and the browser's confirm dialog.
// Run with: npm test
const test = require('node:test');
const assert = require('node:assert');
const { loadApp } = require('../golden/harness.js');
const { makeZip } = require('../../src/zip.js');
const { db } = require('../../src/db.js');

// d3 and the page's libraries are read as globals by the colour and table code
const d3 = require('d3');
globalThis.d3 = d3;

// ---------------------------------------------------------------------------------------------
// The app: a real MT. loadApp puts a stand-in document on the global scope, so the page's
// document is set after it.

const app = loadApp();
const { ctx, MT } = app;
globalThis.self = ctx;
ctx.MT = MT;
ctx.d3 = d3;
ctx.layout = { contentItems: [] };
ctx.temp = MT.tempSkeleton();
ctx.session = MT.sessionSkeleton();

// A DOM element as far as the tools and the confirm dialog use it: listeners a test can fire
function fakeElement(props = {}) {
  const listeners = new Map();
  const el = Object.assign({
    style: {}, value: '', textContent: '', dataset: {}, hidden: false, isConnected: false, tabIndex: 0,
    addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); },
    removeEventListener(type, fn) { const l = listeners.get(type) || []; const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); },
    dispatchEvent(event) { (listeners.get(event.type) || []).slice().forEach(fn => fn(event)); return true; },
    // A click from the user (trusted) or from a script (not trusted, which the page ignores)
    click(trusted = true) { el.dispatchEvent({ type: 'click', isTrusted: trusted }); },
    focus() {}, setAttribute() {}, getAttribute: () => null, closest: () => null, parentElement: null
  }, props);
  return el;
}

const elements = new Map();
const dialogParts = {};
const part = id => dialogParts[id] || (dialogParts[id] = fakeElement());
const confirmDialog = fakeElement({ isConnected: true, querySelector: sel => part(sel.slice(1)), append() {} });
const colorContext = { _fill: '#000000', set fillStyle(v) { if (/^#[0-9a-f]{6}$/i.test(String(v))) this._fill = String(v).toLowerCase(); }, get fillStyle() { return this._fill; } };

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
MT.dialog = () => modal;

globalThis.document = {
  readyState: 'complete',
  addEventListener() {},
  body: { appendChild() {} },
  getElementById: id => elements.get(id) || null,
  querySelector: () => null,
  querySelectorAll: () => [],
  // The dialog's markup is made with trusted.js's html tag (#486), from a <template>: here an
  // empty one, as only the dialog's parts, found by ID above, are used
  createElement: tag => (tag === 'canvas' ? { getContext: () => colorContext } : tag === 'template' ? { content: {} } : confirmDialog),
  createTreeWalker: () => ({ nextNode: () => null })
};
globalThis.NodeFilter = { SHOW_ELEMENT: 1, SHOW_TEXT: 4 };

// The page's demo files, served from memory: fetch returns them as a browser would
const DEMO = {
  'demo/Demo_outbreak_session.microbetrace': null, // set below
  'demo/Demo_outbreak_EdgeList.csv': 'source,target,tn93\na,b,0.01\nb,c,0.02\n',
  'demo/Demo_outbreak_NodeList.csv': 'id,state,age\na,Georgia,30\nb,Texas,4\nc,Georgia,100\n',
  'demo/Demo_outbreak_Sequences.fas': '>a\nACGT\n>b\nACGA\n'
};
globalThis.fetch = async url => {
  if (!(url in DEMO)) return { ok: false, status: 404, text: async () => '', json: async () => { throw new Error('404'); } };
  return { ok: true, status: 200, text: async () => DEMO[url], json: async () => JSON.parse(DEMO[url]) };
};

// ---------------------------------------------------------------------------------------------
// The Files view, faked: it keeps the pending files in the session, as the real view does, and
// reads a file's columns from its header row. Its launch builds the nodes from the node and
// FASTA files (the real view builds links as well).

const DEFAULT_ALIGNER = { match: 1, mismatch: -1, gapOpen: -5, gapExtend: -2, band: 100 };
const aligner = Object.assign({}, DEFAULT_ALIGNER);
const parseHeaders = text => (text || '').split('\n')[0].split(',').map(h => h.trim()).filter(Boolean);

function fakeView() {
  const files = () => ctx.session.files;
  const find = name => files().find(f => f.name === name);
  const publicFile = f => ({ name: f.name, extension: f.extension, format: f.format, field1: f.field1, field2: f.field2, field3: f.field3, headers: f.headers });
  const view = {
    list: () => files().map(publicFile),
    problems: () => files().filter(f => f.problem).map(f => ({ name: f.name, problem: f.problem })),
    canLaunch() { return files().length > 0 && !this.problems().length; },
    add({ name, contents, extension, format }) {
      const headers = extension === 'xlsx' ? ['id', 'state'] : parseHeaders(contents);
      const guessed = extension === 'fas' || extension === 'fasta' ? 'fasta' : extension === 'nwk' ? 'newick'
        : headers.includes('source') ? 'link' : 'node';
      const f = { name: MT.escape(name), extension, format: format || guessed, contents, headers };
      if (f.format === 'link') Object.assign(f, { field1: headers.includes('source') ? 'source' : headers[0], field2: headers.includes('target') ? 'target' : headers[1] });
      if (f.format === 'node') Object.assign(f, { field1: headers[0], field2: headers.includes('sequence') ? 'sequence' : 'None' });
      if (contents === '') f.problem = 'The file is empty';
      files().push(f);
      return { name: f.name, format: f.format, headers };
    },
    remove(name) {
      const i = files().findIndex(f => f.name === name);
      if (i < 0) return false;
      files().splice(i, 1);
      return true;
    },
    update(name, fields) {
      const f = find(name);
      Object.keys(fields).forEach(k => { if (fields[k] !== undefined) f[k] = fields[k]; });
    },
    reorder(names) {
      ctx.session.files = names.map(n => find(n)).concat(files().filter(f => !names.includes(f.name)));
    },
    generate(count) {
      files().push({ name: 'generated-' + count + '.fasta', extension: 'fasta', format: 'fasta', contents: '>g1\nACGT\n', headers: [] });
    },
    auditSequences(data, checks = {}) {
      const out = [];
      data.forEach(d => {
        if (checks.empty !== false && !d.seq) out.push({ id: d.id, problem: 'empty' });
        else if (checks.RNA !== false && /U/i.test(d.seq)) out.push({ id: d.id, problem: 'RNA' });
      });
      return out;
    },
    aligner(set) { if (set) Object.assign(aligner, set); return Object.assign({}, aligner); },
    refresh() {},
    launch() {
      if (!this.canLaunch()) return false;
      MT.session.discardData();
      files().forEach(f => {
        if (f.format === 'node') {
          const [header, ...rows] = f.contents.split('\n').filter(Boolean);
          const names = header.split(',').map(h => h.trim());
          names.forEach(n => MT.session.addNodeField(n));
          rows.forEach(line => {
            const cells = line.split(',');
            const node = {};
            names.forEach((n, i) => { node[n] = i === 0 ? cells[0] : cells[i]; });
            node._id = node[f.field1];
            MT.session.addNode(node, true);
          });
        } else if (f.format === 'fasta') {
          f.contents.split('\n').forEach((line, i, all) => {
            if (line.startsWith('>')) MT.session.addNode({ _id: line.slice(1), seq: (all[i + 1] || '').trim() }, true);
          });
        }
      });
      MT.events.emit('session-loaded');
      return true;
    }
  };
  return view;
}

// The views and the reset the page runs. A reset starts a new session and opens a new Files view.
const calls = [];
const record = name => (...args) => { calls.push([name, ...args]); };
MT.launchView = name => { calls.push(['launchView', name]); if (name === 'files') MT.filesView = fakeView(); };
MT.reset = () => {
  calls.push(['reset']);
  ctx.session = MT.sessionSkeleton();
  ctx.temp = MT.tempSkeleton();
  MT.filesView = fakeView();
};
MT.sessionText = format => (format === 'hivtrace' ? '{"trace_results":{}}' : JSON.stringify(ctx.session));
MT.saveSession = async opts => { calls.push(['saveSession', opts]); return (opts.name || 'microbetrace') + '.' + (opts.format || 'microbetrace'); };
MT.loadLibrary = async name => { calls.push(['loadLibrary', name]); };
// HIV-TRACE output is converted into a session by the page, which then announces the load
MT.applyHIVTrace = data => { calls.push(['applyHIVTrace', data]); MT.events.emit('session-loaded'); };
MT.scrubTimeline = record('scrubTimeline');
MT.showColorTable = record('showColorTable');
MT.revealAll = record('revealAll');
MT.manifest = { version: '9.9.9' };

// Loading a session: the page replaces the session with the file's, and then says so. The stub
// does the same with the session code (restoreData), so the file's nodes and links are real.
let failNextLoad = null;
MT.applySession = saved => {
  calls.push(['applySession', saved.files ? saved.files.length : 0]);
  if (failNextLoad) { const text = failNextLoad; failNextLoad = null; MT.events.emit('session-load-failed', text); return false; }
  ctx.session = MT.sessionSkeleton();
  ctx.session.files = saved.files || [];
  Object.assign(ctx.session.style.widgets, saved.style.widgets);
  MT.session.restoreData(saved.data);
  MT.events.emit('session-loaded');
  return true;
};

// Stashes are kept in the browser's database: an in-memory store stands in for it, as in the
// WebMCP tool tests
const store = new Map();
Object.assign(db, {
  getItem: async key => (store.has(key) ? store.get(key) : null),
  setItem: async (key, value) => { store.set(key, typeof value === 'object' ? value : String(value)); },
  removeItem: async key => { store.delete(key); },
  keys: async () => Array.from(store.keys())
});

// Settings that drive the network filter are recomputed as the page does (index.js applyFilters)
MT.settings.subscribe(['link-prune', 'filtering-epsilon', 'link-sort-variable', 'link-threshold', 'cluster-minimum-size'], () => {
  MT.setLinkVisibility(true);
  MT.tagClusters();
  MT.setClusterVisibility(true);
  MT.setNodeVisibility(true);
  MT.events.emitTogether(['cluster-visibility-change', 'link-visibility-change', 'node-visibility-change']);
});

// ---------------------------------------------------------------------------------------------
// Helpers

const { MTWebMCP: W } = require('../../src/webmcp.js');
require('../../src/webmcp/index.js');

// Results with text from the data come in { untrusted: true, data } (#405)
const unwrap = v => (v && v.untrusted === true && "data" in v ? v.data : v);
const call = (name, args = {}) => W.callAsAgent(name, args);
const errorOf = r => (r.isError ? r.content[0].text : null);
function ok(r) {
  assert.ok(!r.isError, errorOf(r));
  return unwrap(JSON.parse(r.content[0].text));
}
async function fails(name, args, pattern) {
  const r = await call(name, args);
  assert.ok(r.isError, name + ' should have failed, and gave ' + r.content[0].text);
  assert.match(errorOf(r), pattern, name);
  return errorOf(r);
}
function withEnabled(fn) {
  return async () => {
    W.setEnabled(true);
    try { await fn(); } finally { W.setEnabled(false); }
  };
}

const pendingNames = () => ctx.session.files.map(f => f.name);
const bytesToBase64 = text => Buffer.from(text, 'utf8').toString('base64');

// A small session, as a saved file holds it: nodes, fields and style, with links from the graph
function sessionFile(nodes = [{ _id: 'x', state: 'Texas' }, { _id: 'y', state: 'Georgia' }]) {
  const s = MT.sessionSkeleton();
  return JSON.stringify({
    formatVersion: s.formatVersion,
    data: { nodes, nodeFields: ['_id', 'state'], linkFields: [], clusters: [], nodeExclusions: [], links: [] },
    files: [],
    style: { widgets: Object.assign({}, MT.defaultWidgets) },
    state: {}, meta: { readyTime: 1700000000000, anySequences: false, loadTime: 0 }, messages: []
  });
}

test.beforeEach(() => {
  calls.length = 0;
  answer = 'allow';
  failNextLoad = null;
  elements.clear();
  store.clear();
  MT.manifest = { version: '9.9.9' };
  ctx.session = MT.sessionSkeleton();
  ctx.temp = MT.tempSkeleton();
  MT.filesView = fakeView();
  Object.assign(aligner, DEFAULT_ALIGNER);
});

// A loaded network of three nodes (one file, launched), for the tests that need one
async function loadedNetwork() {
  ctx.session.files = [];
  ok(await call('add_file', { name: 'nodes.csv', contents: 'id,state,age\na,Georgia,30\nb,Texas,4\nc,Georgia,100\n', format: 'node' }));
  ok(await call('launch', {}));
  calls.length = 0;
}

// ---------------------------------------------------------------------------------------------
// Adding files: add_file, list_pending_files, update_pending_file, remove_pending_file,
// reorder_pending_files

test('add_file adds a pending file, guesses its format, and reports the pending list', withEnabled(async () => {
  const r = ok(await call('add_file', { name: 'links.csv', contents: 'source,target,tn93\na,b,0.01\n' }));
  assert.deepStrictEqual(pendingNames(), ['links.csv']);
  assert.strictEqual(r.added.format, 'link');
  assert.deepStrictEqual(r.added.headers, ['source', 'target', 'tn93']);
  assert.strictEqual(r.canLaunch, true);
  assert.deepStrictEqual(r.problems, []);
  assert.match(r.hint, /launch/);
  assert.strictEqual(r.pendingFiles.length, 1);
}));

test('add_file takes the column choices, and a format that is not guessed', withEnabled(async () => {
  const r = ok(await call('add_file', { name: 'seqs.txt', contents: 'name,seq,state\na,ACGT,Texas\n', format: 'node', id: 'NAME', sequence: 'Seq' }));
  assert.strictEqual(r.added.format, 'node');
  assert.strictEqual(r.added.field1, 'name', 'column names match ignoring case');
  assert.strictEqual(r.added.field2, 'seq');
}));

test('add_file names the columns a file has when one is wrong, and leaves nothing behind', withEnabled(async () => {
  await fails('add_file', { name: 'links.csv', contents: 'source,target\na,b\n', format: 'link', source: 'zz' }, /This file has no column named "zz" \(for source\)\. Columns in this file: \["source","target"\]/);
  assert.deepStrictEqual(pendingNames(), [], 'a file with a wrong column is not kept');
  await fails('add_file', { name: 'links.csv', contents: 'source,target\na,b\n', format: 'link', id: 'source' }, /A link file takes source, target and distance, not id/);
  await fails('add_file', { name: 'nodes.csv', contents: 'id,state\na,b\n', format: 'node', source: 'id' }, /A node file takes id and sequence, not source/);
}));

test('add_file refuses a second file of the same name unless replace is true', withEnabled(async () => {
  ok(await call('add_file', { name: 'n.csv', contents: 'id\na\n', format: 'node' }));
  await fails('add_file', { name: 'n.csv', contents: 'id\nb\n', format: 'node' }, /A file named n\.csv is already added\. Use replace: true/);
  ok(await call('add_file', { name: 'n.csv', contents: 'id\nb\n', format: 'node', replace: true }));
  assert.deepStrictEqual(pendingNames(), ['n.csv'], 'replaced, not added twice');
  assert.strictEqual(ctx.session.files[0].contents, 'id\nb\n');
}));

test('add_file reports an empty file as a problem that blocks launch', withEnabled(async () => {
  const r = ok(await call('add_file', { name: 'empty.csv', contents: '', format: 'node' }));
  assert.strictEqual(r.canLaunch, false);
  assert.deepStrictEqual(r.problems, [{ name: 'empty.csv', problem: 'The file is empty' }]);
}));

test('add_file reads bytes given as base64, refuses bad base64, and needs the text or the bytes', withEnabled(async () => {
  ok(await call('add_file', { name: 'b.fasta', contentsBase64: bytesToBase64('>a\nACGT\n'), format: 'fasta' }));
  assert.strictEqual(ctx.session.files[0].contents, '>a\nACGT\n');
  await fails('add_file', { name: 'c.fasta', contentsBase64: 'not base64!' }, /contentsBase64 is not valid base64/);
  await fails('add_file', { name: 'd.csv' }, /Give the file's text as contents, or its bytes as contentsBase64/);
}));

test('add_file loads an Excel file from its bytes, and refuses it as text', withEnabled(async () => {
  await fails('add_file', { name: 'list.xlsx', contents: 'id\na\n' }, /Excel files must be given as contentsBase64/);
  ok(await call('add_file', { name: 'list.xlsx', contentsBase64: bytesToBase64('id\na\n') }));
  assert.deepStrictEqual(calls.filter(c => c[0] === 'loadLibrary'), [['loadLibrary', 'xlsx']]);
  assert.strictEqual(ctx.session.files[0].format, 'node');
}));

test('add_file refuses SVG files, and a name is needed', withEnabled(async () => {
  await fails('add_file', { name: 'drawing.svg', contents: '<svg/>' }, /SVG files are not data files/);
  await fails('add_file', { name: '  ', contents: 'x' }, /name is required/);
}));

test('add_file opens the Files view when it is closed, and then adds the file', withEnabled(async () => {
  MT.filesView = null;
  ok(await call('add_file', { name: 'n.csv', contents: 'id\na\n', format: 'node' }));
  assert.deepStrictEqual(calls.filter(c => c[0] === 'launchView'), [['launchView', 'files']]);
  assert.deepStrictEqual(pendingNames(), ['n.csv']);
}));

test('add_file adds a session file by opening it, which replaces the data', withEnabled(async () => {
  ok(await call('add_file', { name: 'saved.microbetrace', contents: sessionFile() }));
  assert.deepStrictEqual(calls.find(c => c[0] === 'applySession'), ['applySession', 0]);
  const r = ok(await call('add_file', { name: 'saved.microbetrace', contents: sessionFile() }));
  assert.strictEqual(r.opened, 'session');
  assert.strictEqual(r.nodes, 2);
}));

test('add_file unzips a zip holding a session, and says what a zip without one holds', withEnabled(async () => {
  const bytes = Buffer.from(await (await makeZip([['inside.microbetrace', sessionFile()]])).arrayBuffer());
  const r = ok(await call('add_file', { name: 'bundle.zip', contentsBase64: bytes.toString('base64') }));
  assert.strictEqual(r.opened, 'session');
  assert.strictEqual(r.nodes, 2);

  const emptyBytes = Buffer.from(await (await makeZip([['notes.txt', 'hello']])).arrayBuffer());
  await fails('add_file', { name: 'bundle.zip', contentsBase64: emptyBytes.toString('base64') }, /The zip has no \.microbetrace or \.hivtrace file \(it has: notes\.txt\)/);
  await fails('add_file', { name: 'bundle.zip', contents: 'x' }, /A zip file must be given as contentsBase64/);
}));

test('open_session opens a gzip session by its first bytes, and says when a gzip is damaged (#483)', withEnabled(async () => {
  const bytes = require('node:zlib').gzipSync(sessionFile());
  const r = ok(await call('open_session', { contentsBase64: bytes.toString('base64') }));
  assert.strictEqual(r.nodes, 2);
  await fails('open_session', { contentsBase64: Buffer.from('not gzip').toString('base64'), extension: 'gzip' }, /Could not read that as a gzip file/);
}));

test('add_file asks the user first, and a refusal adds nothing', withEnabled(async () => {
  answer = 'deny';
  await fails('add_file', { name: 'n.csv', contents: 'id\na\n', format: 'node' }, /The user did not allow add_file\./);
  assert.deepStrictEqual(pendingNames(), []);
}));

test('add_file fails closed where the page cannot ask', withEnabled(async () => {
  const saved = MT.dialog;
  MT.dialog = undefined;
  try {
    await fails('add_file', { name: 'n.csv', contents: 'id\na\n', format: 'node' }, /needs the user's permission, and this page cannot ask for it/);
  } finally {
    MT.dialog = saved;
  }
  assert.deepStrictEqual(pendingNames(), []);
}));

test('list_pending_files lists the files with their columns, or says the view is closed', withEnabled(async () => {
  ok(await call('add_file', { name: 'links.csv', contents: 'source,target,tn93\na,b,0.01\n' }));
  const open = ok(await call('list_pending_files', {}));
  assert.strictEqual(open.pendingFiles[0].format, 'link');
  assert.strictEqual(open.canLaunch, true);

  MT.filesView = null;
  const closed = ok(await call('list_pending_files', {}));
  assert.strictEqual(closed.filesViewOpen, false);
  assert.strictEqual(closed.pendingFiles[0].name, 'links.csv');
  assert.match(closed.note, /The Files view is closed/);
}));

test('update_pending_file changes a file\'s format and columns, and names the file when it is not there', withEnabled(async () => {
  ok(await call('add_file', { name: 'n.csv', contents: 'id,sequence\na,ACGT\n', format: 'node' }));
  const r = ok(await call('update_pending_file', { name: 'n.csv', format: 'fasta' }));
  assert.strictEqual(r.updated.format, 'fasta');
  ok(await call('update_pending_file', { name: 'n.csv', format: 'node', id: 'id', sequence: 'None' }));
  assert.deepStrictEqual([ctx.session.files[0].field1, ctx.session.files[0].field2], ['id', 'None']);
  await fails('update_pending_file', { name: 'missing.csv', format: 'node' }, /No pending file is named missing\.csv/);
  await fails('update_pending_file', { name: 'n.csv', format: 'node', id: 'nope' }, /This file has no column named "nope" \(for id\)/);
}));

test('remove_pending_file removes a pending file without asking, since nothing is lost', withEnabled(async () => {
  ok(await call('add_file', { name: 'a.csv', contents: 'id\na\n', format: 'node' }));
  ok(await call('add_file', { name: 'b.csv', contents: 'id\nb\n', format: 'node' }));
  // The user is not asked (the answer is a refusal, and would fail the call if it were asked)
  answer = 'deny';
  const r = ok(await call('remove_pending_file', { name: 'a.csv' }));
  assert.deepStrictEqual(pendingNames(), ['b.csv']);
  assert.deepStrictEqual(r.pendingFiles.map(f => f.name), ['b.csv']);
  await fails('remove_pending_file', { name: 'a.csv' }, /No pending file is named a\.csv\. Pending: \["b\.csv"\]/);
}));

test('reorder_pending_files sets the order, and names files that are not pending', withEnabled(async () => {
  ok(await call('add_file', { name: 'a.csv', contents: 'id\na\n', format: 'node' }));
  ok(await call('add_file', { name: 'b.csv', contents: 'id\nb\n', format: 'node' }));
  ok(await call('reorder_pending_files', { order: ['b.csv', 'a.csv'] }));
  assert.deepStrictEqual(pendingNames(), ['b.csv', 'a.csv']);
  await fails('reorder_pending_files', { order: ['b.csv', 'ghost.csv'] }, /No pending file is named ghost\.csv/);
}));

// ---------------------------------------------------------------------------------------------
// Building the network: launch, generate_sequences, load_demo

test('launch builds the network from the pending files, and summarises it', withEnabled(async () => {
  ok(await call('add_file', { name: 'nodes.csv', contents: 'id,state\na,Georgia\nb,Texas\nc,Georgia\n', format: 'node' }));
  const r = ok(await call('launch', {}));
  assert.strictEqual(r.loaded, true);
  assert.strictEqual(r.nodes, 3);
  assert.ok(r.nodeFields.includes('state') && r.nodeFields.includes('id'), 'the file\'s columns become node fields');
  assert.strictEqual(ctx.session.data.nodes.length, 3);
}));

test('launch needs files, with no problems, and asks before replacing a loaded network', withEnabled(async () => {
  await fails('launch', {}, /There are no files to launch/);
  ok(await call('add_file', { name: 'bad.csv', contents: '', format: 'node' }));
  await fails('launch', {}, /Fix these files before launching: bad\.csv: The file is empty/);
  ok(await call('remove_pending_file', { name: 'bad.csv' }));

  // With no network loaded there is nothing to replace, so launch does not ask (the page
  // here cannot ask, so a launch that asked would fail)
  ok(await call('add_file', { name: 'n.csv', contents: 'id\na\n', format: 'node' }));
  const saved = MT.dialog;
  MT.dialog = undefined;
  try {
    ok(await call('launch', {}));
  } finally {
    MT.dialog = saved;
  }
  assert.strictEqual(ctx.session.data.nodes.length, 1);

  // With one loaded, the user is asked before it is replaced
  ok(await call('add_file', { name: 'm.csv', contents: 'id\nq\n', format: 'node' }));
  answer = 'deny';
  await fails('launch', {}, /The user did not allow launch\./);
  assert.strictEqual(ctx.session.data.nodes.length, 1, 'the loaded network stays');
}));

test('generate_sequences adds random sequences as a pending file, and launches them when asked', withEnabled(async () => {
  const r = ok(await call('generate_sequences', { count: 5 }));
  assert.deepStrictEqual(pendingNames(), ['generated-5.fasta']);
  assert.strictEqual(r.canLaunch, true);
  await fails('generate_sequences', { count: 0 }, /"count" must be at least 1/);
  await fails('generate_sequences', { count: 999999999 }, /"count" must be at most 250000/);

  const launched = ok(await call('generate_sequences', { count: 5, launch: true }));
  assert.strictEqual(launched.loaded, true);
  assert.strictEqual(ctx.session.data.nodes.length, 1);
}));

test('load_demo loads the demo session through the session loader, or its files, and asks before replacing', withEnabled(async () => {
  // The demo session as the page ships it (a saved session file)
  DEMO['demo/Demo_outbreak_session.microbetrace'] = sessionFile([{ _id: 'd1', state: 'Texas' }, { _id: 'd2', state: 'Georgia' }, { _id: 'd3', state: 'Texas' }]);
  const s = ok(await call('load_demo', { source: 'session' }));
  assert.strictEqual(s.loaded, true);
  assert.strictEqual(s.nodes, 3);
  assert.deepStrictEqual(calls.find(c => c[0] === 'applySession'), ['applySession', 0]);

  const f = ok(await call('load_demo', { source: 'files', files: ['edgeList', 'nodeList'] }));
  assert.strictEqual(f.loaded, true);
  assert.deepStrictEqual(calls.filter(c => c[0] === 'reset').length, 1, 'the loaded data is replaced by a reset');
  assert.strictEqual(ctx.session.data.nodes.length, 3);

  const pending = ok(await call('load_demo', { source: 'files', files: ['nodeList'], launch: false }));
  assert.deepStrictEqual(pending.pendingFiles.map(p => p.name), ['Demo_outbreak_NodeList.csv']);

  // The schema lists the demo files, so an unknown one is refused before anything is fetched
  await fails('load_demo', { source: 'files', files: ['noSuchFile'] }, /"files\[0\]" must be one of "edgeList", "nodeList"/);
  answer = 'deny';
  await fails('load_demo', { source: 'session' }, /The user did not allow load_demo\./);
}));

test('load_demo says when the demo files cannot be fetched', withEnabled(async () => {
  // The page serves no tree file here, and the session is missing for this test
  await fails('load_demo', { source: 'files', files: ['tree'] }, /Could not fetch demo\/Demo_outbreak_PhylogeneticTree\.nwk/);
  const session = DEMO['demo/Demo_outbreak_session.microbetrace'];
  delete DEMO['demo/Demo_outbreak_session.microbetrace'];
  try {
    await fails('load_demo', { source: 'session' }, /Could not fetch the demo session \(HTTP 404\)/);
  } finally {
    DEMO['demo/Demo_outbreak_session.microbetrace'] = session;
  }
}));

// ---------------------------------------------------------------------------------------------
// Sessions: open_session, get_session_json, save_session, new_session, get_session_info

test('open_session loads a session given as JSON text, and reports the network', withEnabled(async () => {
  const r = ok(await call('open_session', { contents: sessionFile(), extension: 'microbetrace' }));
  assert.strictEqual(r.loaded, true);
  assert.strictEqual(r.nodes, 2);
  assert.deepStrictEqual(calls.find(c => c[0] === 'applySession'), ['applySession', 0]);
  assert.deepStrictEqual(ctx.session.data.nodes.map(n => n._id), ['x', 'y']);
}));

test('open_session opens a session the app wrote itself, round-tripped', withEnabled(async () => {
  await loadedNetwork();
  const written = MT.sessionText('microbetrace');
  // Another network, so the round trip is visible
  ok(await call('open_session', { contents: sessionFile([{ _id: 'other', state: 'Texas' }]) }));
  assert.strictEqual(ctx.session.data.nodes.length, 1);
  ok(await call('open_session', { contents: written, extension: 'auto' }));
  assert.deepStrictEqual(ctx.session.data.nodes.map(n => n._id).sort(), ['a', 'b', 'c']);
}));

test('open_session handles HIV-TRACE output, and says what it cannot open', withEnabled(async () => {
  ok(await call('open_session', { contents: '{"trace_results":{"nodes":[]}}' }));
  assert.deepStrictEqual(calls.find(c => c[0] === 'applyHIVTrace')[1], { trace_results: { nodes: [] } });
  await fails('open_session', { contents: 'not json at all' }, /That is not valid JSON, so it is not a MicrobeTrace session/);
  await fails('open_session', { contents: '{"hello":1}' }, /Could not tell what kind of file this is/);
  await fails('open_session', { contents: sessionFile(), extension: 'hivtrace' }, /That JSON is not HIV-TRACE \(trace_results\) or GHOST \(samples\) output/);
  await fails('open_session', { contents: '{"data":{"nodes":3},"style":{}}', extension: 'microbetrace' }, /This file is not a valid MicrobeTrace session: its data has no list of nodes/);
}));

test('open_session unzips a zip given as base64, needs bytes for a zip, and reports a load that fails', withEnabled(async () => {
  const bytes = Buffer.from(await (await makeZip([['saved.microbetrace', sessionFile([{ _id: 'z1', state: 'Florida' }])]])).arrayBuffer());
  const r = ok(await call('open_session', { contentsBase64: bytes.toString('base64') }));
  assert.strictEqual(r.nodes, 1);
  await fails('open_session', { extension: 'zip', contents: 'x' }, /A zip must be given as contentsBase64/);
  await fails('open_session', {}, /Give the session as contents \(JSON text\) or contentsBase64 \(a zip\)/);
  await fails('open_session', { contentsBase64: 'not base64!' }, /contentsBase64 is not valid base64/);

  failNextLoad = 'The session file is damaged';
  await fails('open_session', { contents: sessionFile() }, /The session file is damaged/);
}));

test('open_session asks first, and says what it replaces', withEnabled(async () => {
  await loadedNetwork();
  answer = 'deny';
  await fails('open_session', { contents: sessionFile() }, /The user did not allow open_session/);
  assert.strictEqual(ctx.session.data.nodes.length, 3, 'a refused open keeps the network');
  const saved = MT.dialog;
  MT.dialog = undefined;
  try {
    await fails('open_session', { contents: sessionFile() }, /needs the user's permission/);
  } finally {
    MT.dialog = saved;
  }
}));

test('get_session_json returns the session as the Save dialog would write it, without saving', withEnabled(async () => {
  await loadedNetwork();
  const r = ok(await call('get_session_json', {}));
  assert.strictEqual(r.format, 'microbetrace');
  const parsed = JSON.parse(r.contents);
  assert.strictEqual(parsed.data.nodes.length, 3);
  assert.strictEqual(r.characters, r.contents.length);
  const hiv = ok(await call('get_session_json', { format: 'hivtrace' }));
  assert.strictEqual(hiv.contents, '{"trace_results":{}}');
  assert.deepStrictEqual(calls, [], 'reading the session saves nothing');
}));

test('save_session returns the text, or downloads it through the Save dialog\'s function once allowed', withEnabled(async () => {
  await loadedNetwork();
  const r = ok(await call('save_session', { returnContents: false }));
  assert.strictEqual(r.contents, undefined, 'the text is left out');
  assert.deepStrictEqual(calls, [], 'a read does not save');

  const saved = ok(await call('save_session', { download: true, filename: 'outbreak', compress: true, format: 'hivtrace' }));
  assert.strictEqual(saved.downloaded, 'outbreak.hivtrace');
  const [, opts] = calls.find(c => c[0] === 'saveSession');
  assert.deepStrictEqual([opts.format, opts.name, opts.compress], ['hivtrace', 'outbreak', true]);
  assert.strictEqual(opts.data, '{"trace_results":{}}');

  answer = 'deny';
  await fails('save_session', { download: true }, /The user did not allow save_session/);
  assert.strictEqual(calls.filter(c => c[0] === 'saveSession').length, 1, 'a refused download saves nothing');
}));

test('save_session needs data, and fails closed where the page cannot ask for a download', withEnabled(async () => {
  await fails('save_session', {}, /No data is loaded, so there is nothing to save/);
  await loadedNetwork();
  const saved = MT.dialog;
  MT.dialog = undefined;
  try {
    await fails('save_session', { download: true }, /needs the user's permission, and this page cannot ask for it/);
  } finally {
    MT.dialog = saved;
  }
}));

test('new_session starts empty only when told to, and the user allows it', withEnabled(async () => {
  await loadedNetwork();
  await fails('new_session', {}, /confirm is required/);
  await fails('new_session', { confirm: false }, /This discards all loaded data and settings\. Pass confirm: true/);
  answer = 'deny';
  await fails('new_session', { confirm: true }, /The user did not allow new_session/);
  assert.strictEqual(ctx.session.data.nodes.length, 3);
  answer = 'allow';
  const r = ok(await call('new_session', { confirm: true }));
  assert.strictEqual(r.reset, true);
  assert.deepStrictEqual(calls.filter(c => c[0] === 'reset').length, 1);
  assert.strictEqual(ctx.session.data.nodes.length, 0);
}));

test('get_session_info describes the session, its files and the stash setting', withEnabled(async () => {
  ok(await call('add_file', { name: 'links.csv', contents: 'source,target,tn93\na,b,0.01\n' }));
  await db.setItem('stash-auto', 'true');
  const info = ok(await call('get_session_info', {}));
  assert.strictEqual(info.version, '9.9.9');
  assert.deepStrictEqual(info.files.map(f => [f.name, f.format, f.field1, f.field2]), [['links.csv', 'link', 'source', 'target']]);
  assert.strictEqual(info.autostash, true);
  assert.strictEqual(info.filesViewOpen, true);
  assert.strictEqual(info.loaded, false);
  assert.deepStrictEqual(info.nodeExclusions, []);
}));

// ---------------------------------------------------------------------------------------------
// Stashes and autostash: stash_session, list_stashes, recall_stash, delete_stash, get_autostash,
// set_autostash

test('stash_session stores a copy of the network in the browser, and list_stashes finds it, newest first', withEnabled(async () => {
  await fails('stash_session', {}, /No data is loaded/);
  await loadedNetwork();
  store.set('stash-1000-old', sessionFile());
  const stashed = ok(await call('stash_session', { name: 'before lunch' }));
  assert.strictEqual(stashed.name, 'before lunch');
  assert.ok(store.has(stashed.key), 'the stash is written under its key');
  // (Stored as gzip when that is smaller, #483)
  const { stashTextOf } = await import('../../src/stashes.js');
  assert.strictEqual(JSON.parse(await stashTextOf(store.get(stashed.key))).data.nodes.length, 3);
  const listed = ok(await call('list_stashes', {}));
  assert.deepStrictEqual(listed.stashes.map(s => s.name), ['before lunch', 'old']);
  assert.strictEqual(listed.stashes[0].key, stashed.key);
}));

test('recall_stash loads a stash by name or key, and says which it was', withEnabled(async () => {
  const dataFile = sessionFile([{ _id: 'r1', state: 'Texas' }]);
  store.set('stash-2000-first', dataFile);
  const byName = ok(await call('recall_stash', { name: 'first' }));
  assert.strictEqual(byName.recalled.name, 'first');
  assert.strictEqual(byName.nodes, 1);
  assert.deepStrictEqual(calls.find(c => c[0] === 'applySession'), ['applySession', 0]);

  store.set('stash-3000-second', sessionFile([{ _id: 'r2', state: 'Georgia' }]));
  const byKey = ok(await call('recall_stash', { key: 'stash-3000-second' }));
  assert.strictEqual(byKey.recalled.name, 'second');

  await fails('recall_stash', { name: 'nope' }, /No stash named "nope"/);
  await fails('recall_stash', { key: 'stash-1-x' }, /No stash with key stash-1-x/);
  await fails('recall_stash', {}, /Give the stash's key or name/);
  store.set('stash-4000-broken', '{not json');
  await fails('recall_stash', { key: 'stash-4000-broken' }, /That stash could not be read/);
}));

test('recall_stash asks first, since it replaces the data', withEnabled(async () => {
  store.set('stash-5000-x', sessionFile());
  answer = 'deny';
  await fails('recall_stash', { name: 'x' }, /The user did not allow recall_stash/);
  assert.deepStrictEqual(calls, [], 'nothing was loaded');
}));

test('delete_stash removes a stash after the user allows it, and reports what is left', withEnabled(async () => {
  store.set('stash-6000-keep', sessionFile());
  store.set('stash-7000-drop', sessionFile());
  const r = ok(await call('delete_stash', { name: 'drop' }));
  assert.strictEqual(r.deleted.name, 'drop');
  assert.strictEqual(r.remaining, 1);
  assert.ok(!store.has('stash-7000-drop'));
  await fails('delete_stash', { key: 'stash-7000-drop' }, /No stash with key stash-7000-drop/);
  answer = 'deny';
  await fails('delete_stash', { name: 'keep' }, /The user did not allow delete_stash/);
  assert.ok(store.has('stash-6000-keep'), 'a refused delete keeps it');
}));

test('get_autostash reads whether autostash is on and running; set_autostash turns it on with the user\'s allowance', withEnabled(async () => {
  assert.deepStrictEqual(ok(await call('get_autostash', {})), { autostash: false, running: false });
  ctx.temp.autostash = { interval: 1 };
  await db.setItem('stash-auto', 'true');
  assert.deepStrictEqual(ok(await call('get_autostash', {})), { autostash: true, running: true });

  answer = 'deny';
  await fails('set_autostash', { enabled: true }, /The user did not allow set_autostash/);
  assert.strictEqual(store.get('stash-auto'), 'true', 'a refused change leaves it as it was');

  answer = 'allow';
  ok(await call('set_autostash', { enabled: true }));
  assert.strictEqual(store.get('stash-auto'), 'true');
  // Turning it off stores less, so it needs no allowance: the page does not ask
  const saved = MT.dialog;
  MT.dialog = undefined;
  try {
    assert.deepStrictEqual(ok(await call('set_autostash', { enabled: false })), { autostash: false });
  } finally {
    MT.dialog = saved;
  }
  assert.strictEqual(store.get('stash-auto'), 'false');
}));

// ---------------------------------------------------------------------------------------------
// Loading options: get_loading_options, set_loading_options, audit_sequences, exclude_sequences

test('get_loading_options reads the options for the next launch, with the valid values', withEnabled(async () => {
  const r = ok(await call('get_loading_options', {}));
  assert.strictEqual(r.options.distanceMetric, 'tn93');
  assert.strictEqual(r.options.linkThreshold, 0.015);
  assert.strictEqual(r.options.aligner.band, 100);
  assert.ok(r.valid.distanceMetric.some(m => m.id === 'snps' && m.countsSites === true));
  assert.ok(r.valid.ambiguityStrategy.RESOLVE);
  assert.deepStrictEqual(r.valid.referenceSource, ['file', 'first', 'consensus']);
  assert.match(r.note, /apply to the next launch/);
  MT.filesView = null;
  assert.match(ok(await call('get_loading_options', {})).options.aligner, /open the Files view/);
}));

test('set_loading_options remembers the metric; with no Files view open it also sets the link filter, as the view would', withEnabled(async () => {
  // With the Files view open, the view applies the metric (and its threshold) itself
  let r = ok(await call('set_loading_options', { distanceMetric: 'snps' }));
  assert.strictEqual(r.distanceMetric, 'snps');
  assert.strictEqual(ctx.session.style.widgets['link-sort-variable'], 'tn93');
  assert.strictEqual(store.get('default-distance-metric'), 'snps');

  // With no view and no data (an idle session), the link filter follows the metric here
  MT.filesView = null;
  r = ok(await call('set_loading_options', { distanceMetric: 'snps' }));
  assert.strictEqual(ctx.session.style.widgets['link-sort-variable'], 'snps');
  assert.strictEqual(ctx.session.style.widgets['link-threshold'], 16, 'the metric brings its own threshold');
  await fails('set_loading_options', { distanceMetric: 'nope' }, /"distanceMetric" must be one of "tn93", "snps"/);
  // Names inherited from Object.prototype are not metrics either (#386)
  await fails('set_loading_options', { distanceMetric: 'constructor' }, /"distanceMetric" must be one of "tn93", "snps"/);
  await fails('set_loading_options', { distanceMetricsAlso: ['__proto__'] }, /Unknown metrics in distanceMetricsAlso: __proto__/);
}));

test('set_loading_options sets the other options, and checks the values', withEnabled(async () => {
  const r = ok(await call('set_loading_options', {
    ambiguityStrategy: 'RESOLVE', linkStorage: 'threshold', linkThreshold: 0.02, ambiguityThreshold: 0.03,
    defaultView: 'table', inferDirectionality: false, alignment: 'smith-waterman', referenceSource: 'file',
    referenceSequence: 'acg t\nn', distanceMetricsAlso: ['hamming', 'tn93', 'hamming']
  }));
  assert.strictEqual(ctx.session.style.widgets['ambiguity-resolution-strategy'], 'RESOLVE');
  assert.strictEqual(ctx.session.style.widgets['link-storage'], 'threshold');
  assert.strictEqual(ctx.session.style.widgets['link-threshold'], 0.02);
  assert.strictEqual(ctx.session.style.widgets['default-view'], 'table');
  assert.strictEqual(ctx.session.style.widgets['infer-directionality-false'], true);
  assert.strictEqual(ctx.session.style.widgets['align-sw'], true);
  assert.strictEqual(ctx.session.style.widgets['align-none'], false);
  assert.strictEqual(ctx.session.style.widgets['reference-source-file'], true);
  assert.strictEqual(ctx.session.data.reference, 'ACGTN', 'the reference is cleaned of spaces and case');
  assert.deepStrictEqual(ctx.session.style.widgets['distance-metrics-also'], ['hamming'], 'the metric itself is left out, and duplicates too');
  assert.strictEqual(r.referenceSource, 'file');
  assert.strictEqual(r.referenceSequenceLength, 5);

  // The schema lists the options, so these are refused before the tool runs
  await fails('set_loading_options', { ambiguityStrategy: 'GUESS' }, /"ambiguityStrategy" must be one of "AVERAGE", "RESOLVE"/);
  await fails('set_loading_options', { linkStorage: 'some' }, /"linkStorage" must be one of "auto", "all", "threshold"/);
  await fails('set_loading_options', { defaultView: 'nowhere' }, /Unknown view "nowhere"/);
  await fails('set_loading_options', { distanceMetricsAlso: ['tn93', 'bogus'] }, /Unknown metrics in distanceMetricsAlso: bogus/);
  await fails('set_loading_options', { referenceSequence: 'ACGX' }, /referenceSequence must be nucleotides/);
}));

test('set_loading_options sets the alignment scores in the Files view, and needs the view for them', withEnabled(async () => {
  ok(await call('set_loading_options', { aligner: { match: 2, gapOpen: 9 } }));
  assert.strictEqual(aligner.match, 2);
  assert.strictEqual(aligner.gapOpen, 9);
  MT.filesView = null;
  await fails('set_loading_options', { aligner: { match: 3 } }, /The alignment scores are set in the Files view; call add_file/);
}));

test('audit_sequences checks the pending sequences, and needs some', withEnabled(async () => {
  await fails('audit_sequences', {}, /There are no sequences to audit/);
  ok(await call('add_file', { name: 'seqs.fasta', contents: '>a\nACGT\n>b\n>c\nACGU\n', format: 'fasta' }));
  const r = ok(await call('audit_sequences', {}));
  assert.strictEqual(r.sequences, 3);
  assert.deepStrictEqual(r.problems.map(p => [p.id, p.problem]), [['b', 'empty'], ['c', 'RNA']]);
  assert.deepStrictEqual(r.excluded, []);
  const noRna = ok(await call('audit_sequences', { checks: { RNA: false } }));
  assert.deepStrictEqual(noRna.problems.map(p => p.id), ['b']);
}));

test('exclude_sequences adds, removes, sets and clears the IDs left out of the next launch', withEnabled(async () => {
  let r = ok(await call('exclude_sequences', { ids: ['a', 'b'] }));
  assert.deepStrictEqual(ctx.session.data.nodeExclusions, ['a', 'b']);
  assert.strictEqual(r.count, 2);
  assert.strictEqual(r.note, undefined, 'no network is loaded, so there is no note');
  r = ok(await call('exclude_sequences', { mode: 'remove', ids: ['a'] }));
  assert.deepStrictEqual(ctx.session.data.nodeExclusions, ['b']);
  r = ok(await call('exclude_sequences', { mode: 'set', ids: ['x', 'y', 'x'] }));
  assert.deepStrictEqual(ctx.session.data.nodeExclusions, ['x', 'y']);
  r = ok(await call('exclude_sequences', { mode: 'clear' }));
  assert.deepStrictEqual(r.excluded, []);
  r = ok(await call('exclude_sequences', { mode: 'list' }));
  assert.strictEqual(r.count, 0);
}));

test('exclude_sequences with fromAudit adds the sequences the audit flags, and notes a loaded network', withEnabled(async () => {
  ok(await call('add_file', { name: 'seqs.fasta', contents: '>a\nACGT\n>b\n>c\nACGA\n', format: 'fasta' }));
  const r = ok(await call('exclude_sequences', { fromAudit: true }));
  assert.deepStrictEqual(ctx.session.data.nodeExclusions, ['b']);
  assert.strictEqual(r.note, undefined);
  await loadedNetwork();
  const again = ok(await call('exclude_sequences', { ids: ['a'] }));
  assert.match(again.note, /A network is loaded: exclusions only apply to nodes added by a later launch/);
}));

// Changing the exclusion list changes what the next launch loads, so the user allows it; listing it does not ask (#599)
test('exclude_sequences asks before changing the list, and not to list it', withEnabled(async () => {
  answer = 'deny';
  await fails('exclude_sequences', { ids: ['a'] }, /The user did not allow exclude_sequences\./);
  await fails('exclude_sequences', { mode: 'clear' }, /The user did not allow exclude_sequences\./);
  assert.deepStrictEqual(ctx.session.data.nodeExclusions, [], 'nothing changed');
  // Listing asks nothing, even when the user would deny
  const listed = ok(await call('exclude_sequences', { mode: 'list' }));
  assert.strictEqual(listed.count, 0);
  answer = 'allow';
  ok(await call('exclude_sequences', { ids: ['a', 'b'] }));
  assert.deepStrictEqual(ctx.session.data.nodeExclusions, ['a', 'b']);
}));
