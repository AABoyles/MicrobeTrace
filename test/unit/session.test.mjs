// Unit tests for src/session.js, the owner of session.data (#338). Run with: node --test test/unit
import test from 'node:test';
import assert from 'node:assert';
import { makeSession } from '../../src/session.js';
import { MTEvents } from '../../src/events.js';
import { MTGraph } from '../../src/graph.js';
import { MTNodeSources } from '../../src/nodes.js';

// A MT with what the owner reads from it, and a root with its own session and temp
function setup() {
  const dataSkeleton = () => ({
    nodes: [], clusters: [], nodeFields: ['_id'], nodeExclusions: [], linkFields: ['source'], reference: '',
    graph: new MTGraph(), nodeIndex: new Map(), sources: new MTNodeSources(),
  });
  const MT = {
    events: new MTEvents(),
    dataSkeleton,
    sessionSkeleton: () => ({ data: dataSkeleton(), files: [] }),
    tempSkeleton: () => ({ fresh: true }),
    defaultNode: () => ({ origin: [], selected: false }),
    uniq: a => [...new Set(a)],
  };
  const root = { session: MT.sessionSkeleton(), temp: { componentCache: 'cache', stale: true } };
  const S = makeSession(MT, root);
  const heard = [];
  MT.events.on('session-data-change', what => heard.push(what));
  return { MT, root, S, heard };
}

test('addNode adds once, merges by cleaned ID, and honors exclusions', () => {
  const { root, S } = setup();
  assert.strictEqual(S.addNode({ id: ' A ', x: 1 }), 1);
  assert.strictEqual(S.addNode({ _id: 'A', y: 2, origin: ['f'] }), 0);
  const d = root.session.data;
  assert.strictEqual(d.nodes.length, 1);
  assert.strictEqual(d.nodes[0]._id, 'A');
  assert.deepStrictEqual([d.nodes[0].x, d.nodes[0].y], [1, 2]);
  assert.strictEqual(d.nodeIndex.get('A'), d.nodes[0]);
  S.excludeNodes('B');
  assert.strictEqual(S.addNode({ _id: 'B' }), 0);
  assert.strictEqual(d.nodes.length, 1);
});

test('addNode with a source records the values and the top file wins', () => {
  const { root, S } = setup();
  const d = root.session.data;
  const top = S.addSource('top.csv', 0), bottom = S.addSource('bottom.csv', 1);
  S.addNode({ _id: 'A', state: 'Ohio' }, true, bottom);
  S.addNode({ _id: 'A', state: 'Texas' }, true, top);
  assert.strictEqual(d.nodes[0].state, 'Texas');
  assert.strictEqual(d.nodes.length, 1);
});

test('addNode and addLink are silent; addNodes and addLinks say so once and count the new', () => {
  const { root, S, heard } = setup();
  S.addNode({ _id: 'A' });
  S.addLink({ source: 'A', target: 'B' });
  assert.deepStrictEqual(heard, []);
  assert.strictEqual(S.addNodes([{ _id: 'A' }, { _id: 'B' }, { _id: 'C' }]), 2);
  assert.strictEqual(S.addLinks(new Set([{ source: ' B', target: 'C ' }, { source: 'A', target: 'B' }])), 1);
  assert.deepStrictEqual(heard, [['nodes'], ['links']]);
  assert.strictEqual(root.session.data.graph.edgeCount, 2);
});

test('field lists get each name once and only say so when something was added', () => {
  const { root, S, heard } = setup();
  S.addNodeField('a', 'b', 'a');
  S.addNodeField('a');
  S.addLinkField('distance', 'source');
  assert.deepStrictEqual(root.session.data.nodeFields, ['_id', 'a', 'b']);
  assert.deepStrictEqual(root.session.data.linkFields, ['source', 'distance']);
  assert.deepStrictEqual(heard, [['fields'], ['fields']]);
});

test('exclusions are added, removed and set in place', () => {
  const { root, S, heard } = setup();
  const list = root.session.data.nodeExclusions;
  S.excludeNodes(['a', 'b', 'a']);
  S.excludeNodes('b');
  assert.deepStrictEqual(list, ['a', 'b']);
  S.includeNodes('a');
  S.includeNodes('zzz');
  assert.deepStrictEqual(list, ['b']);
  S.setExclusions(['x', 'y', 'x']);
  assert.deepStrictEqual(list, ['x', 'y']);
  assert.strictEqual(root.session.data.nodeExclusions, list, 'callers holding the list keep seeing it');
  S.setExclusions([]);
  assert.deepStrictEqual(list, []);
  assert.deepStrictEqual(heard, [['exclusions'], ['exclusions'], ['exclusions'], ['exclusions']]);
});

