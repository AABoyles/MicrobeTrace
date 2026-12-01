// Unit tests for the node helpers every view and tool shares (#437): MT.nodeById, which matches
// IDs as text whatever their type, and MT.clickSelect, what a click on a node does to the
// selection. They run against a real MT (createMT) with a fake env. Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import { createMT } from '../../src/common.js';

// A stand-in for anything common.js touches in the page as it loads
const stub = () => new Proxy(function() {}, {
  get: (t, k) => k === Symbol.toPrimitive ? () => '' : stub(),
  apply: () => stub(),
  construct: () => stub()
});
globalThis.document = stub();

function makeApp(ids) {
  const env = { session: null, temp: null };
  const MT = createMT(env);
  env.session = MT.sessionSkeleton();
  env.temp = MT.tempSkeleton();
  MT.session.addNodes(ids.map(id => ({ _id: id })));
  return { MT, env };
}

test('nodeById finds a node by its ID, given as text or as a number', () => {
  const { MT, env } = makeApp(['1', 'A', '02']);
  const [one, a, two] = env.session.data.nodes;
  assert.strictEqual(MT.nodeById('1'), one);
  assert.strictEqual(MT.nodeById(1), one, 'a number matches its text');
  assert.strictEqual(MT.nodeById('A'), a);
  assert.strictEqual(MT.nodeById('02'), two);
  assert.strictEqual(MT.nodeById(2), undefined, '2 is not "02"');
  assert.strictEqual(MT.nodeById('a'), undefined, 'IDs are case-sensitive');
  assert.strictEqual(MT.nodeById(null), undefined);
  assert.strictEqual(MT.nodeById(undefined), undefined);
  assert.strictEqual(MT.nodeById('__proto__'), undefined);
});

test('nodeById still finds nodes that were set without the session owner (as tests do)', () => {
  const { MT, env } = makeApp(['x']);
  env.session.data.nodes = [{ _id: 7 }, { _id: 'y' }];
  assert.strictEqual(MT.nodeById('7'), env.session.data.nodes[0]);
  assert.strictEqual(MT.nodeById('y'), env.session.data.nodes[1]);
  assert.strictEqual(MT.nodeById('x'), undefined, 'the stale index is not used');
});

test('nodeById takes constant time at 10,000 nodes', () => {
  const ids = Array.from({ length: 10000 }, (_, i) => 'n' + i);
  const { MT } = makeApp(ids);
  const start = performance.now();
  for (let i = 0; i < 10000; i++) assert.ok(MT.nodeById(ids[(i * 7919) % ids.length]));
  // 10,000 lookups by searching the list would take a few hundred milliseconds
  assert.ok(performance.now() - start < 100, 'took ' + (performance.now() - start) + ' ms');
});

test('clickSelect selects the node alone, and with add adds or removes it', () => {
  const { MT, env } = makeApp(['a', 'b', 'c']);
  const [a, b, c] = env.session.data.nodes;
  const selected = () => env.session.data.nodes.filter(d => d.selected).map(d => d._id);
  MT.clickSelect(a, false);
  assert.deepStrictEqual(selected(), ['a']);
  MT.clickSelect(b, false);
  assert.deepStrictEqual(selected(), ['b'], 'a plain click replaces the selection');
  MT.clickSelect(c, true);
  assert.deepStrictEqual(selected(), ['b', 'c'], 'with Ctrl it is added');
  MT.clickSelect(b, true);
  assert.deepStrictEqual(selected(), ['c'], 'with Ctrl again it is removed');
  MT.clickSelect(c, false);
  assert.deepStrictEqual(selected(), [], 'a plain click on the one selected node deselects it');
  MT.clickSelect(a, true);
  MT.clickSelect(b, true);
  MT.clickSelect(a, false);
  assert.deepStrictEqual(selected(), [], 'a plain click on a selected node deselects everything');
});
