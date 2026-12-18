// @ts-check
// Unit tests for the modules split out of src/common.js (#667): the settings' defaults
// (default-widgets.js), the session's shape (session-model.js), the node and link model
// (link-model.js) and the work pipeline (work.js).
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import { createMT } from '../../src/common.js';
import { defaultWidgets } from '../../src/default-widgets.js';

// createMT installs the views, which read document; a stand-in that accepts any use is enough here
// (as test/golden/harness.js does)
const stub = () => new Proxy(function () {}, {
  get: (t, k) => k === Symbol.toPrimitive ? () => '' : stub(),
  apply: () => stub(),
  construct: () => stub()
});
globalThis.document ??= /** @type {any} */ (stub());

// An MT with an empty session of its own
const fresh = () => {
  const env = /** @type {any} */ ({ temp: {} });
  const MT = /** @type {any} */ (createMT(env));
  env.session = MT.sessionSkeleton();
  env.temp = MT.tempSkeleton();
  return { MT, env };
};

test('defaultWidgets gives a new object each call, and each MT its own (#667)', () => {
  const a = defaultWidgets(), b = defaultWidgets();
  assert.notStrictEqual(a, b);
  assert.deepStrictEqual(a, b);
  assert.strictEqual(a['link-threshold'], 0.015);
  const one = /** @type {any} */ (createMT(/** @type {any} */ ({ temp: null, session: null })));
  const two = /** @type {any} */ (createMT(/** @type {any} */ ({ temp: null, session: null })));
  assert.notStrictEqual(one.defaultWidgets, two.defaultWidgets);
  assert.deepStrictEqual(one.defaultWidgets, a);
});

test('a new session starts with a copy of the defaults and the current format (#667)', () => {
  const { MT } = fresh();
  const session = MT.sessionSkeleton();
  assert.notStrictEqual(session.style.widgets, MT.defaultWidgets);
  assert.deepStrictEqual(session.style.widgets, MT.defaultWidgets);
  assert.deepStrictEqual(session.style.nodeColors, MT.COLOR_BLIND_SAFE);
  assert.ok(session.formatVersion >= 1);
  assert.deepStrictEqual(session.data.nodes, []);
  assert.ok(session.data.nodeFields.includes('_id'));
});

test('session.data keeps its links in a graph, saved through toJSON (#414, #667)', () => {
  const { MT, env } = fresh();
  MT.session.addNode({ _id: 'a' });
  MT.session.addNode({ _id: 'b' });
  MT.session.addLink({ source: 'a', target: 'b', origin: ['file.csv'], distance: 0.01 });
  const data = env.session.data;
  assert.ok(!Object.keys(data).includes('graph'));
  assert.strictEqual(data.links.length, 1);
  const saved = JSON.parse(JSON.stringify(data));
  assert.strictEqual(saved.links.length, 1);
  assert.strictEqual(saved.links[0].source, 'a');
});

test('the link model finds nodes and links by ID, as text (#437, #667)', () => {
  const { MT } = fresh();
  MT.session.addNode({ _id: '1' });
  MT.session.addNode({ _id: '2' });
  MT.session.addLink({ source: '1', target: '2', origin: ['file.csv'] });
  assert.strictEqual(MT.nodeById(1)._id, '1');
  assert.strictEqual(MT.nodeById(null), undefined);
  const link = MT.getLink(1, 2);
  assert.strictEqual(link.source, '1');
  assert.strictEqual(link.target, '2');
  assert.strictEqual(MT.getLink('1', '3'), undefined);
  assert.strictEqual(MT.getAllLinks().length, 1);
});

test('clickSelect selects one node, or adds and removes one (#437, #667)', () => {
  const { MT, env } = fresh();
  ['a', 'b'].forEach(id => MT.session.addNode({ _id: id }));
  const [a, b] = env.session.data.nodes;
  MT.clickSelect(a, false);
  assert.deepStrictEqual([a.selected, b.selected], [true, false]);
  MT.clickSelect(b, true);
  assert.deepStrictEqual([a.selected, b.selected], [true, true]);
  MT.clickSelect(b, false);
  assert.deepStrictEqual([a.selected, b.selected], [false, false]);
});

// A worker that answers each message with the replies given, in turn
const fakeWorker = (...replies) => ({
  terminated: false,
  onmessage: null,
  onerror: null,
  onmessageerror: null,
  postMessage() {
    setImmediate(() => replies.forEach(data => { if (!this.terminated) this.onmessage({ data }); }));
  },
  terminate() { this.terminated = true; }
});

test('runWorker resolves with the reply, reporting progress, and rejects on an error (#222, #667)', async () => {
  const { MT } = fresh();
  const seen = [];
  const worker = fakeWorker({ progress: 0.5 }, { answer: 42 });
  const reply = await MT.runWorker('workers/x.js', {}, { worker, onProgress: f => seen.push(f) });
  assert.deepStrictEqual(reply, { answer: 42 });
  assert.deepStrictEqual(seen, [0.5]);
  assert.strictEqual(worker.terminated, true);
  await assert.rejects(MT.runWorker('workers/x.js', {}, { worker: fakeWorker({ error: 'no good' }) }), /no good/);
  await assert.rejects(MT.runWorker('workers/x.js', {}, { worker: fakeWorker('Error'), name: 'Sorting' }), /Sorting failed/);
});

test('cancelWork stops running workers and new ones until startWork; a scope stops only its own (#667)', async () => {
  const { MT } = fresh();
  const silent = fakeWorker();
  const running = MT.runWorker('workers/x.js', {}, { worker: silent });
  const scope = MT.workScope();
  const scoped = MT.runWorker('workers/x.js', {}, { worker: fakeWorker({ ok: true }), scope });
  MT.cancelWork();
  await assert.rejects(running, error => /** @type {any} */ (error).cancelled === true);
  assert.strictEqual(MT.workCancelled(), true);
  await assert.rejects(MT.runWorker('workers/x.js', {}, { worker: fakeWorker({}) }), /cancelled/);
  assert.deepStrictEqual(await scoped, { ok: true });
  MT.startWork();
  assert.strictEqual(MT.workCancelled(), false);
  const stopped = MT.runWorker('workers/x.js', {}, { worker: fakeWorker(), scope });
  scope.cancel();
  await assert.rejects(stopped, error => /** @type {any} */ (error).cancelled === true);
});