test('setExclusions takes hundreds of thousands of IDs and keeps the same list', () => {
  const { root, S } = setup();
  const list = root.session.data.nodeExclusions;
  const ids = Array.from({ length: 300000 }, (_, i) => 'id' + i);
  S.setExclusions(ids.concat(ids.slice(0, 10)));
  assert.strictEqual(root.session.data.nodeExclusions, list);
  assert.strictEqual(list.length, 300000);
  assert.strictEqual(list[299999], 'id299999');
});

test('reference, consensus and clusters are set and announced', () => {
  const { root, S, heard } = setup();
  S.setReference('ACGT');
  S.setConsensus('ACGA');
  const clusters = [{ id: 0 }];
  assert.strictEqual(S.setClusters(clusters), clusters);
  const d = root.session.data;
  assert.deepStrictEqual([d.reference, d.consensus, d.clusters], ['ACGT', 'ACGA', clusters]);
  assert.deepStrictEqual(heard, [['reference'], ['consensus'], ['clusters']]);
});

test('reset replaces the session, and temp unless told not to, keeping the component cache on request', () => {
  const { root, S, heard } = setup();
  const before = root.session, temp = root.temp;
  S.reset({ temp: false });
  assert.notStrictEqual(root.session, before);
  assert.strictEqual(root.temp, temp);
  S.reset({ keepComponents: true });
  assert.deepStrictEqual(root.temp, { fresh: true, componentCache: 'cache' });
  S.reset();
  assert.deepStrictEqual(root.temp, { fresh: true });
  assert.deepStrictEqual(heard, [['reset'], ['reset'], ['reset']]);
});

test('discardData drops nodes and links but keeps the reference', () => {
  const { root, S } = setup();
  S.addNode({ _id: 'A' });
  S.setReference('ACGT');
  S.discardData();
  assert.strictEqual(root.session.data.nodes.length, 0);
  assert.strictEqual(root.session.data.reference, 'ACGT');
});

test('preferSource and pickSource re-resolve values and emit the view events', () => {
  const { root, S, MT } = setup();
  const top = S.addSource('top.csv', 0), bottom = S.addSource('bottom.csv', 1);
  S.addNode({ _id: 'A', state: 'Ohio' }, true, bottom);
  S.addNode({ _id: 'A', state: 'Texas' }, true, top);
  const heard = [];
  ['node-values-change', 'node-visibility-change'].forEach(type => MT.events.on(type, detail => heard.push([type, detail])));
  S.preferSource('state', 'bottom.csv');
  assert.strictEqual(root.session.data.nodes[0].state, 'Ohio');
  S.pickSource('A', 'state', 'top.csv');
  assert.strictEqual(root.session.data.nodes[0].state, 'Texas');
  assert.deepStrictEqual(heard, [['node-values-change', 'state'], ['node-visibility-change', undefined], ['node-values-change', 'state'], ['node-visibility-change', undefined]]);
});

test('restoreData adds nodes and links, merges field lists and drops an ID field that repeats the ID', () => {
  const { root, S } = setup();
  S.restoreData({
    nodes: [{ _id: 'A', id: 'A', _seqInt: [1] }, { _id: 'B', id: 'B' }],
    links: [{ source: 'A', target: 'B' }],
    nodeFields: ['_id', 'id', 'extra'], linkFields: ['distance'], nodeExclusions: ['Z'],
  });
  const d = root.session.data;
  assert.strictEqual(d.nodes.length, 2);
  assert.ok(!('_seqInt' in d.nodes[0]));
  assert.strictEqual(d.graph.edgeCount, 1);
  assert.deepStrictEqual(d.nodeFields, ['_id', 'extra']);
  assert.deepStrictEqual(d.linkFields, ['source', 'distance']);
  assert.deepStrictEqual(d.nodeExclusions, ['Z']);
});

test('restoreData keeps a file\'s own _seq and _seqInt columns, which the session lists as fields (#581)', () => {
  const { root, S } = setup();
  S.restoreData({
    nodes: [{ _id: 'A', seq: 'ACGT', _seq: 'lab note', _seqInt: 3 }],
    links: [], nodeFields: ['_id', '_seq', '_seqInt'],
  });
  const [a] = root.session.data.nodes;
  assert.deepStrictEqual([a.seq, a._seq, a._seqInt], ['ACGT', 'lab note', 3]);
});

test('restoreData makes an older session\'s aligned sequence (_seq) the sequence (#462)', () => {
  const { root, S } = setup();
  S.restoreData({
    nodes: [{ _id: 'A', seq: 'ACGTTGCA', _seq: 'ACGT---TGCA' }, { _id: 'B', seq: 'ACGTAAATGCA' }, { _id: 'C', seq: '---', _seq: '' }],
    links: []
  });
  const [a, b, c] = root.session.data.nodes;
  assert.strictEqual(a.seq, 'ACGT---TGCA');
  assert.strictEqual(b.seq, 'ACGTAAATGCA');
  assert.strictEqual(c.seq, '---');
  assert.ok(root.session.data.nodes.every(d => !('_seq' in d)));
});

test('restoreData leaves out distances computed from unaligned sequences, and keeps a link file\'s values (#462)', () => {
  const { root, S } = setup();
  const realigned = S.restoreData({
    nodes: [{ _id: 'A', seq: 'ACGTTGCA', _seq: 'ACGT---TGCA' }, { _id: 'B', seq: 'ACGTAAATGCA', _seq: 'ACGTAAATGCA' }, { _id: 'C', seq: 'ACGTAAATGCA' }],
    links: [
      { source: 'A', target: 'B', snps: 6, origin: ['Genetic Distance'] },
      { source: 'A', target: 'C', snps: 6, contact: 'household', origin: ['contacts.csv', 'Genetic Distance'] },
      { source: 'B', target: 'C', snps: 0, origin: 'Genetic Distance' }
    ]
  });
  assert.strictEqual(realigned, 1);
  const g = root.session.data.graph;
  assert.strictEqual(g.edgeCount, 1);
  const e = g.edgeBetween(g.node('A'), g.node('C'));
  assert.strictEqual(g.getValue(e, 'contact'), 'household');
  assert.deepStrictEqual(g.origins(e), ['contacts.csv']);
});

test('restoreData keeps the saved distances when no sequence changed', () => {
  const { root, S } = setup();
  const realigned = S.restoreData({
    nodes: [{ _id: 'A', seq: 'ACGT', _seq: 'ACGT' }, { _id: 'B', seq: 'ACGA' }],
    links: [{ source: 'A', target: 'B', snps: 1, origin: ['Genetic Distance'] }]
  });
  assert.strictEqual(realigned, 0);
  assert.strictEqual(root.session.data.graph.edgeCount, 1);
});

// A row parsed from JSON can have its own "__proto__" key (HIV-TRACE and Microreact files are
// such). Assigning it to a node would set the node's prototype, so the keys are left out (#599).
test('addNode and addLink leave out a loaded row\'s __proto__ key, and keep constructor and prototype columns (#599)', () => {
  const { root, S } = setup();
  const d = root.session.data;
  const row = JSON.parse('{"_id":"A","__proto__":{"polluted":true},"constructor":"x","prototype":"y","state":"Ohio"}');
  S.addNode(row);
  const a = d.nodes[0];
  assert.strictEqual(Object.getPrototypeOf(a), Object.prototype);
  assert.strictEqual(a.polluted, undefined);
  assert.strictEqual(a.state, 'Ohio');
  assert.strictEqual(a.constructor, 'x');
  assert.strictEqual(a.prototype, 'y');
  // With a source (a file being loaded), the same holds
  const top = S.addSource('top.json', 0);
  S.addNode(JSON.parse('{"_id":"B","__proto__":{"polluted":true},"state":"Texas"}'), true, top);
  const b = d.nodes[1];
  assert.strictEqual(Object.getPrototypeOf(b), Object.prototype);
  assert.strictEqual(b.state, 'Texas');
  assert.strictEqual(Object.getPrototypeOf(a), Object.prototype, 'the first node is unchanged');
  // A link keeps its other fields, constructor included, and takes no __proto__ column
  S.addLink(JSON.parse('{"source":"A","target":"B","__proto__":{"polluted":true},"constructor":"x","weight":2}'));
  assert.strictEqual(d.graph.edgeCount, 1);
  assert.ok(d.graph.columns.has('weight'));
  assert.strictEqual(d.graph.columns.has('__proto__'), false);
  assert.ok(d.graph.columns.has('constructor'));
  assert.strictEqual(({}).polluted, undefined);
});
